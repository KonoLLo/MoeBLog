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
- **漫画**：兼容 Venera `.js` 书源（Web Worker 执行），支持书源登录、图片直连或代理。
- **小说**：兼容「阅读」App JSON 书源（CSS 选择器、JSON 路径、正则替换），阅读器可调字号、行距与背景。
- **音乐**：站内 `<audio>` 播放器 + LRC 歌词，支持导入 MusicFree 音乐源插件（推荐、榜单、搜索、有声书与播放解析）及旧版 Meting 歌单配置。
- **网盘 / 图床**：对接 OpenList 支持多目录 302 直链；图床后端可选 WebDAV、Telegram 或 R2，按相册分组展示。
- **AI**：写作助手、内容生成、文章检索与评论审核，支持每日额度，默认 Gemini。
- **服务器监控**：Bash 探针（`public/monitor/agent.sh`）采集 CPU、内存、磁盘、网络与负载，后台展示趋势。探针默认每 60 秒上报，可加 `--interval 120` 将上报频率减少一半；允许 60–120 秒，监控页按探针上报的实际间隔判断在线状态（旧探针维持 180 秒）。已安装的探针不会自动改变间隔，需以原 URL / token 重新运行安装命令。
- **小游戏 / 模拟器**：`public/play/games.json` 驱动的小游戏列表；EmulatorJS 掌机模拟器（ROM 本地加载）。
- **外观 / 后台**：主题色相、亮暗、头图、樱花特效与 Live2D 看板娘；文章、书源、站点、图床、AI、监控均可在后台管理。

### 本仓库不内置视频、音乐、小说、漫画源文件，请按需自行导入。音乐源需在后台「音乐源」导入 MusicFree 插件，小说/漫画源需导入对应 JSON / Venera `.js` 书源。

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
| `npm run db:local` | 本地数据库迁移 |
| `npm run db:remote` | 线上数据库迁移 |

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
- 视频、音乐、漫画、小说为第三方采集内容，本站不存储，请自行确保合规；音乐插件、书源凭据存服务端，仅向对应音源/书源域名由代理注入且不明文下发，只导入可信插件与书源。
- R2 可能产生超额费用，按需启用；中国大陆访问 Cloudflare 无就近节点，可前置 CDN 加速。

## 致谢

