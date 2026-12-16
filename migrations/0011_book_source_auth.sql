-- 小说源账号登录：保存 refresh_token、access_token 过期时间和续期失败状态。
ALTER TABLE book_sources ADD COLUMN refresh_token TEXT;
ALTER TABLE book_sources ADD COLUMN token_expires_at INTEGER;
ALTER TABLE book_sources ADD COLUMN auth_error TEXT;
CREATE INDEX IF NOT EXISTS idx_book_sources_auth ON book_sources(auth_error);
