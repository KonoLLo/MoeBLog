/** One-shot, supervised lab only. No provider or production authorization. */
export const ORIGIN='https://login-lab.hidekk.cn'
export const HOST=new URL(ORIGIN).hostname
export const RESERVE_SECONDS=120
export const LEASE_SCHEMA=`CREATE TABLE IF NOT EXISTS browser_login_lab (
 slot INTEGER PRIMARY KEY CHECK(slot=1), reader_session TEXT NOT NULL,
 nonce_hash TEXT NOT NULL CHECK(length(nonce_hash)=64), utc_day INTEGER NOT NULL,
 reserved_seconds INTEGER NOT NULL CHECK(reserved_seconds=120),
 deadline INTEGER NOT NULL, browser_id TEXT, phase TEXT NOT NULL CHECK(phase IN ('reserved','opening','open','closing','closed','unknown')),
 approved INTEGER NOT NULL DEFAULT 0 CHECK(approved IN (0,1))
)`
type BrowserId={sessionId:string}
export interface LabBrowser {
 acquire(options:{keepAlive:number;recording:false;targets:false;guardrails:{allowedDomains:string[]}}):Promise<BrowserId>
 devtools:{newTarget(id:string,url:string):Promise<{type:string;url:string}>}
 closeSession(id:string):Promise<unknown>
 getSession(id:string):Promise<unknown|null>
}
// Cloudflare documents closeSession status "closing"/"closed" and
// getSession details including sessionId and endTime (not connectionEndTime).
// Unknown schema, malformed timestamps and other IDs fail closed.
const record=(value:unknown):Record<string,unknown>|null=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null
const timestamp=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0
function endedSession(value:unknown,id:string):boolean{
 if(value===null)return true // documented nonexistent session
 const result=record(value)
 return !!result&&result.sessionId===id&&timestamp(result.endTime)&&
  (result.startTime===undefined||(timestamp(result.startTime)&&result.endTime>=result.startTime))
}
async function confirmClosed(browser:LabBrowser,id:string):Promise<boolean>{
 try{return endedSession(await browser.getSession(id),id)}catch{return false}
}
async function requestClose(browser:LabBrowser,id:string):Promise<boolean>{
 try{if(record(await browser.closeSession(id))?.status==='closed')return true}catch{/* status can still establish closure */}
 return confirmClosed(browser,id)
}
type Row={reader_session:string;nonce_hash:string;deadline:number;browser_id:string|null;phase:string;approved:number}
const epoch="COALESCE((SELECT value FROM site_config WHERE key='session_epoch'),'0')"
const liveReader=`EXISTS(SELECT 1 FROM personal_reader_session s JOIN personal_reader_owner o ON o.owner_id=s.owner_id AND o.slot=1 AND o.enabled=1 WHERE s.session_id=browser_login_lab.reader_session AND s.epoch=${epoch} AND s.expires_at>?)`
const sha=async (value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('')
const nonce=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
export const validNonce=(v:string)=>/^[a-f0-9]{64}$/.test(v)
export class BrowserLease {
 constructor(private db:D1Database,private browser:LabBrowser,private clock=()=>Math.floor(Date.now()/1000)){}
 private row(){return this.db.prepare('SELECT reader_session,nonce_hash,deadline,browser_id,phase,approved FROM browser_login_lab WHERE slot=1').first<Row>()}
 async start(reader:string){
  const now=this.clock(),token=nonce(),hash=await sha(token)
  // Single experiment ever on this isolated DB (not just per day). Never
  // reclaim an expired/uncertain lease or refund a failed acquisition.
  const result=await this.db.prepare(`INSERT OR IGNORE INTO browser_login_lab(slot,reader_session,nonce_hash,utc_day,reserved_seconds,deadline,phase)
    SELECT 1,s.session_id,?,?,120,MIN(?,s.expires_at),'reserved' FROM personal_reader_session s JOIN personal_reader_owner o ON o.owner_id=s.owner_id AND o.slot=1 AND o.enabled=1
    WHERE s.session_id=? AND s.epoch=${epoch} AND s.expires_at>?`).bind(hash,Math.floor(now/86400),now+RESERVE_SECONDS,reader,now+30).run()
  if(result.meta.changes!==1)return false
  let id:string|undefined
  try{
   const acquired=await this.browser.acquire({keepAlive:60000,recording:false,targets:false,guardrails:{allowedDomains:[HOST]}})
   if(typeof acquired?.sessionId!=='string'||!acquired.sessionId||acquired.sessionId.length>256)throw Error('acquire uncertain')
   id=acquired.sessionId
   const saved=await this.db.prepare(`UPDATE browser_login_lab SET browser_id=?,phase='opening' WHERE slot=1 AND phase='reserved' AND deadline>? AND ${liveReader}`).bind(id,this.clock(),this.clock()).run()
   if(saved.meta.changes!==1)throw Error('lease expired')
   // Only this compiled origin and nonce-bound, self-controlled, link-free
   // page. No supplied URL, redirects or arbitrary CDP operations.
   const url=ORIGIN+'/consent/'+token,target=await this.browser.devtools.newTarget(id,url)
   if(target.type!=='page'||target.url!==url)throw Error('unexpected target')
   const opened=await this.db.prepare(`UPDATE browser_login_lab SET phase='open' WHERE slot=1 AND phase='opening' AND deadline>? AND ${liveReader}`).bind(this.clock(),this.clock()).run()
   if(opened.meta.changes!==1)throw Error('lease expired')
   return true
  }catch{
   // Acquisition may have succeeded without returning ID. Permanently
   // block additional starts; dashboard must check and end any orphan.
   let phase='unknown'
   if(id&&await requestClose(this.browser,id))phase='closed'
   await this.db.prepare("UPDATE browser_login_lab SET browser_id=?,phase=? WHERE slot=1").bind(id??null,phase).run()
   return false
  }
 }
 async consent(token:string,approve=false){
  if(!validNonce(token))return false
  const hash=await sha(token),now=this.clock()
  if(approve){
   const changed=await this.db.prepare(`UPDATE browser_login_lab SET approved=1 WHERE slot=1 AND phase='open' AND approved=0 AND nonce_hash=? AND deadline>? AND ${liveReader}`).bind(hash,now,now).run()
   return changed.meta.changes===1
  }
  return !!await this.db.prepare(`SELECT 1 FROM browser_login_lab WHERE slot=1 AND phase IN ('opening','open') AND approved=0 AND nonce_hash=? AND deadline>? AND ${liveReader}`).bind(hash,now,now).first()
 }
 async status(reader:string){
  const row=await this.row()
  if(!row||row.reader_session!==reader)return {phase:'unavailable',approved:false}
  return {phase:row.phase,approved:row.approved===1&&row.deadline>this.clock()}
 }
 async close(reader:string){
  const row=await this.row()
  if(!row||row.reader_session!==reader||!row.browser_id)return false
  if(row.phase==='closed')return true
  if(row.phase!=='open'&&row.phase!=='closing')return false
  // One initial close request, plus at most one separately authorized
  // confirmation of that same browser. Both atomically claimed; no retries
  // of closeSession, no polling loop, no acquisition, no slot reclamation.
  const initial=row.phase==='open',next=initial?'closing':'unknown'
  const claimed=await this.db.prepare("UPDATE browser_login_lab SET phase=? WHERE slot=1 AND reader_session=? AND browser_id=? AND phase=?").bind(next,reader,row.browser_id,row.phase).run()
  if(claimed.meta.changes!==1)return false
  const closed=initial?await requestClose(this.browser,row.browser_id):await confirmClosed(this.browser,row.browser_id)
  if(!closed)return false
  const saved=await this.db.prepare("UPDATE browser_login_lab SET phase='closed' WHERE slot=1 AND reader_session=? AND browser_id=? AND phase IN ('closing','unknown')").bind(reader,row.browser_id).run()
  if(saved.meta.changes===1)return true
  const latest=await this.row()
  return latest?.reader_session===reader&&latest.browser_id===row.browser_id&&latest.phase==='closed'
 }
}
