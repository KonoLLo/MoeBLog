/** New isolated reader tables only. Keep migrations/0015 in lockstep. */
export const READER_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS personal_reader_owner (slot INTEGER PRIMARY KEY CHECK(slot=1), owner_id TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)))`,
  `CREATE TABLE IF NOT EXISTS personal_reader_session (
    token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64),
    session_id TEXT NOT NULL UNIQUE,
    owner_id TEXT NOT NULL REFERENCES personal_reader_owner(owner_id),
    epoch TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL CHECK(expires_at=created_at+1800)
  )`,
  `CREATE INDEX IF NOT EXISTS personal_reader_expiry ON personal_reader_session(expires_at)`,
  `CREATE INDEX IF NOT EXISTS personal_reader_active ON personal_reader_session(owner_id,epoch,expires_at)`,
  `CREATE TABLE IF NOT EXISTS personal_reader_authorization (
    session_id TEXT NOT NULL REFERENCES personal_reader_session(session_id) ON DELETE CASCADE,
    provider_id TEXT NOT NULL, source_id INTEGER NOT NULL,
    version INTEGER NOT NULL CHECK(version>=1),
    state_json TEXT NOT NULL CHECK(length(CAST(state_json AS BLOB))<=8192),
    PRIMARY KEY(session_id,provider_id,source_id)
  )`,
] as const
const normalize=(sql:string)=>sql.toLowerCase().replace(/\bif\s+not\s+exists\b/g,'').replace(/\s+/g,'').replace(/;$/,'')
const definitions=new Map(READER_SCHEMA_STATEMENTS.map(sql=>[sql.match(/IF NOT EXISTS (\w+)/)![1],normalize(sql)]))
type Definition={name:string;sql:string|null}
/** An incompatible pre-existing object is not silently treated as a migration. */
export function validateReaderDefinitions(rows:readonly Definition[],requireAll=false):void{
  const found=new Map(rows.map(row=>[row.name,row.sql]))
  for(const [name,expected] of definitions){
    if(!found.has(name)){if(requireAll)throw Error('personal reader schema unavailable');continue}
    const sql=found.get(name)
    if(!sql||normalize(sql)!==expected)throw Error('personal reader schema conflict')
  }
}
export async function assertReaderSchema(db:D1Database):Promise<void>{
  const {results}=await db.prepare(`SELECT name,sql FROM sqlite_master WHERE name IN (?,?,?,?,?)`).bind(...definitions.keys()).all<Definition>()
  validateReaderDefinitions(results,true)
}
