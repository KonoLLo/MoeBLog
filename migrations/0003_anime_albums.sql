-- 番剧：按星期分组，前台时间轴按这张表渲染
CREATE TABLE anime (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  cover TEXT,
  weekday INTEGER NOT NULL DEFAULT 1,
  watched_ep INTEGER NOT NULL DEFAULT 0,
  total_ep INTEGER NOT NULL DEFAULT 0,
  score REAL,
  status TEXT NOT NULL DEFAULT '连载中',
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_anime_weekday ON anime(weekday, id);

-- 相册：把图床里的图片按文件夹归类
CREATE TABLE albums (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  image_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_albums_name ON albums(name, created_at DESC);
