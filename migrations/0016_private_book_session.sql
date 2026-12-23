-- Candidate explicit migration. Apply only after separate approval.
-- No source secrets, grant row, legacy data mutation, or production activation.
CREATE TABLE IF NOT EXISTS personal_reader_book_session (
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
);
CREATE INDEX IF NOT EXISTS private_book_session_source ON personal_reader_book_session(source_id);
CREATE INDEX IF NOT EXISTS private_book_session_expiry ON personal_reader_book_session(expires_at);
CREATE TRIGGER IF NOT EXISTS private_book_source_revoke
  AFTER UPDATE OF enabled,is_special,source_url,rule_json,headers,cookie,token,account,password,refresh_token ON book_sources
  WHEN OLD.enabled=1 AND OLD.is_special=1 AND COALESCE(TRIM(OLD.headers),'')='' AND COALESCE(TRIM(OLD.cookie),'')='' AND COALESCE(TRIM(OLD.token),'')='' AND COALESCE(TRIM(OLD.account),'')='' AND COALESCE(TRIM(OLD.password),'')='' AND COALESCE(TRIM(OLD.refresh_token),'')=''
  BEGIN DELETE FROM personal_reader_book_session WHERE source_id=OLD.id; END;
