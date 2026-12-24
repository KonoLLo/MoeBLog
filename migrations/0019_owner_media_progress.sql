-- Private, administrator-only resume state. Guest history stays on-device.
CREATE TABLE IF NOT EXISTS owner_media_progress_epoch (
  kind TEXT PRIMARY KEY,
  generation INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS owner_media_progress (
  kind TEXT NOT NULL,
  slot TEXT NOT NULL,
  item_key TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  generation INTEGER NOT NULL,
  PRIMARY KEY(kind,slot,item_key)
);
CREATE INDEX IF NOT EXISTS idx_owner_media_progress_recent
  ON owner_media_progress(kind,slot,updated_at DESC);
