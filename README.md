# MoeBLog

个人聚合型博客与内容站，部署在 Cloudflare Workers 上，集成博客、视频、漫画、小说、音乐、网盘、图床、AI 与监控等功能。

## 功能概览

- **博客**：Markdown 写作（md-editor-v3）、分类标签、中文全文搜索、评论（支持 AI 预审）、AI 摘要与写作助手、RSS（`/rss.xml`）、sitemap 与 robots。
- **视频**：聚合苹果 CMS 协议采集站并发搜索，ArtPlayer + HLS.js 播放，支持直连与签名代理、跨设备续播及 TVBox 订阅批量导入。
- **漫画**：兼容 Venera `.js` 书源，脚本在浏览器 Web Worker 中运行，支持文件/脚本/订阅导入、图片直连或代理及书源登录。
- **小说**：兼容「阅读」App JSON 书源（CSS 选择器、JSON 路径、正则替换及部分 `<js>` 规则），阅读器可调字号、行距与背景。
- **音乐**：站内播放器（`<audio>` + LRC 歌词），支持网易云/QQ/酷狗/虾米歌单、自定义 Meting 接口与固定音源列表，音频由访客浏览器直连。
- **网盘**：对接 OpenList，多目录挂载，302 跳转直链，文件不经过本站。
- **图床 / 相册**：后端可选 WebDAV、Telegram 或 R2（需绑定 `IMG_BUCKET`），上传文件按相册分组展示。
- **AI**：写作助手、内容生成、自然语言检索文章与评论审核，支持每日额度；默认 Gemini，可通过 `GEMINI_BASE` 切换兼容接口。
- **服务器监控**：Bash 探针（`public/monitor/agent.sh`）采集 CPU、内存、磁盘、网络与负载，后台展示趋势图。
- **小游戏 / 模拟器**：`public/play/games.json` 驱动的小游戏列表；EmulatorJS 掌机模拟器（GBA/GB/GBC/NES/SNES），ROM 仅在浏览器本地加载。
- **酒馆**：通过 iframe 嵌入独立部署的 SillyTavern，支持沉浸模式与全屏，不代理模型请求也不保存凭据。
- **外观与后台**：可调主题色相、亮暗、头图/壁纸、樱花特效及 Live2D 看板娘；文章、评论、书源、站点、图床、AI、监控等均可在后台配置。

## 技术栈

- 后端：Cloudflare Workers + Hono，D1 数据库，KV 缓存
- 前端：Vue 3 + Vite 6 + Tailwind CSS 4 + TypeScript 5
- 静态资源：Workers Assets 托管 `dist/`，原样拷贝的静态文件在 `public/`

## 本地开发

需要 Node.js 20+。

```bash
npm install
npm run dev       # Worker，http://127.0.0.1:8787
npm run dev:web   # Vite，http://127.0.0.1:5173
```

首次请求时自动建表并补齐缺失列和索引，无需手动执行迁移。修改前端使用 `dev:web`（自动代理 `/api`、`/proxy` 到 Worker）；预览构建产物时先 `npm run build` 再重启 `npm run dev`。

| 命令 | 说明 |
| --- | --- |
| `npm run build` | 构建前端到 `dist/` |
| `npm run deploy` | 构建并部署到 Cloudflare |
| `npm run typecheck` | Worker 侧类型检查 |
| `npm run db:local` | 对本地 D1 应用迁移 |
| `npm run db:remote` | 对线上 D1 应用迁移 |

## 环境变量与配置

服务端变量写在项目根目录 `.dev.vars`（已加入忽略列表）或 Cloudflare 环境变量/Secret 中；图床、网盘、AI 需配置对应凭证，签名密钥未设置时自动生成：

| 名称 | 说明 |
| --- | --- |
| `ADMIN_PASSWORD` | 后台初始密码，默认 `admin`；后台修改后以加盐哈希存入 D1 并优先 |
| `SESSION_SECRET` | 会话签名密钥；未设置或仍为 `change-me` 时自动生成并存入 D1 |
| `STREAM_SECRET` | 播放与转发代理签名密钥；规则同上 |
| `GEMINI_API_KEY` / `GEMINI_BASE` | AI 密钥与接口基址（后台 AI 设置优先） |
| `OPENLIST_URL` / `OPENLIST_TOKEN` | OpenList 网盘对接 |
| `IMG_BACKEND` | 图床后端：`webdav` / `telegram` / `r2` |
| `IMG_WEBDAV_URL` / `IMG_WEBDAV_USER` / `IMG_WEBDAV_PASS` | WebDAV 图床 |
| `IMG_TG_TOKEN` / `IMG_TG_CHAT` | Telegram 图床 |
| `IMG_PUBLIC_BASE` | 图床对外访问前缀 |
| `IMG_BUCKET` | R2 绑定，图床选 `r2` 时需要 |

前端构建变量放在 `web/.env.local` 或部署平台环境变量中：

| 名称 | 说明 |
| --- | --- |
| `VITE_ASSET_CDN_BASE` | `public/` 静态资源 CDN 基址，需以 `/` 结尾；未配置时默认使用 jsdmirror CDN 并固定到当前 commit，设为空则回退站内路径 |
| `VITE_ASSET_CDN_REF` | 覆盖自动解析的 commit/tag ref |

