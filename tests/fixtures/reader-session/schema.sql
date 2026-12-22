-- Disposable local test schema only; NOT a production migration.
CREATE TABLE personal_reader_owner (slot INTEGER PRIMARY KEY CHECK(slot=1), owner_id TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)));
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

CREATE TABLE personal_reader_authorization (
  session_id TEXT NOT NULL REFERENCES personal_reader_session(session_id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL, source_id INTEGER NOT NULL,
  version INTEGER NOT NULL CHECK(version>=1),
  state_json TEXT NOT NULL CHECK(length(CAST(state_json AS BLOB))<=8192),
  PRIMARY KEY(session_id,provider_id,source_id)
);