[legado](https://github.com/LegadoTeam/legado)（小说书源）、[Venera](https://github.com/venera-app/venera)（漫画书源）、[OpenList](https://github.com/OpenListTeam/OpenList)（网盘挂载）。

## 许可协议

本仓库采用 [PolyForm Noncommercial License 1.0.0](./LICENSE)，仅限非商业用途；完整条款见 [LICENSE](./LICENSE)，官方说明见 <https://polyformproject.org/licenses/noncommercial/1.0.0>。


### 阅读与漫画代理的来源范围

代理只为已启用书/漫画源签发凭据。默认根据源 URL、规则里的完整 HTTP(S) 地址及独立域名字符串识别 origin（协议、主机、端口）。动态拼接的图床/API、跨域跳转等需要显式配置；不会回退为任意站点的开放代理。来源未识别时，可在 Worker 环境变量 `SOURCE_PROXY_ORIGINS` 中按后台源 ID 补充 JSON，例如 `{"book:12":["https://images.example.org"],"comic:3":["https://api.example.org:8443"]}`。只加入实际所需 origin；凭据仅通过 HTTPS 发送。配置变更后刷新页面重获签名。仅无凭据 GET 可安全跟随显式列出的 HTTPS 新 origin，并清除 Referer 等头；含凭据或 POST 的源应直接请求最终允许地址。

网盘后台可设置公开目录；旧配置继续使用 `/` 以保留访问方式，建议设置独立公开目录，并在 OpenList 为站点使用专用只读账号。


### 细粒度源策略（升级前迁移）

默认只允许匿名 GET 与普通请求头。使用真实账号、Token、Cookie、额外认证头、POST 搜索或登录的来源，必须先按其可信源规则设置 Worker 变量 `SOURCE_PROXY_POLICIES`，否则明确拒绝。原有凭据保留，不会删除。示例是占位，不能直接复制到现网：

```json
{
  "book:12": [
    {"origin":"https://fiction.example.org","pathPrefix":"/api/books","methods":["GET"],"credentials":true,"headers":["authorization"],"queryFields":["id","page"]},
    {"origin":"https://fiction.example.org","path":"/api/search","methods":["POST"],"credentials":true,"headers":["authorization","content-type"],"bodyFields":["keyword","page"]}
  ]
}
```

`path` 精确匹配，`pathPrefix` 按完整路径段匹配，两者择一。含凭据仅 HTTPS。每个保存的自定义头、认证头、Cookie 头、查询字段及 JSON 顶层/表单字段必须声明；占位符只能在声明的字段值中，不能用于路径或嵌套对象。无凭据 POST 也需配置方法和路径。策略格式错误或无匹配路径时失败即关闭。配置前逐源核验搜索、目录、正文、图片、登录，避免扩大至修改账户/管理等 API；公共来源务必使用上游只读账号。对同一 API 内根据 action 值执行不同操作的接口，仍需上游只读权限或更精确的值限制。本期 Venera 的 CSP 和宿主能力收窄是防御层，不代表完整不透明源沙箱。


带登录配置的源若还访问公开封面/CDN，可以为该 origin 和路径单独声明 `credentials:false` 的规则。只有显式批准的匿名规则才允许这条路径；不会转发保存的 Token、Cookie、密码、额外配置头，也不会触发 Token 续期。匿名规则不允许注入认证头。不要为了让封面显示而将存储凭据发送给第三方图床。


### 专用公开图片 CDN（可选、逐源配置）

仅在确认某个 HTTPS origin 专用于公开图片、不会执行账号或管理操作时，为对应已启用源额外加入 `imageOnly:true` 规则。例如：

```json
{"origin":"https://cdn.example.org","pathPrefix":"/images","methods":["GET"],"credentials":false,"imageOnly":true,"imageReferer":"https://reader.example.org/public/","queryFields":["type"]}
```

这只是单条占位规则，需加入实际源 ID 对应的 `SOURCE_PROXY_POLICIES` 数组，保留页面/API 的其他合法规则。必须配置精确 origin，优先用最窄的路径前缀；动态图片路径确无稳定前缀时，只有已核实专用图片域名才考虑 `pathPrefix:"/"`。不能为同一源、同一 origin 同时配置普通代理和图片规则，不能转发 Cookie、Token、额外头、POST 或跨 origin 跳转。`imageReferer` 可选，设置时必须是固定公网 HTTPS URL（无查询或片段），客户端只能提交这一 Referer；不设置则不允许 Referer。查询仅允许显式命名的公开图片变体字段，字段名不能涉及认证，值限 1–32 位字母、数字、下划线和连字符；未知字段或重复字段失败关闭。

代理仅返回不超过 8 MiB、魔数与类型相符的 JPEG/PNG/GIF/WebP/AVIF/BMP，兼容未声明类型或 application/octet-stream 的正确图片。拒绝非栅格图片、SVG、HTML、JSON、错误页和伪图片；不读写共享边缘缓存。只检查图片魔数与 MIME，不替代完整图像解码，也不保证任意第三方 GET 无副作用。配置前逐源验证正常封面与正文，不猜测域名、不扩大到共享 API，不为通过验证而绕过上游限制。

### 安全迁移隔离验收

`npm ci` 后运行 `node --test tests/security-acceptance.integration.mjs`，测试以已锁定的 Miniflare/Workerd 启动打包 Worker，使用临时 D1/KV/R2 和14个合成源，全量拦截源站请求，不使用实际账户、生产数据库或收费资源。它验证代理政策、已配置认证源的匿名封面、登录、网盘、历史图床和已启用源认证。可选真实浏览器检查：安装本地 Chromium 后运行 `node --test tests/security-venera-browser.integration.mjs`（非默认测试，按本机是否拥有可运行的 Chromium 自动跳过；或设置 MOEBLOG_CHROMIUM 指定执行文件）。合成 fixture 通过不等于生产各源已迁移，必须逐个验证真实规则。
