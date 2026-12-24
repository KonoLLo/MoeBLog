# MoeBLog

个人聚合型博客与内容站，全部跑在单个 Cloudflare Worker 上

![Vue 3](https://img.shields.io/badge/Vue-3-4FC08D?logo=vuedotjs) ![Tailwind CSS 4](https://img.shields.io/badge/TailwindCSS-4-38bdf8?logo=tailwindcss) ![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript) ![Hono](https://img.shields.io/badge/Hono-4-E36002?logo=hono) ![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare) ![License](https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-9b59b6)

| 亮色模式 | 暗色模式 |
| :---: | :---: |
| ![首页亮色模式](./docs/screenshots/home-light.webp) | ![首页暗色模式](./docs/screenshots/home-dark.webp) |

## 目录

- [功能一览](#功能一览)
- [运行与部署](#运行与部署)
- [环境变量和密钥](#环境变量和密钥)
- [酒馆（可选）](#酒馆可选)
- [注意事项](#注意事项)
- [致谢](#致谢)
- [许可协议](#许可协议)

## 功能一览

- **博客**：Markdown 写作、分类标签、中文全文搜索、评论（AI 预审）、AI 摘要与写作助手、RSS（`/rss.xml`）。
- **视频**：聚合苹果 CMS 采集站并发搜索，ArtPlayer + HLS.js 播放，支持直连/签名代理、跨设备续播与 TVBox 订阅导入。
- **漫画**：兼容 Venera `.js` 书源（Web Worker 执行），支持图片直连或代理。
- **小说**：兼容「阅读」App JSON 书源（CSS 选择器、JSON 路径、正则替换），阅读器可调字号、行距与背景。
- **音乐**：首页 Meting `<audio>` 播放器 + LRC 歌词，支持歌单、单曲、专辑和歌手，按需开启。
- **网盘 / 图床**：对接 OpenList 支持多目录 302 直链；图床后端可选 WebDAV、Telegram 或 R2，按相册分组展示。
- **AI**：写作助手、内容生成、文章检索与评论审核，支持每日额度，默认 Gemini。
- **源分级**：管理员在视频源、漫画源和小说源列表可手动切换普通源 / 特殊源。特殊源不参与前台搜索，没有访客启用开关，但仍可浏览、阅读和播放；视频始终聚合所有普通源，漫画和小说选中特殊源浏览时也只搜索普通源。既有源及新导入源默认普通，Worker 启动时自动补齐分级列，无需手动 ALTER；手动执行 migration 0014 后启动 Worker 即可，已自动升级的数据库重复执行也安全。
- **服务器监控**：Bash 探针（`public/monitor/agent.sh`）采集 CPU、内存、磁盘、网络与负载，后台展示趋势。探针默认每 60 秒上报，可加 `--interval 120` 将上报频率减少一半；允许 60–120 秒，监控页按探针上报的实际间隔判断在线状态（旧探针维持 180 秒）。已安装的探针不会自动改变间隔，需以原 URL / token 重新运行安装命令。
- **DNSHE 域名续期**：配置 Worker 密钥和指定域名后，每月自动检查正常免费续期窗口，显示执行结果，默认关闭。[配置说明](docs/dnshe-renewal.md)。
- **小游戏 / 模拟器**：`public/play/games.json` 驱动的小游戏列表；EmulatorJS 掌机模拟器（ROM 本地加载）。
- **外观 / 后台**：主题色相、亮暗、头图、樱花特效与 Live2D 看板娘；文章、书源、站点、图床、AI、监控均可在后台管理。

### 本仓库不内置内容源文件，请按需自行导入视频源、小说 JSON 书源及漫画 Venera `.js` 书源。首页音乐在后台「站点设置 → 首页设置 → 首页 Meting 播放器」填写有权使用的公开 HTTPS API，留空关闭。

## 运行与部署

### 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/KonoLLo/MoeBLog)

点击按钮后授权 Cloudflare 账号，Workers Builds 会按 `wrangler.toml` 自动执行 `npm run build`，再绑定 D1 `DB` 与 KV `CACHE`（R2 `IMG_BUCKET` 可选）即可完成部署。
 
一键部署默认使用本仓库源码，如需自定义请 FORK 本仓库后自行更改仓库地址或手动部署。

### 手动部署

先创建资源并将 ID 填回 `wrangler.toml`，按需设置密钥后执行 `npm run deploy`：

```bash
npx wrangler d1 create moeblog
npx wrangler kv namespace create CACHE
npx wrangler r2 bucket create moeblog-img   # R2 可选
npx wrangler secret put ADMIN_PASSWORD      # 另 SESSION_SECRET / STREAM_SECRET 可选
npm run deploy
```

### 本地开发

需要 Node.js 20+。安装依赖后开两个终端，表结构首次请求自动创建/补齐，无需手动迁移。

```bash
npm install

npm run dev       # Worker，http://127.0.0.1:8787
npm run dev:web   # Vite，http://127.0.0.1:5173
```

常用脚本：

| 命令 | 说明 |
| --- | --- |
| `npm run build` | 构建到 `dist/` |
| `npm run deploy` | 构建并部署 |
| `npm run typecheck` | 类型检查 |
| `npm test` | 缓存、导航、翻页、播放器与离线阅读等核心逻辑回归测试 |
| `npm run test:cache` | 会话缓存回归测试 |
| `npm run test:book` | 小说导入、分类、搜索、详情、目录及正文的离线合成样例回归测试 |
| `npm run test:integration` | 隔离的 Worker 请求/SQLite 流程测试（Node 22.13+，不访问网络或生产数据） |
| `npm run db:local` | 本地数据库迁移 |
| `npm run db:remote` | 线上数据库迁移 |

[阅读 Sigma 通用规则兼容对照](docs/reader-rule-compatibility.md)。

书源订阅验收（仅本地结构检查，不执行书源脚本）：`node scripts/book-source-profile.cjs <本地 JSON 文件> [结果.csv]`。也可以用 `MOE_BOOK_IMPORT_FIXTURE=<本地 JSON 文件> npm run test:integration` 验证导入至临时 SQLite 数据库。两种测试均不访问第三方源站，配置存在或导入成功不代表真实链路可读。测试样例为合成文本，不将订阅文件、敏感值或实际正文纳入仓库。

历史 SQL 文件名用于 D1 的已应用迁移记录，已退役的外部内容源登录迁移不再创建相应字段或表。新站点的完整表结构和旧库缺失的必要字段均由 Worker 首次请求自动补齐。已经由 Worker 初始化的数据库无需为此重跑历史迁移，也不应清空迁移记录；已存在的旧账号数据不会由代码自动删除。

## 环境变量和密钥

所有站点配置（含资源 CDN、图片代理、Bangumi 接口、Live2D、酒馆地址等）都在后台「站点设置」中修改，默认留空即可运行，不需要任何前端构建时环境变量。以下环境变量仅作可选的兜底/引导；本地可写入根目录 `.dev.vars`（已忽略），线上配置在 Cloudflare 环境变量/Secret，签名密钥未设置时自动生成。

| 名称 | 说明 |
| --- | --- |
| `ADMIN_PASSWORD` | 后台初始密码，须设置 Worker secret；后台修改后以加盐哈希存 D1 |
| `SESSION_SECRET` / `STREAM_SECRET` | 会话与播放/转发代理的签名密钥；未设或为 `change-me` 时自动生成并存入 D1 |
| `OPENLIST_URL` / `OPENLIST_TOKEN` | OpenList 网盘对接兜底（后台「网盘对接」填写优先） |
| `GEMINI_API_KEY` / `GEMINI_BASE` | AI 密钥与接口基址兜底（后台「AI 接入」填写优先） |
| `IMG_BACKEND` / `IMG_PUBLIC_BASE` | 图床后端（`webdav` / `telegram` / `r2`）与对外访问前缀兜底（后台「图床」填写优先） |
| `IMG_WEBDAV_URL` / `IMG_WEBDAV_USER` / `IMG_WEBDAV_PASS` | WebDAV 图床兜底 |
| `IMG_TG_TOKEN` / `IMG_TG_CHAT` | Telegram 图床兜底 |
| `IMG_BUCKET` | R2 绑定（图床选 `r2` 时） |

Live2D 运行时在 `public/live2d/`，内置 Whale（小鲸鱼）模型。因 Worker 大小限制，`public/deco/Whale` 构建时不进 `dist/`：在后台「站点设置 → 集成与代理」填入资源 CDN 基址（如 `https://cdn.jsdmirror.cn/gh/<owner>/<repo>@main/`）后，`public/` 下的静态资源会按仓库路径走 CDN；留空则走站内路径，此时内置模型需自行托管到可访问地址并在「外观设置」里填写模型地址。

图片代理留空直连原图，Bangumi 接口留空直连官方 `https://api.bgm.tv`。

## 酒馆（可选）

在后台「站点设置 → 集成与代理」填入酒馆地址后启用入口，留空不显示。SillyTavern 需独立部署并配置 HTTPS 反代，允许本站 iframe 嵌入（去掉 `X-Frame-Options`，CSP 放行本站即可）。

## 注意事项

- `ADMIN_PASSWORD` 必须设置为强随机密码，新部署未设置时禁止登录；`SESSION_SECRET`、`STREAM_SECRET` 建议设置随机值（未设置会自动生成）。
- 视频、音乐、漫画、小说为第三方采集内容，本站不存储，请自行确保合规；仅导入可信书源，并使用有权访问的公开内容接口。
- R2 可能产生超额费用，按需启用；中国大陆访问 Cloudflare 无就近节点，可前置 CDN 加速。

## 致谢

[legado](https://github.com/LegadoTeam/legado)（小说书源）、[Venera](https://github.com/venera-app/venera)（漫画书源）、[OpenList](https://github.com/OpenListTeam/OpenList)（网盘挂载）。

## 许可协议

本仓库采用 [PolyForm Noncommercial License 1.0.0](./LICENSE)，仅限非商业用途；完整条款见 [LICENSE](./LICENSE)，官方说明见 <https://polyformproject.org/licenses/noncommercial/1.0.0>。

### 阅读与播放进度

后台管理员登录后，小说、漫画和视频分别自动同步最近记录及章节内位置（小说阅读比例、漫画图片位置、视频播放秒数）。访客仍只使用浏览器本地记录；既有访客历史不会自动上传到管理员账户。管理员记录仅由有效后台会话读取和写入，不会写入访客本地存储。收藏、离线正文和阅读外观设置仍保存在本机。
