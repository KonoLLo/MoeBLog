<div align="center">
  <img src="./public/favicon.svg" alt="MoeBLog" width="120">

  <h1>MoeBLog</h1>

  <p>个人聚合型博客 使用 Cloudflare Worker/D1/KV 部署</p>

  <p>
    <img src="https://img.shields.io/badge/Vue-3-4FC08D?logo=vuedotjs" alt="Vue 3">
    <img src="https://img.shields.io/badge/TailwindCSS-4-38bdf8?logo=tailwindcss" alt="Tailwind CSS 4">
    <img src="https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript" alt="TypeScript">
    <img src="https://img.shields.io/badge/Hono-4-E36002?logo=hono" alt="Hono">
    <img src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare" alt="Cloudflare Workers">
    <img src="https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-9b59b6" alt="PolyForm Noncommercial 1.0.0">
  </p>
</div>

## 能做什么

- **博客**：Markdown 写作，后台编辑器用 md-editor-v3，支持分类、标签、中文全文搜索、评论和 RSS（`/rss.xml`）；评论经 AI 预审后展示，文章可生成 AI 摘要。
- **视频**：聚合苹果 CMS 协议采集站搜索，多站并发，单站失败不影响其他站；播放用 ArtPlayer + HLS.js，地址优先直连，被拦才走签名代理；支持跨设备续播和 TVBox 订阅批量导入，代理可配域名白名单。
- **漫画**：兼容 Venera `.js` 书源，导入后即可使用；脚本在访客浏览器的 Web Worker 里执行，封面和正文图片走同一套图片管线，支持直连和代理两种策略，书源登录的账号密码存在服务端；分类平铺展示，超过 40 个可展开全部。
- **酒馆**：可选功能，通过 iframe 嵌入独立部署的 SillyTavern，保留站点导航，可切换沉浸模式和浏览器全屏；不代理模型请求，不存酒馆凭据，在后台「站点设置 → 酒馆」填好地址后才会显示入口并启用。
- **小说**：兼容「阅读」App 格式的书源 JSON，支持 CSS 选择器、JSON 路径和正则替换；正文只保留白名单标签，目录可按源反转或按章节序号排序，阅读器能调字号、行距和背景。
- **网盘**：对接 OpenList，可以挂多个网盘，列目录后用 302 跳转直链，文件字节不经过本站。
- **相册 / 图床**：相册和图床共用上传入口，图床后端可选 WebDAV、Telegram 或 R2，元数据入库，按文件夹展示；图床后端要自己配。
- **服务器监控**：自带 Bash 探针（`public/monitor/agent.sh`），一条命令装到被监控的机器上，采集 CPU、内存、磁盘、网络和负载，后台生成安装命令并显示趋势图。
- **AI**：写作助手、内容生成、自然语言找文章、评论审核都能用，每日额度自己设，到顶即停；默认接 Gemini，也可以通过 `GEMINI_BASE` 换到其他兼容接口，API Key 要自己填。
- **音乐**：侧栏播放器用 APlayer + meting-js，支持网易云和 QQ 音乐歌单，后台填歌单 ID 即可，皮肤跟随站点主题。
- **小游戏 / 模拟器**：单文件网页游戏列表由 `public/play/games.json` 驱动；EmulatorJS 掌机模拟器在浏览器本地选 ROM，不上传。
- **外观**：樱粉配天蓝的贴纸手账风，整套配色由一个色相变量驱动，亮暗模式、头图模式和樱花特效可在后台或偏好面板里调，窄屏导航收进「更多」。
- **后台**：文章、评论、视频源、漫画源、小说源、音乐歌单、站点资料、图床、网盘、AI Key 与额度、服务器监控和后台密码都在后台改，不用动代码。

## 技术栈

后端是 Cloudflare Workers + Hono + D1，低频配置和分类标签放 KV 缓存，图床可以选 R2；前端是 Vue 3 + Vite 6 + Tailwind CSS 4 + TypeScript 5，静态资源由 Workers Assets 托管。

后端代码在 `src/`，前端在 `web/`，原样拷贝的静态文件在 `public/`，D1 迁移在 `migrations/`。加新模块就是在 `src/modules/` 下建目录，再去 `src/index.ts` 挂一行路由。

## 本地跑起来

需要 Node.js 20 以上。

```bash
npm install
```

开两个终端：

```bash
npm run dev       # Worker，http://127.0.0.1:8787
npm run dev:web   # Vite，http://127.0.0.1:5173
```

数据库表在第一次打开页面时自动创建，新增列也会自动补，不用手动跑迁移。平时改前端用 5173，改代码会自动刷新；想在 8787 看构建后的效果，先跑 `npm run build` 再重启 `npm run dev`。

