-- ============ 博客 ============
CREATE TABLE posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  excerpt TEXT,
  category TEXT,
  tags TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  pinned INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  ai_summary TEXT,
  ai_seo TEXT,
  ai_related TEXT,
  ai_generated_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_posts_slug ON posts(slug);
CREATE INDEX idx_posts_status_created ON posts(status, pinned DESC, created_at DESC);
CREATE INDEX idx_posts_category ON posts(category);

-- 全文搜索。
-- 不用外部内容表 + 触发器：SQL 里没法做中文分词，改为独立表，
-- 由 Worker 在写入时同步，内容是逐字拆开的中文（见 src/modules/blog/post.ts 的 segment）。
-- 这样 unicode61 分词器才能把「边缘函数」切成单字，搜「边缘」才命中。
CREATE VIRTUAL TABLE posts_fts USING fts5(
  post_id UNINDEXED,
  title_seg,
  content_seg
);

-- 评论
CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  author TEXT NOT NULL,
  content TEXT NOT NULL,
  ai_verdict TEXT,
  approved INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_comments_post ON comments(post_id, approved, created_at DESC);

-- ============ 视频采集站（苹果 CMS 协议） ============
CREATE TABLE video_sites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  api_url TEXT NOT NULL,
  protocol TEXT NOT NULL DEFAULT 'json',
  enabled INTEGER NOT NULL DEFAULT 1,
  timeout_ms INTEGER NOT NULL DEFAULT 3000,
  last_checked_at INTEGER,
  last_latency_ms INTEGER,
  created_at INTEGER NOT NULL
);

-- 播放记录（进度节流到 10 秒上报一次）
CREATE TABLE watch_progress (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_key TEXT NOT NULL,
  site_name TEXT NOT NULL,
  video_id TEXT NOT NULL,
  title TEXT,
  episode TEXT,
  position_sec INTEGER NOT NULL,
  duration_sec INTEGER,
  updated_at INTEGER NOT NULL,
  UNIQUE(user_key, site_name, video_id, episode)
);
CREATE INDEX idx_progress_user ON watch_progress(user_key, updated_at DESC);

-- 代理 Referer 规则
CREATE TABLE proxy_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL UNIQUE,
  referer TEXT,
  origin TEXT,
  user_agent TEXT
);

-- ============ 漫画源（Venera 书源 JS） ============
CREATE TABLE comic_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  source_key TEXT NOT NULL UNIQUE,
  script TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  image_mode TEXT NOT NULL DEFAULT 'direct',
  last_checked_at INTEGER,
  last_latency_ms INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_comic_sources_enabled ON comic_sources(enabled);

-- ============ 书源（阅读 App 格式 JSON） ============
CREATE TABLE book_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  source_url TEXT NOT NULL UNIQUE,
  rule_json TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_checked_at INTEGER,
  last_latency_ms INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_book_sources_enabled ON book_sources(enabled);

-- ============ AI 额度保险丝 ============
-- 每次调用前先 +1，超过上限就不发请求。上限值存在 site_config 里。
CREATE TABLE ai_usage (
  day TEXT NOT NULL,
  category TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, category)
);

-- ============ 站点配置 ============
CREATE TABLE site_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT INTO site_config (key, value, updated_at) VALUES
  ('ai_daily_limit', '200', 0),
  ('ai_limit_write', '100', 0),
  ('ai_limit_generate', '30', 0),
  ('ai_limit_search', '40', 0),
  ('ai_limit_comment', '30', 0),
  ('music_server', 'netease', 0),
  ('music_type', 'playlist', 0),
  ('music_id', '', 0),
  ('live2d_enabled', 'true', 0);
