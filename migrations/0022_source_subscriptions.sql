CREATE TABLE IF NOT EXISTS source_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK(kind IN ('book', 'comic')),
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  UNIQUE(kind, url)
);

CREATE TABLE IF NOT EXISTS book_source_backups (
  source_id INTEGER PRIMARY KEY REFERENCES book_sources(id) ON DELETE CASCADE,
  previous TEXT NOT NULL,
  applied_hash TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS comic_source_backups (
  source_id INTEGER PRIMARY KEY REFERENCES comic_sources(id) ON DELETE CASCADE,
  previous TEXT NOT NULL,
  applied_hash TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
