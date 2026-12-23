import type {TrustedReaderIdentity} from './readerAccount'
import {validPrivateBookToken,type ReviewedPrivateBookProvider} from './privateBookProvider'
/** Explicit candidate migration only. Ordinary runtime schema v5 and public
 * readers do not instantiate or query these objects. Apply 0016 before
 * enabling the reviewed provider registry. */
const blank= ['headers','cookie','token','account','password','refresh_token'].map(k=>`COALESCE(TRIM(${k}),'')=''`).join(' AND ')
const oldBlank=['headers','cookie','token','account','password','refresh_token'].map(k=>`COALESCE(TRIM(OLD.${k}),'')=''`).join(' AND ')
export const PRIVATE_BOOK_SCHEMA=[
 `CREATE TABLE IF NOT EXISTS personal_reader_book_session (
  session_id TEXT NOT NULL REFERENCES personal_reader_session(session_id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES book_sources(id) ON DELETE CASCADE,
  attempt_id TEXT NOT NULL UNIQUE, version INTEGER NOT NULL CHECK(version>=1),
  profile_hash TEXT NOT NULL CHECK(length(profile_hash)=64),
  phase TEXT NOT NULL CHECK(phase IN ('pending','verified','checking','invalid')),
  token_box TEXT CHECK(token_box IS NULL OR length(token_box)<=4096),
  expires_at INTEGER NOT NULL, retry_at INTEGER NOT NULL, verified_at INTEGER,
  PRIMARY KEY(session_id,source_id),
  CHECK((phase IN ('pending','invalid') AND token_box IS NULL) OR
        (phase IN ('verified','checking') AND token_box IS NOT NULL AND verified_at IS NOT NULL))
 )`,
 `CREATE INDEX IF NOT EXISTS private_book_session_source ON personal_reader_book_session(source_id)`,
 `CREATE INDEX IF NOT EXISTS private_book_session_expiry ON personal_reader_book_session(expires_at)`,
 `CREATE TRIGGER IF NOT EXISTS private_book_source_revoke
  AFTER UPDATE OF enabled,is_special,source_url,rule_json,headers,cookie,token,account,password,refresh_token ON book_sources
  WHEN OLD.enabled=1 AND OLD.is_special=1 AND ${oldBlank}
  BEGIN DELETE FROM personal_reader_book_session WHERE source_id=OLD.id; END`,
] as const
const normal=(s:string)=>s.toLowerCase().replace(/\bif\s+not\s+exists\b/g,'').replace(/\s+/g,'').replace(/;$/,'')
export async function assertPrivateBookSchema(db:D1Database){
 const expected=new Map(PRIVATE_BOOK_SCHEMA.map(s=>[s.match(/IF NOT EXISTS (\w+)/)![1],normal(s)]))
 const {results}=await db.prepare('SELECT name,sql FROM sqlite_master WHERE name IN (?,?,?,?)').bind(...expected.keys()).all<{name:string;sql:string|null}>()
 const actual=new Map(results.map(r=>[r.name,r.sql]))
 for(const [name,sql] of expected){const found=actual.get(name);if(!found||normal(found)!==sql)throw Error('private book unavailable')}
}
const epoch="COALESCE((SELECT value FROM site_config WHERE key='session_epoch'),'0')"
const readerLive=`EXISTS (SELECT 1 FROM personal_reader_session s JOIN personal_reader_owner o ON o.slot=1 AND o.owner_id=s.owner_id AND o.enabled=1
 WHERE s.session_id=? AND s.owner_id=? AND s.expires_at=? AND s.created_at<=? AND s.expires_at>? AND s.epoch=${epoch})`
