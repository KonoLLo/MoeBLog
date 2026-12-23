/** Candidate v6 tables, NOT part of runtime schema or production migrations.
 * Reuse existing owner/reader session gate and D1; no public rule/config access.
 * Only hashes of state/browser and AEAD ciphertexts of verifier/grant are stored. */
import type { TrustedReaderIdentity } from './readerAccount'
import type { OAuthAccessGrant, ReviewedReaderProvider } from './readerOAuth'
import { OAUTH_PENDING_TTL } from './readerOAuth'

export const READER_OAUTH_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS personal_reader_oauth (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES personal_reader_session(session_id) ON DELETE CASCADE,
    provider_id TEXT NOT NULL, source_id INTEGER NOT NULL CHECK(source_id>0), version INTEGER NOT NULL CHECK(version>=1),
    state_hash TEXT NOT NULL UNIQUE CHECK(length(state_hash)=64), browser_hash TEXT NOT NULL CHECK(length(browser_hash)=64),
    phase TEXT NOT NULL CHECK(phase IN ('pending','claimed','ready','active')),
    verifier_box TEXT CHECK(verifier_box IS NULL OR length(verifier_box)<=512),
    grant_box TEXT CHECK(grant_box IS NULL OR length(grant_box)<=16384),
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
    UNIQUE(session_id,provider_id,source_id),
    CHECK((phase='pending' AND verifier_box IS NOT NULL AND grant_box IS NULL) OR
          (phase='claimed' AND verifier_box IS NULL AND grant_box IS NULL) OR
          (phase IN ('ready','active') AND verifier_box IS NULL AND grant_box IS NOT NULL))
  )`,
  `CREATE INDEX IF NOT EXISTS personal_reader_oauth_expiry ON personal_reader_oauth(expires_at)`
] as const
const normalize=(sql:string)=>sql.toLowerCase().replace(/\bif\s+not\s+exists\b/g,'').replace(/\s+/g,'').replace(/;$/,'')
export async function assertReaderOAuthSchema(db:D1Database){
  const expected=new Map(READER_OAUTH_SCHEMA.map(s=>[s.match(/IF NOT EXISTS (\w+)/)![1],normalize(s)]))
  const {results}=await db.prepare('SELECT name,sql FROM sqlite_master WHERE name IN (?,?)').bind(...expected.keys()).all<{name:string;sql:string|null}>()
  const actual=new Map(results.map(row=>[row.name,row.sql]))
  for(const [name,sql] of expected){const found=actual.get(name);if(!found||normalize(found)!==sql)throw Error('private OAuth unavailable')}
}
const encoder=new TextEncoder()
const base64url=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const unbase64=(value:string)=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-value.length%4)%4)),c=>c.charCodeAt(0))
const secret=/^[A-Za-z0-9_-]{43}$/
const digest=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value))),x=>x.toString(16).padStart(2,'0')).join('')
const validTime=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER-1800
type Bind=Readonly<{id:string;session_id:string;provider_id:string;source_id:number}>
type Row=Bind&{version:number;phase:'pending'|'claimed'|'ready'|'active';expires_at:number;verifier_box:string|null;grant_box:string|null;owner_id:string;session_expires_at:number}
type Attempt=Readonly<{state:string;browser:string;verifier:string}>
type Claim=Readonly<{binding:Bind;version:number;identity:TrustedReaderIdentity;verifier:string}>
type Active=Readonly<{binding:Bind;version:number;grant:OAuthAccessGrant}>
const aad=(r:Bind,field:'verifier'|'grant')=>encoder.encode(JSON.stringify(['moe-reader-oauth-v1',r.id,r.session_id,r.provider_id,r.source_id,field]))
async function seal(key:CryptoKey,row:Bind,field:'verifier'|'grant',value:string){
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const blob=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(row,field)},key,encoder.encode(value))
  return 'v1.'+base64url(iv)+'.'+base64url(new Uint8Array(blob))
}
async function unseal(key:CryptoKey,row:Bind,field:'verifier'|'grant',box:string){
  const match=/^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,16384})$/.exec(box)
  if(!match)throw Error('private OAuth unavailable')
  try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unbase64(match[1]),additionalData:aad(row,field)},key,unbase64(match[2])))}
  catch{throw Error('private OAuth unavailable')}
}
export async function importReaderOAuthKey(keyMaterial:string|undefined):Promise<CryptoKey>{
  if(!keyMaterial||!secret.test(keyMaterial))throw Error('private OAuth unavailable')
  const bytes=unbase64(keyMaterial)
  if(bytes.length!==32||base64url(bytes)!==keyMaterial)throw Error('private OAuth unavailable')
  return crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,['encrypt','decrypt'])
}
const live=`EXISTS (SELECT 1 FROM personal_reader_session s JOIN personal_reader_owner o ON o.slot=1 AND o.owner_id=s.owner_id AND o.enabled=1
  WHERE s.session_id=personal_reader_oauth.session_id AND s.created_at<=? AND s.expires_at>?
    AND s.epoch=COALESCE((SELECT value FROM site_config WHERE key='session_epoch'),'0'))`
const trustedLive=`EXISTS (SELECT 1 FROM personal_reader_session s JOIN personal_reader_owner o ON o.slot=1 AND o.owner_id=s.owner_id AND o.enabled=1
  WHERE s.session_id=? AND s.owner_id=? AND s.expires_at=? AND s.created_at<=? AND s.expires_at>?
    AND s.epoch=COALESCE((SELECT value FROM site_config WHERE key='session_epoch'),'0'))`
const trustedArgs=(reader:TrustedReaderIdentity,now:number)=>[reader.sessionId,reader.readerId,reader.sessionExpiresAt,now,now]
const record=(r:Bind):Bind=>Object.freeze({id:r.id,session_id:r.session_id,provider_id:r.provider_id,source_id:r.source_id})
const validGrant=(grant:OAuthAccessGrant,now:number)=>typeof grant.accessToken==='string'&&grant.accessToken.length<=8192&&/^[A-Za-z0-9._~+\/-]+={0,8}$/.test(grant.accessToken)&&
  typeof grant.subject==='string'&&/^[A-Za-z0-9._:@-]{1,256}$/.test(grant.subject)&&validTime(grant.expiresAt)&&grant.expiresAt>now
const bindingKey=(r:TrustedReaderIdentity,p:ReviewedReaderProvider)=>[r.sessionId,p.id,p.sourceId]
const changed=(result:D1Result)=>result.meta.changes===1

export class ReaderOAuthStore {
  constructor(private readonly db:D1Database,private readonly key:CryptoKey){}
  async begin(reader:TrustedReaderIdentity,provider:ReviewedReaderProvider,attempt:Attempt,now:number):Promise<boolean>{
    if(!validTime(now)||reader.sessionExpiresAt<=now||![attempt.state,attempt.browser,attempt.verifier].every(s=>secret.test(s)))return false
    const row={id:crypto.randomUUID(),session_id:reader.sessionId,provider_id:provider.id,source_id:provider.sourceId}
    const expires=Math.min(now+OAUTH_PENDING_TTL,reader.sessionExpiresAt)
    const verifier=await seal(this.key,row,'verifier',attempt.verifier)
    const results=await this.db.batch([
      this.db.prepare('DELETE FROM personal_reader_oauth WHERE session_id=? AND provider_id=? AND source_id=? AND expires_at<=?').bind(...bindingKey(reader,provider),now),
      this.db.prepare(`INSERT INTO personal_reader_oauth (id,session_id,provider_id,source_id,version,state_hash,browser_hash,phase,verifier_box,created_at,expires_at)
        SELECT ?,?,?,?,1,?,?,'pending',?,?,? WHERE ${trustedLive} ON CONFLICT(session_id,provider_id,source_id) DO NOTHING`)
        .bind(row.id,row.session_id,row.provider_id,row.source_id,await digest(attempt.state),await digest(attempt.browser),verifier,now,expires,...trustedArgs(reader,now))
    ])
    return changed(results[1])
  }

  /** Callback cannot create an authenticated identity. It claims an existing
   * live reader-bound pending state exactly once using the browser cookie hash. */
  async claim(provider:ReviewedReaderProvider,state:string,browser:string,now:number):Promise<Claim|null>{
    if(!validTime(now)||!secret.test(state)||!secret.test(browser))return null
    const hashes=[await digest(state),await digest(browser)]
    const row=await this.db.prepare(`SELECT a.*,s.owner_id,s.expires_at AS session_expires_at FROM personal_reader_oauth a
      JOIN personal_reader_session s ON s.session_id=a.session_id JOIN personal_reader_owner o ON o.slot=1 AND o.owner_id=s.owner_id AND o.enabled=1
      WHERE a.provider_id=? AND a.source_id=? AND a.state_hash=? AND a.browser_hash=? AND a.phase='pending' AND a.expires_at>?
      AND s.created_at<=? AND s.expires_at>? AND s.epoch=COALESCE((SELECT value FROM site_config WHERE key='session_epoch'),'0')`)
      .bind(provider.id,provider.sourceId,...hashes,now,now,now).first<Row>()
    if(!row||!row.verifier_box)return null
    const result=await this.db.prepare(`UPDATE personal_reader_oauth SET phase='claimed',verifier_box=NULL,version=version+1
      WHERE id=? AND version=? AND phase='pending' AND expires_at>? AND ${live}`).bind(row.id,row.version,now,now,now).run()
    if(!changed(result))return null
    const verifier=await unseal(this.key,row,'verifier',row.verifier_box)
    if(!secret.test(verifier))return null
    return Object.freeze({binding:record(row),version:row.version+1,verifier,identity:Object.freeze({readerId:row.owner_id,sessionId:row.session_id,sessionExpiresAt:row.session_expires_at})})
  }

  async finish(claim:Claim,grant:OAuthAccessGrant,now:number):Promise<boolean>{
    if(!validTime(now)||!validGrant(grant,now))return false
    const expiresAt=Math.min(grant.expiresAt,claim.identity.sessionExpiresAt)
    if(expiresAt<=now)return false
    const box=await seal(this.key,claim.binding,'grant',JSON.stringify({...grant,expiresAt}))
    const r=await this.db.prepare(`UPDATE personal_reader_oauth SET phase='ready',grant_box=?,expires_at=?,version=version+1
      WHERE id=? AND version=? AND phase='claimed' AND expires_at>? AND ${live}`)
      .bind(box,expiresAt,claim.binding.id,claim.version,now,now,now).run()
    return changed(r)
  }

  /** Only the original reader with a re-verified Strict private cookie and
   * current administrator authorization may activate a completed callback. */
  async confirm(reader:TrustedReaderIdentity,provider:ReviewedReaderProvider,now:number):Promise<boolean>{
    if(!validTime(now))return false
    const r=await this.db.prepare(`UPDATE personal_reader_oauth SET phase='active',version=version+1
      WHERE session_id=? AND provider_id=? AND source_id=? AND phase='ready' AND expires_at>? AND ${trustedLive}`)
      .bind(...bindingKey(reader,provider),now,...trustedArgs(reader,now)).run()
    return changed(r)
  }
  async status(reader:TrustedReaderIdentity,provider:ReviewedReaderProvider,now:number):Promise<'pending'|'ready'|'active'|'none'>{
    if(!validTime(now))return 'none'
    const row=await this.db.prepare(`SELECT phase FROM personal_reader_oauth WHERE session_id=? AND provider_id=? AND source_id=? AND expires_at>? AND ${trustedLive}`)
      .bind(...bindingKey(reader,provider),now,...trustedArgs(reader,now)).first<{phase:string}>()
    return row?.phase==='active'?'active':row?.phase==='ready'?'ready':row?.phase==='pending'||row?.phase==='claimed'?'pending':'none'
  }
  async active(reader:TrustedReaderIdentity,provider:ReviewedReaderProvider,now:number):Promise<Active|null>{
    if(!validTime(now))return null
    const row=await this.db.prepare(`SELECT * FROM personal_reader_oauth WHERE session_id=? AND provider_id=? AND source_id=? AND phase='active' AND expires_at>? AND ${trustedLive}`)
      .bind(...bindingKey(reader,provider),now,...trustedArgs(reader,now)).first<Row>()
    if(!row?.grant_box)return null
    const grant=JSON.parse(await unseal(this.key,row,'grant',row.grant_box)) as OAuthAccessGrant
    if(!validGrant(grant,now)||grant.expiresAt!==row.expires_at)return null
    return Object.freeze({binding:record(row),version:row.version,grant:Object.freeze(grant)})
  }
  async stillCurrent(active:Active,reader:TrustedReaderIdentity,now:number):Promise<boolean>{
    if(!validTime(now))return false
    return !!await this.db.prepare(`SELECT 1 FROM personal_reader_oauth WHERE id=? AND session_id=? AND version=? AND phase='active' AND expires_at>? AND ${trustedLive}`)
      .bind(active.binding.id,reader.sessionId,active.version,now,...trustedArgs(reader,now)).first()
  }
  /** Local revocation must succeed before reporting logout. The caller may
   * then attempt the fixed provider revocation endpoint, if documented. */
  async exit(reader:TrustedReaderIdentity,provider:ReviewedReaderProvider,now:number):Promise<{removed:boolean;grant?:OAuthAccessGrant}>{
    if(!validTime(now))return {removed:false}
    const row=await this.db.prepare(`SELECT * FROM personal_reader_oauth WHERE session_id=? AND provider_id=? AND source_id=? AND ${trustedLive}`)
      .bind(...bindingKey(reader,provider),...trustedArgs(reader,now)).first<Row>()
    if(!row)return {removed:true}
    const r=await this.db.prepare(`DELETE FROM personal_reader_oauth WHERE id=? AND version=? AND ${trustedLive}`)
      .bind(row.id,row.version,...trustedArgs(reader,now)).run()
    if(!changed(r))return {removed:false}
    if(!row.grant_box)return {removed:true}
    try{
      const grant=JSON.parse(await unseal(this.key,row,'grant',row.grant_box)) as OAuthAccessGrant
      return validGrant(grant,now)?{removed:true,grant}:{removed:true}
    }catch{return {removed:true}}
  }
}