其他常用命令：

| 命令 | 作用 |
| --- | --- |
| `npm run build` | 构建前端到 `dist/` |
| `npm run deploy` | 构建并部署到 Cloudflare |
| `npm run typecheck` | Worker 侧类型检查 |
| `npm run db:local` | 对本地 D1 应用迁移 |
| `npm run db:remote` | 对线上 D1 应用迁移 |

## 环境变量和密钥

本地写到项目根目录的 `.dev.vars`，这个文件已经在 `.gitignore` 里，不会提交。所有变量都可以不填，代码里有兜底。

| 名称 | 说明 |
| --- | --- |
| `ADMIN_PASSWORD` | 后台密码的初始值，不设就是 `admin` |
| `SESSION_SECRET` | 后台登录的签名密钥，不设会自动生成并存进数据库 |
| `STREAM_SECRET` | 播放地址与转发代理的签名密钥，不设同样会自动生成 |
| `OPENLIST_URL` / `OPENLIST_TOKEN` | 网盘对接 |
| `GEMINI_API_KEY` / `GEMINI_BASE` | AI 功能；`GEMINI_BASE` 可换成其他兼容接口 |
| `IMG_BACKEND` | 图床后端：WebDAV / Telegram / R2 |
| `IMG_WEBDAV_URL` / `IMG_WEBDAV_USER` / `IMG_WEBDAV_PASS` | WebDAV 图床 |
| `IMG_TG_TOKEN` / `IMG_TG_CHAT` | Telegram 图床 |
| `IMG_PUBLIC_BASE` | 图床对外访问的域名前缀 |
| `IMG_BUCKET` | R2 绑定，图床选 R2 时才需要 |

前端构建变量放在 `web/.env.local`（或部署平台的环境变量里），不要写进 `.dev.vars`：

| 名称 | 说明 |
| --- | --- |
| `VITE_ASSET_CDN_BASE` | 仓库 `public/` 静态资源 CDN 基址，需以 `/` 结尾；构建默认使用 jsdmirror CDN 并自动固定到当前 commit（从 `WORKERS_CI_COMMIT_SHA` / 本地 `git HEAD` 解析，绕过 CDN 约 4 小时的 `@main` 缓存），留空则回退站内路径。可用 `VITE_ASSET_CDN_REF` 覆盖自动解析的 commit/tag。开发环境固定走本地 `public/`；仅 `public/` 中实际存在的文件会改写，`dist/` 打包产物 JS/CSS/字体、Worker、iframe 等仍走站内 |

Live2D 看板娘的通用运行时（`live2dcubismcore.min.js`、`pixi.min.js`、`cubism4.min.js`）内置在 `public/live2d/`，构建时随 `public/` 文件自动映射到固定 commit 的 CDN，不再需要任何外部脚本目录或 `VITE_LIVE2D_BASE`（旧后台字段 `live2d_base` 会被自动忽略并清理）。后台「站点设置 → 外观」只保留看板娘开关与模型配置，一行一个 `model3.json` 地址；留空默认加载内置的 Whale（`/deco/Whale/whale.model3.json`）与 DeepSeek（`/deco/DeepSeek/大肥鱼.model3.json`）双模型，Whale 排在首位并作为首屏默认；只填旧默认 DeepSeek 单行或 Whale 单行会自动归一为 Whale 优先的双内置角色（线上旧配置在读取时自动清洗并回写 D1，无需手工修改后台），自定义多模型配置保持填写顺序不变，换角色按钮可循环切换并按模型身份记住选择；旧版「圣嘉然」默认模型地址会自动过滤，仓库在 jsDelivr 系 CDN 上的 `@main/public/...` 模型地址会自动映射到当前构建固定 commit 的 CDN，避免旧缓存。DeepSeek/Whale 的模型目录 `public/deco/DeepSeek/`、`public/deco/Whale/` 保留在仓库中，但 `npm run build` 会在构建收尾把它们从 `dist/` 排除，避免超出 Worker 静态资源体积限制。模型贴图已压缩到 8MB 以下（避开 jsDelivr 20MB 单文件限制）；模型加载先走主 CDN，失败或单次尝试超时时会依次尝试固定同一 commit 的备用 jsDelivr 镜像。模型不跟随鼠标/触摸移动（已关闭指针跟踪与 gaze focus），点击动作、表情、换装、换角色和物理效果保持不变。控制按钮默认隐藏：桌面端鼠标移入看板娘时显示、移出隐藏；手机端触摸模型时显示，再点模型、点击页面其它区域或短时间无操作后自动收起。

