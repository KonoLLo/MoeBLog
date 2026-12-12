export type Bindings = {
  DB: D1Database
  ASSETS: Fetcher
  /** 热点数据缓存：站点配置、分类标签、热门文章。写额度只有 1000/天，只缓存低频变化的数据 */
  CACHE?: KVNamespace
  /** 图床可选后端。注意 R2 在大陆访问同样慢，图片要快得走国内 CDN */
  IMG_BUCKET?: R2Bucket
  /** 管理员密码。不设就没法登录，后台完全锁死。 */
  ADMIN_PASSWORD?: string
  /** 登录会话签名密钥 */
  SESSION_SECRET?: string
  /** 播放地址签名密钥，上线用 wrangler secret 设置 */
  STREAM_SECRET?: string
  GEMINI_API_KEY?: string
  /** 仅本地测试用：把 Gemini 接口指到模拟服务 */
  GEMINI_BASE?: string
  /** 图床后端：webdav | telegram。驱动列表里没有 R2，是刻意的 */
  IMG_BACKEND?: string
  IMG_WEBDAV_URL?: string
  IMG_WEBDAV_USER?: string
  IMG_WEBDAV_PASS?: string
  IMG_PUBLIC_BASE?: string
  IMG_TG_TOKEN?: string
  IMG_TG_CHAT?: string
  OPENLIST_URL?: string
  OPENLIST_TOKEN?: string
}
