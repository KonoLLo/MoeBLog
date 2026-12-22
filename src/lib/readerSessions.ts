/** Single-owner, server-side candidate; not mounted or migrated in production.
 * Caller supplies the existing real administrator authorization check, invoked
 * for every operation. Shared admin passwords cannot distinguish individuals.
 * Use the primary D1 binding (not a replica or cached epoch). Never serialize
 * issuance results into JSON or logs: the opaque token belongs only in a cookie.
 */
import type { TrustedReaderIdentity } from './readerAccount'
export const READER_SESSION_TTL = 1800
export const READER_SESSION_CAP = 8
export const READER_PRIVATE_COOKIE = Object.freeze({
  name:'__Secure-moe_reader', httpOnly:true, sameSite:'Strict' as const,
  path:'/api/reader-private', secure:true, maxAge:READER_SESSION_TTL
})
const epochSql = "COALESCE((SELECT value FROM site_config WHERE key='session_epoch'),'0')"
const digest = async (secret:string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))),b=>b.toString(16).padStart(2,'0')).join('')
const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')
const validToken = (value:unknown):value is string => typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
const validTime = (value:number) => Number.isSafeInteger(value) && value>=0 && value<=Number.MAX_SAFE_INTEGER-READER_SESSION_TTL
async function epoch(db:D1Database):Promise<string|null>{
  const result=await db.prepare(`SELECT ${epochSql} AS value`).first<{value:string}>()
  const value=result?.value
  return typeof value==='string'&&/^(0|[1-9][0-9]*)$/.test(value)&&Number.isSafeInteger(Number(value))?value:null
}
type CheckAdmin=()=>Promise<boolean>
export type IssuedReaderSession=Readonly<{token:string;identity:TrustedReaderIdentity}>
export class ReaderSessions {
  constructor(private readonly db:D1Database,private readonly checkAdmin:CheckAdmin,private readonly clock=()=>Math.floor(Date.now()/1000)){}
  /** Explicit request only; owner identity is initialized server-side once. */
  async issue():Promise<IssuedReaderSession|null>{
    const now=this.clock();if(!validTime(now))return null
    const initial=await epoch(this.db)
    if(initial===null||!await this.checkAdmin())return null
    const token=randomToken(),hash=await digest(token),sessionId=crypto.randomUUID(),expires=now+READER_SESSION_TTL
    // Batch is atomic. Cleanup only on issuance, bounded and indexed; old epoch
    // rows expire naturally. Count applies only to active current-epoch sessions.
    const results=await this.db.batch([
      this.db.prepare(`DELETE FROM personal_reader_session WHERE token_hash IN (SELECT token_hash FROM personal_reader_session WHERE expires_at<=? ORDER BY expires_at LIMIT 16)`).bind(now),
      this.db.prepare(`INSERT INTO personal_reader_owner(slot,owner_id) SELECT 1,? WHERE ${epochSql}=? ON CONFLICT(slot) DO NOTHING`).bind(crypto.randomUUID(),initial),
      this.db.prepare(`INSERT INTO personal_reader_session(token_hash,session_id,owner_id,epoch,created_at,expires_at)
        SELECT ?,?,owner_id,?,?,? FROM personal_reader_owner WHERE slot=1 AND ${epochSql}=?
        AND (SELECT COUNT(*) FROM personal_reader_session WHERE owner_id=personal_reader_owner.owner_id AND epoch=? AND expires_at>?)<?`)
        .bind(hash,sessionId,initial,now,expires,initial,initial,now,READER_SESSION_CAP)
    ])
    if(results[2]?.meta.changes!==1)return null
    // Check current epoch/time and admin again before issuing cookie. A mutation
    // after this point is denied on the next fresh verify.
    const identity=await this.verify(token)
    return identity?Object.freeze({token,identity}):null
  }
  /** Private request: independent cookie AND current real owner gate. */
  async verify(token:unknown):Promise<TrustedReaderIdentity|null>{
    if(!validToken(token))return null
    const initial=await epoch(this.db)
    if(initial===null||!await this.checkAdmin())return null
    const now=this.clock();if(!validTime(now))return null
    const row=await this.db.prepare(`SELECT s.owner_id,s.session_id,s.expires_at FROM personal_reader_session s JOIN personal_reader_owner o ON o.owner_id=s.owner_id AND o.slot=1
      WHERE s.token_hash=? AND s.epoch=? AND ${epochSql}=? AND s.created_at<=? AND s.expires_at>?`)
      .bind(await digest(token),initial,initial,now,now).first<{owner_id:string;session_id:string;expires_at:number}>()
    return row?Object.freeze({readerId:row.owner_id,sessionId:row.session_id,sessionExpiresAt:row.expires_at}):null
  }
  /** Delete only this session. DB failure propagates; caller clears cookie but
   * must not claim successful server-side revocation on failure. */
  async exit(token:unknown):Promise<boolean>{
    if(!validToken(token)||!await this.checkAdmin())return false
    await this.db.prepare('DELETE FROM personal_reader_session WHERE token_hash=?').bind(await digest(token)).run()
    return true
  }
}
