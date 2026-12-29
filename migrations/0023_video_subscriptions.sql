CREATE TABLE IF NOT EXISTS video_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK(kind = 'video'),
  name TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS video_subscription_sites (
  subscription_id INTEGER NOT NULL REFERENCES video_subscriptions(id) ON DELETE CASCADE,
  site_key TEXT NOT NULL,
  source_id INTEGER NOT NULL REFERENCES video_sites(id) ON DELETE CASCADE,
  PRIMARY KEY(subscription_id, site_key),
  UNIQUE(subscription_id, source_id)
);

CREATE TABLE IF NOT EXISTS video_source_backups (
  source_id INTEGER PRIMARY KEY REFERENCES video_sites(id) ON DELETE CASCADE,
  previous TEXT NOT NULL,
  applied TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
