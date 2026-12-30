export type Bindings = {
  /** 系统维护专用，备份密钥不能与会话和图床凭据混用。 */
  BACKUP_SECRET?: string
  BACKUP_WORKFLOW?: Workflow<{ job: string }>
  CF_ANALYTICS_TOKEN?: string
  CF_ACCOUNT_ID?: string
  MAINTENANCE_TG_TOKEN?: string
  MAINTENANCE_TG_CHAT?: string
  MAINTENANCE_WEBHOOK_URL?: string
  DNSHE_API_KEY?: string
  DNSHE_API_SECRET?: string
  DB: D1Database
  ASSETS: Fetcher
  /** 热点数据缓存：站点配置、分类标签、热门文章。写额度只有 1000/天，只缓存低频变化的数据 */
  CACHE?: KVNamespace
  /** 图床可选后端。注意 R2 在大陆访问同样慢，图片要快得走国内 CDN */
  IMG_BUCKET?: R2Bucket
  /** 管理员初始密码；首次部署必须通过 wrangler secret 设置强密码。 */
  ADMIN_PASSWORD?: string
  /** 登录会话签名密钥 */
  SESSION_SECRET?: string
  /** 播放地址签名密钥，上线用 wrangler secret 设置 */
  STREAM_SECRET?: string
  /** TMDB 周榜未在后台配置时的备用凭据。两者都存在时优先使用只读令牌。 */
  TMDB_READ_TOKEN?: string
  TMDB_API_KEY?: string
  /** 环境变量兜底；后台「AI 接入」填写后以后台配置优先 */
  GEMINI_API_KEY?: string
  /** 环境变量兜底（也可用于本地测试指向模拟服务）；后台配置优先 */
  GEMINI_BASE?: string
  /** 图床后端：webdav | telegram | r2（未绑定 R2 时会自动跳过 R2 驱动） */
  IMG_BACKEND?: string
  IMG_WEBDAV_URL?: string
  IMG_WEBDAV_USER?: string
  IMG_WEBDAV_PASS?: string
  IMG_PUBLIC_BASE?: string
  IMG_TG_TOKEN?: string
  IMG_TG_CHAT?: string
  /** 环境变量兜底；后台「网盘对接」填写后以后台配置优先 */
  OPENLIST_URL?: string
  OPENLIST_TOKEN?: string
}