const sourceLive=`EXISTS (SELECT 1 FROM book_sources WHERE id=? AND source_url=? AND enabled=1 AND is_special=1 AND ${blank})`
const live=`${readerLive} AND ${sourceLive}`
const lifeArgs=(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,t:number)=>[r.sessionId,r.readerId,r.sessionExpiresAt,t,t,p.sourceId,p.sourceUrl]
const keys=(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider)=>[r.sessionId,p.sourceId]
const changed=(x:D1Result)=>x.meta.changes===1
export async function privateBookSourceEligibility(db:D1Database,p:ReviewedPrivateBookProvider):Promise<'eligible'|'unsupported'|'legacy-conflict'>{
 const row=await db.prepare(`SELECT enabled,is_special,source_url,CASE WHEN ${blank} THEN 1 ELSE 0 END AS clean FROM book_sources WHERE id=?`).bind(p.sourceId).first<{enabled:number;is_special:number;source_url:string;clean:number}>()
 if(!row||row.enabled!==1||row.is_special!==1||row.source_url!==p.sourceUrl)return 'unsupported'
 return row.clean===1?'eligible':'legacy-conflict'
}
type Phase='pending'|'verified'|'checking'|'invalid'
type Row={session_id:string;source_id:number;attempt_id:string;version:number;profile_hash:string;phase:Phase;token_box:string|null;expires_at:number;retry_at:number;verified_at:number|null}
type Attempt={id:string;version:number;expiresAt:number;phase:'pending'|'checking'}
export type PrivateBookStatus={state:'ready'|'pending'|'verified'|'expired'|'invalid';verifiedAt?:number;expiresAt?:number;retryAt?:number}
const maxLifetime=900,pendingTTL=60,checkCooldown=15
const encoder=new TextEncoder(),b64=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const unb64=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0))
const aad=(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,a:Attempt)=>encoder.encode(JSON.stringify(['moe-private-book-session-v1',r.readerId,r.sessionId,p.sourceId,p.fingerprint,a.id,a.expiresAt]))
async function seal(key:CryptoKey,r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,a:Attempt,token:string){
 const iv=crypto.getRandomValues(new Uint8Array(12)),box=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(r,p,a)},key,encoder.encode(token))
 return 'v1.'+b64(iv)+'.'+b64(new Uint8Array(box))
}
async function unseal(key:CryptoKey,r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,a:Attempt,box:string){
 const m=/^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,4096})$/.exec(box)
 if(!m)return null
 try{
  const token=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(m[1]),additionalData:aad(r,p,a)},key,unb64(m[2])))
  return validPrivateBookToken(token)?token:null
 }catch{return null}
}
/** No public read or generic token access. Only explicit fixed-route operations
 * use this store; record claims are CAS'd against live reader and source. */
