-- 图床元数据。文件本体在外部后端（WebDAV / Telegram / S3），
-- 这里只存索引。驱动列表里没有 R2 —— 它是唯一超额会真扣钱的产品。
CREATE TABLE images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  backend TEXT NOT NULL,
  remote_key TEXT NOT NULL,
  url TEXT NOT NULL,
  size INTEGER NOT NULL,
  mime TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_images_created ON images(created_at DESC);
