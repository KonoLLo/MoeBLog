/** Durable private reader state store, gated by the isolated reader schema and owner switch.
 * All binding values must come from a verified server-issued reader session.
 * Persist only the state machine's opaque references, never provider secrets. */
import type {AccountBinding,ReaderAccountState} from './readerAccount'
type Snapshot=Readonly<{version:number;state:ReaderAccountState}>
const live=
  `EXISTS (SELECT 1 FROM personal_reader_session s JOIN personal_reader_owner o ON o.slot=1 AND o.owner_id=s.owner_id AND o.enabled=1
   WHERE s.session_id=? AND s.owner_id=? AND s.expires_at=? AND s.created_at<=? AND s.expires_at>?
     AND s.epoch=COALESCE((SELECT value FROM site_config WHERE key='session_epoch'),'0'))`
const identity=(binding:AccountBinding,now:number)=>[binding.identity.sessionId,binding.identity.readerId,binding.identity.sessionExpiresAt,now,now]
const key=(binding:AccountBinding)=>[binding.identity.sessionId,binding.providerId,binding.sourceId]
export class ReaderAuthorizationStore{
  constructor(private readonly db:D1Database){}
  async get(binding:AccountBinding,now:number):Promise<Snapshot|null>{
    const row=await this.db.prepare(`SELECT version,state_json FROM personal_reader_authorization WHERE session_id=? AND provider_id=? AND source_id=? AND ${live}`)
      .bind(...key(binding),...identity(binding,now)).first<{version:number;state_json:string}>()
    if(!row||!Number.isSafeInteger(row.version)||row.version<1||row.state_json.length>8192)return null
    const state=JSON.parse(row.state_json) as ReaderAccountState
    if(!state||!['pending','confirming','granted','verified','ended'].includes(state.kind))return null
    return Object.freeze({version:row.version,state})
  }
  async start(binding:AccountBinding,state:ReaderAccountState,now:number):Promise<boolean>{
    if(state.kind!=='pending')return false
    const result=await this.db.prepare(`INSERT INTO personal_reader_authorization (session_id,provider_id,source_id,version,state_json)
      SELECT ?,?,?,1,? WHERE ${live} ON CONFLICT(session_id,provider_id,source_id) DO NOTHING`)
      .bind(...key(binding),JSON.stringify(state),...identity(binding,now)).run()
    return result.meta.changes===1
  }
  /** CAS prevents two Worker isolates from confirming/ending the same snapshot. */
  async change(binding:AccountBinding,previous:Snapshot,next:ReaderAccountState,now:number):Promise<boolean>{
    const result=await this.db.prepare(`UPDATE personal_reader_authorization SET state_json=?,version=version+1
      WHERE session_id=? AND provider_id=? AND source_id=? AND version=? AND ${live}`)
      .bind(JSON.stringify(next),...key(binding),previous.version,...identity(binding,now)).run()
    return result.meta.changes===1
  }
  async stillCurrent(binding:AccountBinding,snapshot:Snapshot,now:number):Promise<boolean>{
    return !!await this.db.prepare(`SELECT 1 FROM personal_reader_authorization WHERE session_id=? AND provider_id=? AND source_id=? AND version=? AND ${live}`)
      .bind(...key(binding),snapshot.version,...identity(binding,now)).first()
  }
}
