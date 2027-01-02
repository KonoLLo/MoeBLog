import { DECORATIONS } from '@/lib/siteConfig'

export const SCOPE_TABS = {
  site: [
    { id: 'basic', label: '站点资料' },
    { id: 'layout', label: '页面布局' },
    { id: 'appearance', label: '主题外观' },
    { id: 'posts', label: '文章设置' },
    { id: 'comments', label: '评论设置' },
    { id: 'seo', label: '搜索与统计' },
    { id: 'code', label: '自定义代码' },
  ],
  extensions: [
    { id: 'music', label: '音乐播放器' },
    { id: 'quote', label: '每日一言' },
    { id: 'live2d', label: 'Live2D' },
    { id: 'bangumi', label: '番剧时刻表' },
    { id: 'tavern', label: '酒馆' },
    { id: 'cdn', label: 'CDN 加速' },
  ],
  maintenance: [
    { id: 'maintenance', label: '常规维护' },
    { id: 'backup', label: '备份与恢复' },
    { id: 'usage', label: '用量监控' },
    { id: 'health', label: '健康检查' },
  ],
  video: [{ id: 'video', label: '播放去广告' }],
} as const
export type SettingsScope = keyof typeof SCOPE_TABS
export type TabId = (typeof SCOPE_TABS)[SettingsScope][number]['id']

export const BASIC_FIELDS = [
  { key: 'site_name', label: '站点名称', placeholder: 'MoeBLog', maxlength: 300 },
  { key: 'site_slogan', label: '一句话介绍', placeholder: '一个人的二次元小站', maxlength: 300 },
  { key: 'site_url', label: '站点地址', placeholder: 'https://example.com（用于 canonical / sitemap / robots）', maxlength: 300 },
  { key: 'site_logo_url', label: '站点 Logo', placeholder: 'https://… 或 /logo.png（留空用默认图标）', maxlength: 500 },
  { key: 'site_favicon_url', label: 'Favicon', placeholder: 'https://… 或 /logo.png（留空用默认）', maxlength: 500 },
]

export const PROFILE_FIELDS = [
  { key: 'profile_name', label: '昵称', placeholder: '你的昵称' },
  { key: 'profile_bio', label: '个性签名', placeholder: '你的个性签名' },
  { key: 'profile_url', label: '头像点击跳转', placeholder: '/about（站内路径或完整链接）' },
  { key: 'avatar_url', label: '头像地址', placeholder: 'https://…（留空使用站点 Logo）' },
]

/** 和侧栏个人卡的状态徽章一一对应，改这里要同步 SideProfile.vue 的 STATUSES */
export const STATUSES = [
  { v: 'online', n: '在线中', key: 'status_text_online' },
  { v: 'energetic', n: '元气满满', key: 'status_text_energetic' },
  { v: 'emo', n: 'emo中', key: 'status_text_emo' },
  { v: 'study', n: '学习中', key: 'status_text_study' },
  { v: 'busy', n: '忙碌中', key: 'status_text_busy' },
  { v: 'dnd', n: '请勿打扰', key: 'status_text_dnd' },
  { v: 'sleep', n: '睡觉中', key: 'status_text_sleep' },
  { v: 'away', n: '暂时离开', key: 'status_text_away' },
]
export const STATUS_OPTIONS = STATUSES.map((s) => ({ value: s.v, label: s.n }))

export const SOCIALS = [
  { key: 'social_github', label: 'GitHub', placeholder: 'https://github.com/你的用户名' },
  { key: 'social_bilibili', label: 'bilibili', placeholder: 'https://space.bilibili.com/123456' },
  { key: 'social_twitter', label: 'Twitter / X', placeholder: 'https://x.com/你的用户名' },
  { key: 'social_qq', label: 'QQ', placeholder: 'tencent://message/?uin=123456' },
  { key: 'social_email', label: '邮箱', placeholder: 'mailto:you@example.com' },
]

export const HITOKOTO = [
  { key: 'hitokoto_api', label: '一言接口', placeholder: '留空用 https://v1.hitokoto.cn/' },
  { key: 'hitokoto_fallback_text', label: '获取失败文案', placeholder: '世界很大，开心第一。' },
  { key: 'hitokoto_fallback_source', label: '获取失败来源', placeholder: '留空不显示来源' },
]