`VITE_` 变量会进入浏览器构建产物，只能填写公开地址；示例见 `web/.env.example`。构建时未配置 `VITE_ASSET_CDN_BASE` 会用默认 jsdmirror CDN 并自动固定到当前 commit/tag（`VITE_ASSET_CDN_REF` 未填时依次取 `WORKERS_CI_COMMIT_SHA`、`CF_PAGES_COMMIT_SHA` 或本地 `git HEAD`）；仅 `public/` 中实际存在的文件会被改写为 CDN 地址，`dist/` 产物、Worker 等保持站内路径，开发环境固定使用本地 `public/`。

## 部署

推荐使用 Cloudflare Workers Builds 连接 Git 仓库自动部署：构建命令 `npm run build`（见 `wrangler.toml` 的 `[build]`），输出目录 `./dist`，需绑定 D1 `DB` 与 KV `CACHE`，R2 `IMG_BUCKET` 可选。首次请求会自动建表并补齐结构；也可通过 `npm run db:remote` 手动应用 `migrations/`。

手动部署：创建资源并将 ID 填回 `wrangler.toml`（R2 可选），按需设置密钥后部署：

```bash
npx wrangler d1 create moeblog
npx wrangler kv namespace create CACHE
npx wrangler r2 bucket create moeblog-img   # 可选

npx wrangler secret put ADMIN_PASSWORD      # 以下三项按需设置
npx wrangler secret put SESSION_SECRET
npx wrangler secret put STREAM_SECRET

npm run deploy
```

### 后台设置

- 后台入口：`/admin/`。首次登录密码为 `admin`（或 `ADMIN_PASSWORD`），登录后请及时在「修改密码」中更换；会话 Cookie 有效期 7 天。
- 主要菜单：内容（文章/写文章/评论）、内容源（视频源/漫画源/小说源/音乐歌单）、站点设置（基本资料/图床/网盘对接/AI 接入，含外观、酒馆等）、运维（服务器监控/修改密码）。
- 书源凭据（账号、密码、Token、Cookie）保存在服务端，由 `/proxy/fetch` 按占位符注入，不以明文下发。漫画脚本在 Web Worker 中执行，小说部分 `<js>` 规则在浏览器主线程执行，请只导入可信来源。
- 图床上传限制单文件 10 MB，支持 JPEG/PNG/WebP/GIF/AVIF；使用 R2 后端需取消 `wrangler.toml` 中 `IMG_BUCKET` 绑定的注释。

### Live2D 看板娘

内置 Whale 与 DeepSeek 模型（`public/deco/Whale`、`public/deco/DeepSeek`），通用运行时位于 `public/live2d/`。在后台「站点设置 → 外观」中可开关看板娘并配置模型：一行一个 `model3.json` 地址，留空默认加载双内置模型（Whale 优先），自定义多模型保持填写顺序；支持切换角色并记住选择。

控制按钮默认隐藏：桌面端悬停或聚焦看板娘时显示，移动端点按模型显示，再次点按、点击页面其他区域或短时间无操作后收起。构建时 `deco/DeepSeek`、`deco/Whale` 会从 `dist/` 排除以控制静态资源体积（`wrangler dev` 本地预览保留），模型默认经固定到当前 commit 的 CDN 加载，主 CDN 失败或超时后依次尝试备用 jsDelivr 镜像。

### 酒馆（SillyTavern）

后台「站点设置 → 酒馆」填写地址后启用入口（保存于 D1 `site_config`，由 `/api/site-config` 下发，保存后无需重新构建，刷新页面即可生效）；留空时前台不显示入口，直接访问 `/tavern/` 仅显示未配置提示。SillyTavern 需单独部署：

1. 配置独立域名与 HTTPS 反向代理，WebSocket 需保留 Upgrade 头。
2. 反代响应头允许本站作为父页面并移除 `X-Frame-Options: DENY` / `SAMEORIGIN`，例如：`Content-Security-Policy: frame-ancestors 'self' https://blog.example.com`。
3. 如果本站前方 CDN/Nginx 额外设置了 CSP，需让 `frame-src` 允许酒馆地址。站点自身不输出 CSP 或 `X-Frame-Options`。

酒馆的访问认证、数据与安全策略由其自行负责。

## 目录结构

`src/` Worker 后端（业务模块位于 `src/modules/`） · `web/` 前端源码 · `public/` 原样拷贝的静态资源（Live2D 运行时与模型、书源 Worker、监控探针、模拟器等） · `migrations/` D1 迁移脚本 · `dist/` 构建产物

## 注意事项

- 部署后请立即修改默认后台密码，并为 `SESSION_SECRET`、`STREAM_SECRET` 设置随机值（未设置时会自动生成并存入 D1）。
- 视频、漫画、小说等为第三方采集内容，本站不存储，使用者需自行确保合规。
- R2 为可选后端，可能产生超额费用，默认不启用绑定；图床默认使用 WebDAV 或 Telegram。
- 中国大陆访问 Cloudflare 无就近节点，可按需在前方增加 CDN。

## 许可协议

本仓库采用 [PolyForm Noncommercial License 1.0.0](./LICENSE)，仅限非商业用途。完整条款见 [LICENSE](./LICENSE)，官方说明见 <https://polyformproject.org/licenses/noncommercial/1.0.0>。

Copyright (c) 2026 MoeBLog contributors。仓库内原创文件均按本许可授权；第三方库、字体、图标和运行时各按自身许可协议。
