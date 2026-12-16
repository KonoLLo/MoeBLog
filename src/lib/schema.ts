/**
 * 建表语句放在代码里，而不是只靠 migrations/ 目录。
 *
 * 原因：一键部署时平台只会构建和上传，不会替我们跑 migrations，
 * 站点第一次被访问时在这里把表补齐，这样才是真的「点一下就能用」。
 * migrations/ 仍然保留，给本地开发和手动部署用，两边内容保持一致。
 */

const STATEMENTS: string[] = [
  /* ---------- 博客 ---------- */
  `CREATE TABLE IF NOT EXISTS posts (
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
    cover TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_slug ON posts(slug)`,
  `CREATE INDEX IF NOT EXISTS idx_posts_status_created ON posts(status, pinned DESC, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_posts_category ON posts(category)`,

  // 全文搜索用独立表：内容是逐字拆开的中文，unicode61 才能把「边缘函数」切成单字
  `CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(post_id UNINDEXED, title_seg, content_seg)`,

  `CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    author TEXT NOT NULL,
    content TEXT NOT NULL,
    ai_verdict TEXT,
    approved INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, approved, created_at DESC)`,

  /* ---------- 视频 ---------- */
  `CREATE TABLE IF NOT EXISTS video_sites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    api_url TEXT NOT NULL,
    protocol TEXT NOT NULL DEFAULT 'json',
    enabled INTEGER NOT NULL DEFAULT 1,
    timeout_ms INTEGER NOT NULL DEFAULT 3000,
    sort_order INTEGER,
    last_checked_at INTEGER,
    last_latency_ms INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS watch_progress (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_progress_user ON watch_progress(user_key, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS proxy_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    domain TEXT NOT NULL UNIQUE,
    referer TEXT,
    origin TEXT,
    user_agent TEXT
  )`,

  /* ---------- 书源 ---------- */
  `CREATE TABLE IF NOT EXISTS comic_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    source_key TEXT NOT NULL UNIQUE,
    script TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    image_mode TEXT NOT NULL DEFAULT 'direct',
    sort_order INTEGER,
    last_checked_at INTEGER,
    last_latency_ms INTEGER,
    account TEXT,
    password TEXT,
    headers TEXT,
    cookie TEXT,
    token TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_comic_sources_enabled ON comic_sources(enabled)`,
  `CREATE TABLE IF NOT EXISTS book_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    source_url TEXT NOT NULL UNIQUE,
    rule_json TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER,
    last_checked_at INTEGER,
    last_latency_ms INTEGER,
    headers TEXT,
    cookie TEXT,
    token TEXT,
    account TEXT,
    password TEXT,
    refresh_token TEXT,
    token_expires_at INTEGER,
    auth_error TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_book_sources_enabled ON book_sources(enabled)`,
  `CREATE INDEX IF NOT EXISTS idx_book_sources_auth ON book_sources(auth_error)`,

  /* ---------- AI 额度 ---------- */
  `CREATE TABLE IF NOT EXISTS ai_usage (
    day TEXT NOT NULL,
    category TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, category)
  )`,

  /* ---------- 站点配置 ---------- */
  `CREATE TABLE IF NOT EXISTS site_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `INSERT OR IGNORE INTO site_config (key, value, updated_at) VALUES
    ('ai_daily_limit', '200', 0),
    ('ai_limit_write', '100', 0),
    ('ai_limit_generate', '30', 0),
    ('ai_limit_search', '40', 0),
    ('ai_limit_comment', '30', 0),
    ('music_server', 'netease', 0),
    ('music_type', 'playlist', 0),
    ('music_id', '', 0),
    ('live2d_enabled', 'true', 0),
    ('nav_menu', '', 0),
    ('hero_title', '', 0),
    ('hero_subtitle', '', 0),
    ('hero_primary_text', '', 0),
    ('hero_primary_url', '', 0),
    ('hero_secondary_text', '', 0),
    ('hero_secondary_url', '', 0),
    ('hero_carousel_seconds', '6.5', 0),
    ('analytics_enabled', 'true', 0),
    ('analytics_head', '', 0),
    ('analytics_body', '', 0),
    ('custom_code_enabled', 'true', 0),
    ('custom_css', '', 0),
    ('custom_js', '', 0),
    ('site_verify_google', '', 0),
    ('site_verify_bing', '', 0),
    ('site_verify_baidu', '', 0),
    ('maintenance_enabled', 'false', 0),
    ('maintenance_title', '站点维护中', 0),
    ('maintenance_message', '站点正在维护升级，请稍后再来。', 0),
    ('tavern_url', '', 0)`,

  /* ---------- 图床与相册 ---------- */
  `CREATE TABLE IF NOT EXISTS images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    backend TEXT NOT NULL,
    remote_key TEXT NOT NULL,
    url TEXT NOT NULL,
    size INTEGER NOT NULL,
    mime TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_images_created ON images(created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS albums (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    image_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_albums_name ON albums(name, created_at DESC)`,

  /* ---------- 番剧 ---------- */
  `CREATE TABLE IF NOT EXISTS anime (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_anime_weekday ON anime(weekday, id)`,

  /* ---------- 服务器监控 ---------- */
  `CREATE TABLE IF NOT EXISTS monitor_nodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    note TEXT,
    last_seen INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS monitor_records (
    node_id INTEGER NOT NULL,
    ts INTEGER NOT NULL,
    cpu REAL,
    load1 REAL,
    load5 REAL,
    load15 REAL,
    mem_used INTEGER,
    mem_total INTEGER,
    swap_used INTEGER,
    swap_total INTEGER,
    disk_used INTEGER,
    disk_total INTEGER,
    net_in INTEGER,
    net_out INTEGER,
    uptime INTEGER,
    PRIMARY KEY (node_id, ts)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_monitor_records_node_ts ON monitor_records(node_id, ts DESC)`,
]

let ready = false
/** 老库升级要补的列：表名、列名、类型 */
const NEED_COLUMNS: [string, string, string][] = [
  ['posts', 'cover', 'TEXT'],
  ['comic_sources', 'account', 'TEXT'],
  ['comic_sources', 'password', 'TEXT'],
  ['comic_sources', 'headers', 'TEXT'],
  ['comic_sources', 'cookie', 'TEXT'],
  ['comic_sources', 'token', 'TEXT'],
  // 后台要手动调源的先后；NULL 表示还没排过，查询时按 id 兜底
  ['comic_sources', 'sort_order', 'INTEGER'],
  ['book_sources', 'sort_order', 'INTEGER'],
  ['book_sources', 'headers', 'TEXT'],
  ['book_sources', 'cookie', 'TEXT'],
  ['book_sources', 'token', 'TEXT'],
  ['book_sources', 'account', 'TEXT'],
  ['book_sources', 'password', 'TEXT'],
  ['book_sources', 'refresh_token', 'TEXT'],
  ['book_sources', 'token_expires_at', 'INTEGER'],
  ['book_sources', 'auth_error', 'TEXT'],
  ['video_sites', 'sort_order', 'INTEGER'],
]

/** 老库要补的索引：名字、建索引语句。STATEMENTS 里的 CREATE TABLE 不会动已存在的表 */
const NEED_INDEXES: [string, string][] = [
  ['idx_video_sites_enabled', 'CREATE INDEX IF NOT EXISTS idx_video_sites_enabled ON video_sites(enabled)'],
  ['idx_book_sources_auth', 'CREATE INDEX IF NOT EXISTS idx_book_sources_auth ON book_sources(auth_error)'],
]

/**
 * 站点第一次被访问时把表补齐。已建好就直接返回，每个实例只查一次。
 *
 * 原来这里是 4 条注定报 duplicate column 的 ALTER 串行跑 + 一次 sqlite_master 读，
 * 冷 isolate 首请求要付 5 次 D1 往返（约 100–300ms）。现在压成一次探测查询，
 * 只在真缺列/缺索引时才发写请求。
 */
let initializing: Promise<void> | undefined

export async function ensureSchema(db: D1Database): Promise<void> {
  if (ready) return
  // 首屏多个 API 同时到达时，共用一次探测；失败后允许重试。
  initializing ??= initialize(db).finally(() => { initializing = undefined })
  return initializing
}

async function initialize(db: D1Database): Promise<void> {

  const cols = NEED_COLUMNS.map(
    ([t, c]) => `(SELECT COUNT(*) FROM pragma_table_info('${t}') WHERE name = '${c}') AS "c_${t}_${c}"`,
  ).join(', ')
  const idx = NEED_INDEXES.map(([n]) => `(SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = '${n}') AS "i_${n}"`).join(', ')
  const probe = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'site_config') AS site_config, ${cols}${idx ? ', ' + idx : ''}`,
    )
    .first<Record<string, number>>()

  if (!probe?.site_config) {
    for (const sql of STATEMENTS) {
      try {
        await db.prepare(sql).run()
      } catch {
        // 对象已存在（多实例并发首访）就跳过
      }
    }
  } else {
    const missingCols = NEED_COLUMNS.filter(([t, c]) => !probe[`c_${t}_${c}`])
    const missingIdx = NEED_INDEXES.filter(([n]) => !probe[`i_${n}`])
    if (missingCols.length || missingIdx.length) {
      await db.batch([
        ...missingCols.map(([t, c, type]) => db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`)),
        ...missingIdx.map(([, sql]) => db.prepare(sql)),
      ])
    }
  }

  ready = true
}