// 默认图由管理员按需选用，留空继续隐藏。
export const DECOS = [
  { key: 'deco_hero_url', label: '头像装饰', preset: DECORATIONS.deco_hero_url.preset, placeholder: 'https://… 或 /deco/…' },
  { key: 'deco_bg_url', label: '背景插画', preset: DECORATIONS.deco_bg_url.preset, placeholder: 'https://… 或 /deco/…' },
  { key: 'deco_footer_url', label: '页脚剪影', preset: DECORATIONS.deco_footer_url.preset, placeholder: 'https://… 或 /deco/…' },
]

export const SEO_FIELDS = [
  { key: 'site_description', label: '站点描述', placeholder: '用于 meta description，留空回退一句话介绍', maxlength: 300 },
  { key: 'site_keywords', label: '站点关键词', placeholder: '二次元, 博客, 个人站（留空不输出）', maxlength: 300 },
]

export const FOOTER_FIELDS = [
  { key: 'footer_copyright', label: '版权文案', placeholder: '留空自动生成，填写后原样显示', maxlength: 300 },
  { key: 'footer_icp', label: 'ICP 备案号', placeholder: '如 粤ICP备12345678号（留空不显示）', maxlength: 100 },
  { key: 'footer_since', label: '建站年份', placeholder: '如 2024（用于版权年份区间）', maxlength: 4 },
]

const APPEARANCE_FIELDS = [
  { key: 'home_card_style', label: '首页卡片风格' },
  { key: 'site_font', label: '全站字体' },
  { key: 'default_hue', label: '默认主题色相', placeholder: '345（0–360，留空用 345）', maxlength: 4 },
]

export const BLOG_FIELDS = [
  { key: 'posts_per_page', label: '每页文章数', placeholder: '10（1–50）', maxlength: 3 },
  { key: 'comment_max_length', label: '评论最大字数', placeholder: '600（1–5000）', maxlength: 5 },
  { key: 'comment_author_max_length', label: '昵称最大字数', placeholder: '24（1–50）', maxlength: 3 },
]

export const RSS_FIELDS = [{ key: 'rss_limit', label: 'RSS 输出篇数', placeholder: '50（0–200，0 等同关闭）', maxlength: 4 }]

export const HERO_FIELDS = [
  { key: 'hero_title', label: '主标题', placeholder: '留空不显示，例如：欢迎来到 MoeBLog', maxlength: 80 },
  { key: 'hero_subtitle', label: '副标题', placeholder: '显示在主标题下方，留空不显示', maxlength: 160 },
  { key: 'hero_primary_text', label: '主按钮文案', placeholder: '例如：开始阅读（留空不显示）', maxlength: 24 },
  { key: 'hero_primary_url', label: '主按钮链接', placeholder: '/blog/ 或 https://…', maxlength: 300 },
  { key: 'hero_secondary_text', label: '次按钮文案', placeholder: '例如：关于本站（留空不显示）', maxlength: 24 },
  { key: 'hero_secondary_url', label: '次按钮链接', placeholder: '/about/ 或 https://…', maxlength: 300 },
]

export const VERIFY_FIELDS = [
  { key: 'site_verify_google', label: 'Google 站点验证', placeholder: 'google-site-verification 的 content 值', maxlength: 200 },
  { key: 'site_verify_bing', label: 'Bing 站点验证', placeholder: 'msvalidate.01 的 content 值', maxlength: 200 },
  { key: 'site_verify_baidu', label: '百度站点验证', placeholder: 'baidu-site-verification 的 content 值', maxlength: 200 },
]

export const ANALYTICS_FIELDS = [
  {
    key: 'analytics_head',
    label: 'Head 统计代码',
    placeholder: '<script defer src="https://…"><\/script>\n或直接填写 JS 代码',
    hint: '注入到 <head>，适合统计脚本、第三方验证或 CDN 脚本；支持完整标签或纯 JS，单段最多 20000 字符。',
  },
  {
    key: 'analytics_body',
    label: 'Body 统计代码',
    placeholder: '<script>…<\/script>\n或直接填写 JS 代码',
    hint: '注入到 <body> 末尾，适合需要等节点就绪的统计脚本；同样支持完整标签或纯 JS。',
  },
]

export const CUSTOM_FIELDS = [
  {
    key: 'custom_css',
    label: '自定义 CSS',
    placeholder: 'body {\n  letter-spacing: 0.01em;\n}',
    hint: '以前台 <style> 注入，留空不加载；后台页面不会应用这些样式。',
  },
  {
    key: 'custom_js',
    label: '自定义 JS',
    placeholder: 'console.log("MoeBLog ready")',
    hint: '以前台 <script> 注入，留空不加载；适合小脚本或第三方初始化代码。',
  },
]