酒馆地址在后台「站点设置 → 酒馆」里配置，存进 D1 的 `site_config`，运行时由 `/api/site-config` 下发，保存后不用重新构建。

`VITE_` 变量会进入浏览器构建产物，只能放公开地址，不能写密码、Token 或模型密钥。示例见 `web/.env.example`。

## 部署

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/KonoLLo/MoeBLog)

> 本项目采用 PolyForm Noncommercial License 1.0.0，仅限非商业用途；下面是部署备忘。

手动部署：

1. 创建资源，把 ID 填回 `wrangler.toml`：

   ```bash
   npx wrangler d1 create moeblog
   npx wrangler kv namespace create CACHE
   npx wrangler r2 bucket create moeblog-img   # 可选
   ```

2. 设置密钥：

   ```bash
   npx wrangler secret put ADMIN_PASSWORD
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put STREAM_SECRET
   ```

3. 部署：

   ```bash
   npm run deploy
   ```

表结构在第一次访问时自动创建，不需要手动执行迁移。

### 酒馆（可选）

酒馆页只负责嵌入，SillyTavern 需要单独部署：

1. 给 SillyTavern 配独立域名和 HTTPS 反向代理，WebSocket 功能需要保留 Upgrade 头。
2. 反代响应头允许本站作为父页面，不要保留 `X-Frame-Options: DENY` 或 `SAMEORIGIN`：

   ```http
   Content-Security-Policy: frame-ancestors 'self' https://blog.example.com
   ```

3. 在后台「站点设置 → 酒馆」填入酒馆地址（如 `https://tavern.example.com/`）并保存；留空时前台不显示酒馆入口，直接访问酒馆页只显示未配置提示。地址支持 http(s)，建议使用 HTTPS；保存后无需重新构建即可生效。

站点自身不输出 CSP 或 `X-Frame-Options` 限制 iframe。如果在前方 CDN/Nginx 额外加了 CSP，需要让 `frame-src` 允许后台配置的酒馆地址（例如 `frame-src https://tavern.example.com` 或 `frame-src https:`）。

推荐博客和酒馆使用同一注册域名下的不同子域名，Cookie 行为仍需在目标浏览器实测。酒馆的访问认证、数据备份和安全策略都由酒馆自己负责，MoeBLog 不代理也不保存这些凭据。

## 注意

- 默认后台密码是 `admin`，公开可见，登录后先改掉；`SESSION_SECRET` 和 `STREAM_SECRET` 也不要留在默认值，否则签名保护等于没有。
- 后台密码是加盐哈希存储的，会话 Cookie 有效期为七天。
- 书源账号密码存在服务端，加载书源时会下发给浏览器 Worker；公开站点上，访客可以从接口里看到这些账号。
- 视频、漫画、小说都是采集资源，站本身不存内容，使用者需自行确保行为符合所在地区的法律法规。
- R2 是唯一可能产生超额费用的产品，图床默认走 WebDAV 或 Telegram。
- 大陆访问 Cloudflare 没有就近节点，静态资源想快可以再挂一层国内 CDN。

## 致谢

- [MoonTVPlus](https://github.com/mtvpls/MoonTVPlus)：视频页布局参考
- [halo-theme-ethereal](https://github.com/AloneNanNan/halo-theme-ethereal)：头图波浪与侧栏小组件参考
- [komari](https://github.com/komari-monitor/komari)：监控面板的指标与展示方式参考
- [Venera](https://github.com/venera-app/venera)：漫画书源格式
- [OpenList](https://github.com/OpenListTeam/OpenList)：网盘挂载
- [ArtPlayer](https://github.com/zhw2590582/ArtPlayer)、[hls.js](https://github.com/video-dev/hls.js)：视频播放器
- [APlayer](https://github.com/DIYgod/APlayer)、[MetingJS](https://github.com/metowolf/MetingJS)：音乐播放器
- [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS)：掌机模拟器

## 许可协议

本仓库采用 [PolyForm Noncommercial License 1.0.0](./LICENSE)（禁止商业使用，非商业用途允许）。

个人学习、研究、实验、爱好项目等非商业用途可以自由使用、复制、修改和分发；慈善机构、教育机构、公共研究机构、公共安全或健康组织、环境保护组织和政府机构等非商业组织也可在许可范围内使用。

完整条款见 [LICENSE](./LICENSE)，官方说明见 <https://polyformproject.org/licenses/noncommercial/1.0.0>。

作者：KonoLLo，来源：<https://github.com/KonoLLo/MoeBLog>。

Copyright (c) 2026 MoeBLog contributors。仓库内原创文件均按本许可授权；第三方库、字体、图标和运行时各按自己的许可协议，不受本许可约束。
