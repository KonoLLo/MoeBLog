-- Disposable local test schema only; NOT a production migration.
CREATE TABLE personal_reader_owner (slot INTEGER PRIMARY KEY CHECK(slot=1), owner_id TEXT NOT NULL UNIQUE);
CREATE TABLE personal_reader_session (
  token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64),
  session_id TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL REFERENCES personal_reader_owner(owner_id),
  epoch TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at=created_at+1800)
);
CREATE INDEX personal_reader_expiry ON personal_reader_session(expires_at);
CREATE INDEX personal_reader_active ON personal_reader_session(owner_id,epoch,expires_at);