export type PrivateReadGrant={id:string;version:number;expiresAt:number;token:string}
export class PrivateBookStore{
 constructor(private db:D1Database,private key:CryptoKey){}
 private row(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,t:number){return this.db.prepare(`SELECT * FROM personal_reader_book_session WHERE session_id=? AND source_id=? AND ${live}`).bind(...keys(r,p),...lifeArgs(r,p,t)).first<Row>()}
 async status(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,t:number):Promise<PrivateBookStatus>{
  const row=await this.row(r,p,t)
  if(!row)return {state:'ready'}
  if(row.profile_hash!==p.fingerprint||row.expires_at<=t||['pending','checking'].includes(row.phase)&&row.retry_at<=t){
   // Lazily clear unusable ciphertext on a private status read; never
   // touch public paths or revive an expired/changed configuration.
   if(row.token_box!==null)await this.db.prepare(`UPDATE personal_reader_book_session SET phase='invalid',token_box=NULL WHERE attempt_id=? AND version=? AND ${live}`).bind(row.attempt_id,row.version,...lifeArgs(r,p,t)).run()
   return {state:'expired'}
  }
  if(row.phase==='verified')return {state:'verified',verifiedAt:row.verified_at??undefined,expiresAt:row.expires_at,retryAt:row.retry_at}
  if(row.phase==='invalid')return {state:'invalid',retryAt:row.retry_at}
  return {state:'pending',retryAt:row.retry_at}
 }
 async begin(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,t:number):Promise<Attempt|null>{
  if(r.sessionExpiresAt<=t+30)return null
  const a:Attempt={id:crypto.randomUUID(),version:1,expiresAt:Math.min(t+maxLifetime,r.sessionExpiresAt),phase:'pending'}
  const result=await this.db.prepare(`INSERT INTO personal_reader_book_session(session_id,source_id,attempt_id,version,profile_hash,phase,token_box,expires_at,retry_at,verified_at)
   SELECT ?,?,?,1,?,'pending',NULL,?,?,NULL WHERE ${live}
   ON CONFLICT(session_id,source_id) DO UPDATE SET attempt_id=excluded.attempt_id,version=1,profile_hash=excluded.profile_hash,phase='pending',token_box=NULL,expires_at=excluded.expires_at,retry_at=excluded.retry_at,verified_at=NULL
   WHERE personal_reader_book_session.profile_hash<>excluded.profile_hash OR personal_reader_book_session.expires_at<=? OR
   (personal_reader_book_session.phase IN ('pending','checking','invalid') AND personal_reader_book_session.retry_at<=?)`)
   .bind(...keys(r,p),a.id,p.fingerprint,a.expiresAt,t+pendingTTL,...lifeArgs(r,p,t),t,t).run()
  return changed(result)?a:null
 }
 async current(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,a:Attempt,t:number){
  return !!await this.db.prepare(`SELECT 1 FROM personal_reader_book_session WHERE session_id=? AND source_id=? AND attempt_id=? AND version=? AND profile_hash=? AND phase=? AND expires_at>? AND retry_at>? AND ${live}`).bind(...keys(r,p),a.id,a.version,p.fingerprint,a.phase,t,t,...lifeArgs(r,p,t)).first()
 }
 async finishLogin(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,a:Attempt,token:string|null,t:number):Promise<boolean>{
  if(a.phase!=='pending'||!validPrivateBookToken(token)){await this.invalidate(r,p,a,t);return false}
  const box=await seal(this.key,r,p,a,token)
  const result=await this.db.prepare(`UPDATE personal_reader_book_session SET phase='verified',token_box=?,verified_at=?,retry_at=?,version=version+1 WHERE session_id=? AND source_id=? AND attempt_id=? AND version=? AND profile_hash=? AND phase='pending' AND expires_at>? AND retry_at>? AND ${live}`)
   .bind(box,t,t+checkCooldown,...keys(r,p),a.id,a.version,p.fingerprint,t,t,...lifeArgs(r,p,t)).run()
  return changed(result)
 }
 async beginCheck(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,t:number):Promise<{attempt:Attempt;token:string|null}|null>{
  const row=await this.row(r,p,t)
  if(!row||row.phase!=='verified'||!row.token_box||row.profile_hash!==p.fingerprint||row.expires_at<=t||row.retry_at>t)return null
  const a:Attempt={id:row.attempt_id,version:row.version+1,expiresAt:row.expires_at,phase:'checking'}
  if(!changed(await this.db.prepare(`UPDATE personal_reader_book_session SET phase='checking',version=version+1,retry_at=? WHERE session_id=? AND source_id=? AND attempt_id=? AND version=? AND profile_hash=? AND phase='verified' AND expires_at>? AND retry_at<=? AND ${live}`).bind(t+pendingTTL,...keys(r,p),row.attempt_id,row.version,p.fingerprint,t,t,...lifeArgs(r,p,t)).run()))return null
  return {attempt:a,token:await unseal(this.key,r,p,a,row.token_box)}
 }
 async finishCheck(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,a:Attempt,verified:boolean,t:number):Promise<boolean>{
  if(a.phase!=='checking'||!verified){await this.invalidate(r,p,a,t);return false}
  return changed(await this.db.prepare(`UPDATE personal_reader_book_session SET phase='verified',verified_at=?,retry_at=?,version=version+1 WHERE session_id=? AND source_id=? AND attempt_id=? AND version=? AND profile_hash=? AND phase='checking' AND expires_at>? AND retry_at>? AND ${live}`)
   .bind(t,t+checkCooldown,...keys(r,p),a.id,a.version,p.fingerprint,t,t,...lifeArgs(r,p,t)).run())
 }
 async invalidate(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,a:Attempt,t:number){
  // Preserve the original cooldown even if the normal provider rejects.
  await this.db.prepare(`UPDATE personal_reader_book_session SET phase='invalid',token_box=NULL,version=version+1 WHERE session_id=? AND source_id=? AND attempt_id=? AND version=? AND profile_hash=? AND phase=? AND ${live}`)
   .bind(...keys(r,p),a.id,a.version,p.fingerprint,a.phase,...lifeArgs(r,p,t)).run()
 }
 /** Internal capability for fixed operations in the separate trusted entry.
  * Never put the token in a response, profile, source rule or public proxy. */
 async readGrant(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,t:number):Promise<PrivateReadGrant|null>{
  const row=await this.row(r,p,t)
  if(!row||row.phase!=='verified'||row.profile_hash!==p.fingerprint||row.expires_at<=t||!row.token_box)return null
  const a:Attempt={id:row.attempt_id,version:row.version,expiresAt:row.expires_at,phase:'checking'}
  const token=await unseal(this.key,r,p,a,row.token_box)
  if(!token)return null
  return {id:a.id,version:a.version,expiresAt:a.expiresAt,token}
 }
 async stillRead(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,g:PrivateReadGrant,t:number){
  return !!await this.db.prepare(`SELECT 1 FROM personal_reader_book_session WHERE session_id=? AND source_id=? AND attempt_id=? AND version=? AND profile_hash=? AND phase='verified' AND expires_at=? AND expires_at>? AND ${live}`).bind(...keys(r,p),g.id,g.version,p.fingerprint,g.expiresAt,t,...lifeArgs(r,p,t)).first()
 }
 async invalidateRead(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,g:PrivateReadGrant,t:number){
  await this.db.prepare(`UPDATE personal_reader_book_session SET phase='invalid',token_box=NULL,version=version+1 WHERE session_id=? AND source_id=? AND attempt_id=? AND version=? AND profile_hash=? AND phase='verified' AND expires_at=? AND ${live}`).bind(...keys(r,p),g.id,g.version,p.fingerprint,g.expiresAt,...lifeArgs(r,p,t)).run()
 }
 async revoke(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,t:number){
  await this.db.prepare(`DELETE FROM personal_reader_book_session WHERE session_id=? AND source_id=? AND ${readerLive}`).bind(...keys(r,p),r.sessionId,r.readerId,r.sessionExpiresAt,t,t).run()
  return !(await this.db.prepare('SELECT 1 FROM personal_reader_book_session WHERE session_id=? AND source_id=?').bind(...keys(r,p)).first())
 }
}
