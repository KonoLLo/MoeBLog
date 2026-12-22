/** Site-owner feature gate kept entirely in the new reader tables. */
export async function readerEnabled(db:D1Database):Promise<boolean>{
  const row=await db.prepare('SELECT enabled FROM personal_reader_owner WHERE slot=1').first<{enabled:number}>()
  return row?.enabled===1
}
export async function setReaderEnabled(db:D1Database,enabled:boolean):Promise<void>{
  if(enabled){
    await db.prepare(`INSERT INTO personal_reader_owner(slot,owner_id,enabled) VALUES(1,?,1)
      ON CONFLICT(slot) DO UPDATE SET enabled=1`).bind(crypto.randomUUID()).run()
  }else{
    // Atomically stop future access and remove all *new reader* sessions and
    // their authorization rows. No existing site/auth/source data is touched.
    await db.batch([
      db.prepare('UPDATE personal_reader_owner SET enabled=0 WHERE slot=1'),
      db.prepare('DELETE FROM personal_reader_session'),
    ])
  }
}
