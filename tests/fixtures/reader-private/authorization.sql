-- Disposable candidate only; not a production migration.
CREATE TABLE personal_reader_authorization (
  session_id TEXT NOT NULL REFERENCES personal_reader_session(session_id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL, source_id INTEGER NOT NULL,
  version INTEGER NOT NULL CHECK(version>=1),
  state_json TEXT NOT NULL CHECK(length(CAST(state_json AS BLOB))<=8192),
  PRIMARY KEY(session_id,provider_id,source_id)
);