export const INTEGRATION_FIELDS = [
  {
    key: 'tavern_url',
    label: '酒馆地址',
    placeholder: 'https://tavern.example.com/（留空不显示酒馆入口和页面）',
    maxlength: 500,
  },
  {
    key: 'image_proxy',
    label: '番剧封面代理',
    placeholder: 'https://img-proxy.example.com（留空直连原图）',
    maxlength: 500,
    hint: '可选。填写后 Bangumi 系封面图会拼接为「代理地址/原图地址」，用于改善图片加载；留空则图片直连原地址。',
  },
  {
    key: 'bangumi_api',
    label: 'Bangumi 接口地址',
    placeholder: 'https://api.bgm.tv（留空直连官方接口）',
    maxlength: 500,
    hint: '可选。番剧时刻表的 /calendar 接口基址；留空直连官方 https://api.bgm.tv，也可填自建代理（需把 /calendar 转发到官方）。',
  },
  {
    key: 'asset_cdn_base',
    label: '资源 CDN 基址',
    placeholder: 'https://cdn.example.com/gh/owner/repo@main/',
    maxlength: 500,
    hint: '可选。填写仓库根地址，自动追加 public/ 路径，加载字体、插画和模型等资源。留空使用构建时的默认地址，保存后刷新生效。',
  },
  {
    key: 'rom_cdn_base',
    label: 'MoeROM 游戏仓库 CDN 基址',
    placeholder: 'https://cdn.jsdmirror.cn/gh/KonoLLo/MoeROM@main/',
    maxlength: 500,
    hint: '可选。填写 MoeROM 仓库根地址，直接加速小游戏、游戏目录、封面、ROM 和 BIOS 分片，无需追加 public/。留空使用默认线路，保存后刷新生效。',
  },
]

export const MAINT_FIELDS = [
  { key: 'maintenance_title', label: '维护页标题', placeholder: '站点维护中', maxlength: 60 },
  { key: 'maintenance_message', label: '维护提示文案', placeholder: '站点正在维护升级，请稍后再来。', maxlength: 300 },
]

export const ALL = [
  ...BASIC_FIELDS,
  ...PROFILE_FIELDS,
  ...SOCIALS,
  ...STATUSES.map((s) => ({ key: s.key })),
  ...HITOKOTO,
  ...DECOS,
  ...SEO_FIELDS,
  ...FOOTER_FIELDS,
  ...APPEARANCE_FIELDS,
  ...BLOG_FIELDS,
  ...RSS_FIELDS,
  ...INTEGRATION_FIELDS,
  ...HERO_FIELDS,
  { key: 'hero_carousel_seconds' },
  ...VERIFY_FIELDS,
  ...ANALYTICS_FIELDS,
  ...CUSTOM_FIELDS,
  ...MAINT_FIELDS,
]

export const METING_FIELDS=['music_api','music_server','music_type','music_id','music_autoplay','music_play_mode','music_volume'] as const

export const TAB_KEYS: Record<TabId, readonly string[]> = {
  basic: [...BASIC_FIELDS, ...PROFILE_FIELDS, ...SOCIALS].map(f => f.key),
  layout: [
    'nav_menu', 'cover_urls', 'cover_album', 'hero_carousel_seconds', 'status_enable', 'status_current',
    ...[...HERO_FIELDS, ...STATUSES, ...FOOTER_FIELDS].map(f => f.key),
  ],
  appearance: ['default_dark', ...[...APPEARANCE_FIELDS, ...DECOS].map(f => f.key)],
  seo: ['analytics_enabled', ...[...SEO_FIELDS, ...VERIFY_FIELDS, ...ANALYTICS_FIELDS].map(f => f.key)],
  code: ['custom_code_enabled', ...CUSTOM_FIELDS.map(f => f.key)],
  posts: ['posts_per_page', 'rss_enabled', 'rss_limit'],
  comments: ['comments_enabled', 'comment_max_length', 'comment_author_max_length'],
  video: ['ad_filter_code'],
  music: METING_FIELDS,
  quote: HITOKOTO.map(f => f.key),
  live2d: ['live2d_enabled', 'live2d_model', 'live2d_position'],
  bangumi: ['bangumi_api', 'image_proxy'],
  tavern: ['tavern_url'],
  cdn: ['asset_cdn_base', 'rom_cdn_base'],
  maintenance: ['maintenance_enabled', ...MAINT_FIELDS.map(f => f.key)],
  // 三个维护工具各自独立提交，不写入站点配置。
  backup: [], usage: [], health: [],
}

export const NAV_GROUP_OPTIONS = [
  { value: 'main', label: '主菜单' },
  { value: 'more', label: '更多菜单' },
] as const
