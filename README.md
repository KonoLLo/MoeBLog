<div align="center">
  <img src="./public/favicon.svg" alt="MoeBLog" width="120">
  <h1>MoeBLog</h1>
  <p>个人聚合型博客与内容站，全部跑在单个 Cloudflare Worker 上</p>
  <p><img src="https://img.shields.io/badge/Vue-3-4FC08D?logo=vuedotjs" alt="Vue 3"> <img src="https://img.shields.io/badge/TailwindCSS-4-38bdf8?logo=tailwindcss" alt="Tailwind CSS 4"> <img src="https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript" alt="TypeScript"></p>
  <p><img src="https://img.shields.io/badge/Hono-4-E36002?logo=hono" alt="Hono"> <img src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare" alt="Cloudflare Workers"> <img src="https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-9b59b6" alt="PolyForm Noncommercial 1.0.0"></p>
  <p>
    <img src="./docs/screenshots/home-light.webp" alt="首页亮色模式" width="48%">
    <img src="./docs/screenshots/home-dark.webp" alt="首页暗色模式" width="48%">
  </p>

## 目录

[能做什么](#能做什么) · [技术栈](#技术栈) · [本地跑起来](#本地跑起来) · [环境变量和密钥](#环境变量和密钥) · [部署](#部署) · [酒馆（可选）](#酒馆可选) · [注意](#注意) · [致谢](#致谢) · [许可协议](#许可协议)

## 能做什么

- **博客**：Markdown 写作、分类标签、中文全文搜索、评论（AI 预审）、AI 摘要与写作助手、RSS（`/rss.xml`）。
- **视频**：聚合苹果 CMS 采集站并发搜索，ArtPlayer + HLS.js 播放，支持直连/签名代理、跨设备续播与 TVBox 订阅导入。
- **漫画**：兼容 Venera `.js` 书源（Web Worker 执行），支持书源登录、图片直连或代理。
- **小说**：兼容「阅读」App JSON 书源（CSS 选择器、JSON 路径、正则替换），阅读器可调字号、行距与背景。
- **音乐**：站内 `<audio>` 播放器 + LRC 歌词，支持网易云/QQ/酷狗/虾米歌单、自定义 Meting 接口与固定音源列表。
- **网盘 / 图床**：对接 OpenList 支持多目录 302 直链；图床后端可选 WebDAV、Telegram 或 R2，按相册分组展示。
- **AI**：写作助手、内容生成、文章检索与评论审核，支持每日额度，默认 Gemini。
- **服务器监控**：Bash 探针（`public/monitor/agent.sh`）采集 CPU、内存、磁盘、网络与负载，后台展示趋势。
- **小游戏 / 模拟器**：`public/play/games.json` 驱动的小游戏列表；EmulatorJS 掌机模拟器（ROM 本地加载）。
- **外观 / 后台**：主题色相、亮暗、头图、樱花特效与 Live2D 看板娘；文章、书源、站点、图床、AI、监控均可在后台管理。

## 技术栈

Cloudflare Workers + Hono + D1 + KV（图床可选 R2）；前端 Vue 3 + Vite 6 + Tailwind CSS 4 + TypeScript 5，静态资源由 Workers Assets 托管；视频 ArtPlayer + HLS.js，Markdown 编辑器 md-editor-v3。

## 本地跑起来

需要 Node.js 20+，`npm install` 后开两个终端；表结构首次请求自动创建/补齐，无需手动迁移。

```bash
npm run dev       # Worker，http://127.0.0.1:8787
npm run dev:web   # Vite，http://127.0.0.1:5173
```

其他命令：`npm run build`（构建到 `dist/`）、`npm run deploy`（构建并部署）、`npm run typecheck`（类型检查）、`npm run db:local` / `npm run db:remote`（本地/线上迁移）。

## 环境变量和密钥

所有站点配置（含资源 CDN、图片代理、Bangumi 接口、Live2D、酒馆地址等）都在后台「站点设置」中修改，默认留空即可运行，不需要任何前端构建时环境变量。以下环境变量仅作可选的兜底/引导；本地可写入根目录 `.dev.vars`（已忽略），线上配置在 Cloudflare 环境变量/Secret，签名密钥未设置时自动生成。

| 名称 | 说明 |
| --- | --- |
| `ADMIN_PASSWORD` | 后台初始密码，默认 `admin`；后台修改后以加盐哈希存 D1 |
| `SESSION_SECRET` / `STREAM_SECRET` | 会话与播放/转发代理的签名密钥；未设或为 `change-me` 时自动生成并存入 D1 |
| `OPENLIST_URL` / `OPENLIST_TOKEN` | OpenList 网盘对接兜底（后台「网盘对接」填写优先） |
| `GEMINI_API_KEY` / `GEMINI_BASE` | AI 密钥与接口基址兜底（后台「AI 接入」填写优先） |
| `IMG_BACKEND` / `IMG_PUBLIC_BASE` | 图床后端（`webdav` / `telegram` / `r2`）与对外访问前缀兜底（后台「图床」填写优先） |
| `IMG_WEBDAV_URL` / `IMG_WEBDAV_USER` / `IMG_WEBDAV_PASS` | WebDAV 图床兜底 |
| `IMG_TG_TOKEN` / `IMG_TG_CHAT` | Telegram 图床兜底 |
| `IMG_BUCKET` | R2 绑定（图床选 `r2` 时） |

Live2D 运行时在 `public/live2d/`，内置 Whale 与 DeepSeek 双模型（默认 Whale 优先，可切换）。`public/deco/DeepSeek`、`public/deco/Whale` 构建时不进 `dist/`：在后台「站点设置 → 集成与代理」填入资源 CDN 基址（如 `https://cdn.example.com/gh/<owner>/<repo>@main/`）后，`public/` 下的静态资源会按仓库路径走 CDN；留空则走站内路径，此时内置模型需自行托管到可访问地址并在「外观设置」里填写模型地址。图片代理留空直连原图，Bangumi 接口留空直连官方 `https://api.bgm.tv`。

## 部署

Workers Builds 连接仓库后按 `wrangler.toml` 自动执行 `npm run build`，绑定 D1 `DB` 与 KV `CACHE`（R2 `IMG_BUCKET` 可选）即可。手动部署：创建资源并将 ID 填回 `wrangler.toml`，按需设置密钥后执行 `npm run deploy`。

```bash
npx wrangler d1 create moeblog
npx wrangler kv namespace create CACHE
npx wrangler r2 bucket create moeblog-img   # R2 可选
npx wrangler secret put ADMIN_PASSWORD      # 另 SESSION_SECRET / STREAM_SECRET 可选
npm run deploy
```

## 酒馆（可选）

在后台「站点设置 → 集成与代理」填入酒馆地址后启用入口，留空不显示。SillyTavern 需独立部署并配置 HTTPS 反代，允许本站 iframe 嵌入（去掉 `X-Frame-Options`，CSP 放行本站即可）。

## 注意

- 默认后台密码为 `admin`，登录后立即修改；`SESSION_SECRET`、`STREAM_SECRET` 建议设置随机值（未设置会自动生成）。
- 视频、漫画、小说为第三方采集内容，本站不存储，请自行确保合规；书源凭据存服务端、由代理注入且不明文下发，只导入可信书源。
- R2 可能产生超额费用，按需启用；中国大陆访问 Cloudflare 无就近节点，可前置 CDN 加速。

## 致谢

[MoonTVPlus](https://github.com/mtvpls/MoonTVPlus)（视频页布局）、[halo-theme-ethereal](https://github.com/AloneNanNan/halo-theme-ethereal)（头图与侧栏）、[komari](https://github.com/komari-monitor/komari)（监控面板）、[Venera](https://github.com/venera-app/venera)（漫画书源）、[OpenList](https://github.com/OpenListTeam/OpenList)（网盘挂载）、[ArtPlayer](https://github.com/zhw2590582/ArtPlayer) / [hls.js](https://github.com/video-dev/hls.js)（视频播放）、[EmulatorJS](https://github.com/EmulatorJS/EmulatorJS)（掌机模拟器）。

## 许可协议

本仓库采用 [PolyForm Noncommercial License 1.0.0](./LICENSE)，仅限非商业用途；完整条款见 [LICENSE](./LICENSE)，官方说明见 <https://polyformproject.org/licenses/noncommercial/1.0.0>。
