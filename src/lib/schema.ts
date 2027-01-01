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
  `CREATE INDEX IF NOT EXISTS idx_comments_pending ON comments(created_at DESC, id DESC, post_id) WHERE approved = 0`,

  `CREATE TABLE IF NOT EXISTS friend_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    description TEXT NOT NULL,
    logo TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_friend_links_status ON friend_links(status, id DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_links_active ON friend_links(url) WHERE status <> 'rejected'`,

  /* ---------- 视频 ---------- */
  `CREATE TABLE IF NOT EXISTS emby_servers (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL UNIQUE,
    credential TEXT,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
    is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0, 1) AND is_default <= enabled)
  )`,
  `CREATE TABLE IF NOT EXISTS video_sites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    api_url TEXT NOT NULL,
    protocol TEXT NOT NULL DEFAULT 'json',
    enabled INTEGER NOT NULL DEFAULT 1,
    is_special INTEGER NOT NULL DEFAULT 0,
    timeout_ms INTEGER NOT NULL DEFAULT 3000,
    sort_order INTEGER,
    last_checked_at INTEGER,
    last_latency_ms INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_video_sites_enabled ON video_sites(enabled)`,
  `CREATE TABLE IF NOT EXISTS video_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK(kind = 'video'),
    name TEXT NOT NULL,
    url TEXT NOT NULL UNIQUE
  )`,
  `CREATE TABLE IF NOT EXISTS video_subscription_sites (
    subscription_id INTEGER NOT NULL REFERENCES video_subscriptions(id) ON DELETE CASCADE,
    site_key TEXT NOT NULL,
    source_id INTEGER NOT NULL REFERENCES video_sites(id) ON DELETE CASCADE,
    PRIMARY KEY(subscription_id, site_key),
    UNIQUE(subscription_id, source_id)
  )`,
  `CREATE TABLE IF NOT EXISTS video_source_backups (
    source_id INTEGER PRIMARY KEY REFERENCES video_sites(id) ON DELETE CASCADE,
    previous TEXT NOT NULL,
    applied TEXT NOT NULL,
    updated_at INTEGER NOT NULL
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

  /* ---------- 管理员进度 ---------- */
  `CREATE TABLE IF NOT EXISTS owner_media_progress_epoch (
  kind TEXT PRIMARY KEY,
  generation INTEGER NOT NULL DEFAULT 0
)`,
  `CREATE TABLE IF NOT EXISTS owner_media_progress (
  kind TEXT NOT NULL,
  slot TEXT NOT NULL,
  item_key TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  generation INTEGER NOT NULL,
  PRIMARY KEY(kind,slot,item_key)
)`,
  `CREATE INDEX IF NOT EXISTS idx_owner_media_progress_recent
  ON owner_media_progress(kind,slot,updated_at DESC)`,

  /* ---------- 书源 ---------- */
  `CREATE TABLE IF NOT EXISTS comic_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    source_key TEXT NOT NULL UNIQUE,
    script TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    is_special INTEGER NOT NULL DEFAULT 0,
    image_mode TEXT NOT NULL DEFAULT 'direct',
    sort_order INTEGER,
    last_checked_at INTEGER,
    last_latency_ms INTEGER,
    headers TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_comic_sources_enabled ON comic_sources(enabled)`,
  `CREATE TABLE IF NOT EXISTS book_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    source_url TEXT NOT NULL UNIQUE,
    rule_json TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    is_special INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER,
    last_checked_at INTEGER,
    last_latency_ms INTEGER,
    headers TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_book_sources_enabled ON book_sources(enabled)`,
  `CREATE TABLE IF NOT EXISTS source_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK(kind IN ('book', 'comic')),
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    UNIQUE(kind, url)
  )`,
  `CREATE TABLE IF NOT EXISTS book_source_backups (
    source_id INTEGER PRIMARY KEY REFERENCES book_sources(id) ON DELETE CASCADE,
    previous TEXT NOT NULL,
    applied_hash TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS comic_source_backups (
    source_id INTEGER PRIMARY KEY REFERENCES comic_sources(id) ON DELETE CASCADE,
    previous TEXT NOT NULL,
    applied_hash TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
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
    ('_blog_revision', 'initial', 0),
    ('ai_daily_limit', '200', 0),
    ('ai_limit_write', '100', 0),
    ('ai_limit_generate', '30', 0),
    ('ai_limit_search', '40', 0),
    ('ai_limit_comment', '30', 0),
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
    thumb_url TEXT,
    thumb_remote_key TEXT,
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
    interval_sec INTEGER NOT NULL DEFAULT 60,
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
  `CREATE TABLE IF NOT EXISTS dnshe_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0,
  domains TEXT NOT NULL DEFAULT '[]'
)`,
  `CREATE TABLE IF NOT EXISTS dnshe_runs (
  month TEXT PRIMARY KEY,
  checked_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  results TEXT NOT NULL DEFAULT '[]'
)`,
]

let readyUntil = 0
/** 老库升级要补的列：表名、列名、类型 */
const NEED_COLUMNS: [string, string, string][] = [
  ['posts', 'cover', 'TEXT'],
  ['images', 'thumb_url', 'TEXT'],
  ['images', 'thumb_remote_key', 'TEXT'],
  ['comic_sources', 'headers', 'TEXT'],
  // 后台要手动调源的先后；NULL 表示还没排过，查询时按 id 兜底
  ['comic_sources', 'sort_order', 'INTEGER'],
  ['book_sources', 'sort_order', 'INTEGER'],
  ['book_sources', 'headers', 'TEXT'],
  ['video_sites', 'sort_order', 'INTEGER'],
  ['monitor_nodes', 'interval_sec', 'INTEGER NOT NULL DEFAULT 60'],
  ['video_sites', 'is_special', 'INTEGER NOT NULL DEFAULT 0'],
  ['comic_sources', 'is_special', 'INTEGER NOT NULL DEFAULT 0'],
  ['book_sources', 'is_special', 'INTEGER NOT NULL DEFAULT 0'],
]

// 修改建表语句或升级规则时递增。每日复核可发现部署以外的结构变更。
const SCHEMA_VERSION = '14'
const RECHECK_SECONDS = 86400
let initializing: Promise<void> | undefined

export async function ensureSchema(db: D1Database): Promise<void> {
  if (Date.now() < readyUntil) return
  initializing ??= initialize(db).finally(() => { initializing = undefined })
  return initializing
}

async function isCurrent(db: D1Database, now: number): Promise<boolean> {
  try {
    const hit = await db.prepare(
      "SELECT 1 AS ok FROM site_config WHERE key = '_schema_version' AND value = ? AND updated_at >= ?",
    ).bind(SCHEMA_VERSION, now - RECHECK_SECONDS).first()
    return !!hit
  } catch (err) {
    // 仅空库没有配置表。额度、超时等错误必须交给上层退避，不能当成新库执行 DDL。
    if (/no such table: (?:main\.)?site_config\b/i.test(String(err))) return false
    throw err
  }
}

async function initialize(db: D1Database): Promise<void> {
  const now = Math.floor(Date.now() / 1000)
  if (!(await isCurrent(db, now))) await reconcile(db, now)
  readyUntil = Date.now() + RECHECK_SECONDS * 1000
}

async function reconcile(db: D1Database, now: number): Promise<void> {
  // 每个旧表只读一次列名。尚不存在的表直接按最新定义创建。
  const { results } = await db.prepare("SELECT name,sql,type FROM sqlite_master WHERE type IN ('table','index','view','trigger')").all<{ name: string; sql: string|null; type:string }>()
  const existing = new Set(results.filter(row=>row.type==='table'||row.type==='index').map(row => row.name))
  const tables = [...new Set(NEED_COLUMNS.map(([table]) => table))].filter(table => existing.has(table))
  const columns = new Set<string>()
  if (tables.length) {
    const info = await db.batch<{ name: string }>(
      tables.map(table => db.prepare(`SELECT name FROM pragma_table_info('${table}')`)),
    )
    info.forEach(({ results }, i) => {
      for (const row of results) columns.add(`${tables[i]}.${row.name}`)
    })
  }

  const changes = NEED_COLUMNS
    .filter(([table, col]) => existing.has(table) && !columns.has(`${table}.${col}`))
    .map(([table, col, type]) => db.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`))
  for (const sql of STATEMENTS) {
    const name = sql.match(/IF NOT EXISTS (\w+)/i)?.[1]
    if (name ? !existing.has(name) : !existing.has('site_config')) changes.push(db.prepare(sql))
  }

  if (existing.has('site_config')) changes.push(db.prepare("INSERT OR IGNORE INTO site_config (key, value, updated_at) VALUES ('_blog_revision', 'initial', 0)"))

  // D1 batch 原子提交，补列、建索引任一失败都不能留下成功标记。
  changes.push(db.prepare(
    `INSERT INTO site_config (key, value, updated_at) VALUES ('_schema_version', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(SCHEMA_VERSION, now))
  try {
    await db.batch(changes)
  } catch (err) {
    // 另一实例可能在读取列名后抢先完成升级。只接受已提交的同版本标记。
    if (!/duplicate column name/i.test(String(err)) || !(await isCurrent(db, now))) throw err
  }
}
