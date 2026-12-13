<div align="center">
  <img src="./public/favicon.svg" alt="MoeBLog" width="120">

  <h1>MoeBLog</h1>

  <p>一个人的二次元小站，全部跑在单个 Cloudflare Worker 上</p>

  <p>
    <img src="https://img.shields.io/badge/Vue-3-4FC08D?logo=vuedotjs" alt="Vue 3">
    <img src="https://img.shields.io/badge/TailwindCSS-4-38bdf8?logo=tailwindcss" alt="Tailwind CSS 4">
    <img src="https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript" alt="TypeScript">
    <img src="https://img.shields.io/badge/Hono-4-E36002?logo=hono" alt="Hono">
    <img src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare" alt="Cloudflare Workers">
    <img src="https://img.shields.io/badge/License-CC%20BY--NC--ND%204.0-9b59b6" alt="CC BY-NC-ND 4.0">
  </p>
</div>

> [!IMPORTANT]
> **本仓库是「源码可见」，不是开源。**
> 采用 [CC BY-NC-ND 4.0](./LICENSE) 许可：可以看、可以学、可以原样分享并署名，
> **不得商用、不得修改或改编、不得把其中的代码复用到别的项目。**
> 详见文末[许可协议](#许可协议)。

---

## 目录

- [关于本项目](#关于本项目)
- [功能特性](#功能特性)
- [技术栈](#技术栈)
- [架构与工作原理](#架构与工作原理)
- [目录结构](#目录结构)
- [本地开发](#本地开发)
- [部署](#部署)
- [后台配置](#后台配置)
- [环境变量](#环境变量)
- [安全与隐私提醒](#安全与隐私提醒)
- [许可协议](#许可协议)
- [致谢](#致谢)

---

## 关于本项目

MoeBLog 是一个人从零写起来的个人站点，用来把日常折腾的东西放在同一个地方：写文章、追番、看漫画、读小说、挂网盘、存相册、盯服务器。

它有两个特点：

**一是不要服务器。** 整个站是一个 Cloudflare Worker：后端接口是 Hono，数据库是 D1，缓存是 KV，静态资源直接由 Worker 的 Assets 绑定托管。没有 VPS、没有月租，也不用半夜起来看机器有没有崩。

**二是采集类功能只做转发。** 视频、漫画、小说都是接现成的源（苹果 CMS 采集站、Venera 书源、「阅读」App 书源），站本身不存任何媒体内容。书源脚本甚至不在服务器上跑，而是在访客浏览器的 Web Worker 里执行，服务器只负责网络转发和签名。

### 它不是什么

- 不是商业产品，没有用户体系，没有付费功能
- 不是内容站，不托管任何视频、漫画、小说文件
- 不是开源项目，代码公开只是为了展示和交流

### 现状

| 模块 | 状态 |
| --- | --- |
| 博客 / 视频 / 漫画 / 小说 | 可用 |
| 网盘 / 相册 / 图床 | 可用，图床后端需自行配置 |
| 服务器监控 | 可用，探针脚本随仓库提供 |
| AI 功能 | 需自行提供 API Key |
| 音乐播放器 | 需在后台填歌单 ID |
| 小游戏 / 模拟器 | 静态内容，点开即用 |

---

## 功能特性

### 博客

- Markdown 写作，后台编辑器用 md-editor-v3，正文始终是 Markdown
- 分类、标签、中文全文搜索
- 评论系统，AI 预审后才会展示
- AI 摘要
- RSS 订阅（`/rss.xml`）

### 视频

- 苹果 CMS 协议采集站聚合搜索，多站并发，单站失败不影响其他站
- ArtPlayer + HLS.js 播放
- 播放地址优先直连，被拦才走签名代理
- 播放进度跨设备续播
- 支持从 TVBox 风格的配置订阅批量导入采集站
- 代理域名白名单：配了规则后，代理只放行名单内的域名

### 漫画

- 兼容 [Venera](https://github.com/venera-app/venera) 书源，导入 `.js` 文件即可
- 书源脚本在浏览器的 Web Worker 里执行，服务器只做网络转发
- 封面与正文图片走统一图片管线，支持直连与代理两种策略
- 支持书源登录（账号密码存服务端，加载时传给 Worker 换 token）
- 分类平铺展示，超过 40 个可展开全部

### 小说

- 兼容「阅读」App 格式的书源 JSON，支持 CSS 选择器、JSON 路径、正则替换
- 正文提取后只保留白名单标签，避免源站页面里的脚本和样式污染
- 目录支持按源反转、章节序号排序
- 阅读器可调字号、行距、背景

### 网盘

- 对接 [OpenList](https://github.com/OpenListTeam/OpenList)，可挂载多个网盘
- 302 跳转直链下载，文件字节不经过本站

### 相册 / 图床

- 图床后端可选 WebDAV、Telegram、R2
- 元数据入库，按文件夹展示
- 封面图和正文插图走同一个上传入口

### 服务器监控

- 自带 Bash 探针（`public/monitor/agent.sh`），一条命令装到被监控的机器上
- 采集 CPU、内存、磁盘、网络、负载，带趋势图
- 探针数据由后台生成安装命令，不需要手动改脚本

### AI

- 写作助手、内容生成、自然语言找文章、评论审核
- 每日额度自己定，到顶即停
- 默认接 Gemini，可通过 `GEMINI_BASE` 换到其他兼容接口

### 音乐

- 侧栏播放器，APlayer + meting-js
- 支持网易云、QQ 音乐歌单，在后台填歌单 ID 即可
- 皮肤按站点卡片语言重写，跟随主题配色

### 小游戏 / 模拟器

- 单文件网页游戏，列表由 `public/play/games.json` 驱动
- EmulatorJS 掌机模拟器，浏览器本地选 ROM，不上传

### 外观

- 樱粉配天蓝的贴纸手账风，整套配色由一个色相变量驱动
- 亮暗模式、头图模式、樱花特效都可在后台或偏好面板里调
- 移动端适配，导航在窄屏收进「更多」

---

## 技术栈

| 分类 | 依赖 |
| --- | --- |
| 前端框架 | Vue 3 · Vue Router 4 · Vite 6 |
| UI 与样式 | Tailwind CSS 4 · Lucide Icons |
| 语言 | TypeScript 5 |
| 后端框架 | Hono 4 |
| 存储 | Cloudflare D1 · KV（· R2 可选） |
| 部署 | Cloudflare Workers（Assets 绑定托管前端产物） |
| 播放器 | ArtPlayer · HLS.js · APlayer + meting-js |
| 解析 | linkedom（服务端 HTML 解析） |
| Markdown | md-editor-v3 · Prism.js |
| 模拟器 | EmulatorJS（核心从 CDN 加载） |

---

## 架构与工作原理

### 请求怎么走

```
访客浏览器
   │
   ├─ 静态资源 ──► Workers Assets（dist/，前端构建产物）
   │
   └─ /api/*  ──► Hono 路由 ──► D1 / KV
      /proxy/* ──► 签名代理 ──► 外部源站
```

- `/api/*` 与 `/proxy/*` 各自独立限流
- 表结构在第一次打开网站时自动创建（`src/lib/schema.ts`），新增列也由代码自动补，不用手动跑迁移
- 站点配置、分类标签这类低频变化的数据放 KV 缓存

### 各模块的数据流

| 模块 | 数据来源 | 本站做什么 |
| --- | --- | --- |
| 视频 | 苹果 CMS 采集站 | 聚合搜索、解析播放地址、签名转发 |
| 漫画 | Venera 书源 | 转发书源脚本到浏览器 Worker、签名图片请求 |
| 小说 | 「阅读」格式书源 | 按规则抓取页面、提取正文、白名单清洗 |
| 网盘 | OpenList | 列目录、签发直链 |
| 相册 | 自配图床后端 | 上传、存元数据 |

### 为什么书源在浏览器里跑

漫画书源是第三方写的 JavaScript。让它在服务器上执行，等于把服务器交给陌生人写的代码；让它在浏览器里执行，风险就落在访客自己身上，服务器只做网络转发。

书源拿不到 DOM，所以不支持依赖页面结构的规则；它要抓的地址可能有几百个，因此一次签名覆盖「主地址 + Referer」，具体地址在转发时带查询参数。

### 签名代理

视频播放地址、漫画与小说的图片请求都要经过 `/proxy/fetch`，代理会校验签名，并按白名单决定放行哪些域名。没有签名或签名无效的请求一律拒绝。

---

## 目录结构

```
src/                      Worker 后端
  index.ts                入口：限流、模块挂载、SPA 兜底
  lib/                    认证、缓存、限流、自动建表、密钥
  modules/                blog / video / comic / read / drive / img / ai / monitor / extra / meta / proxy

web/                      前端源码
  src/views/              页面
  src/components/         外壳、卡片、后台面板
  src/lib/                API 封装、Markdown、书源解析、偏好
  src/styles/             设计变量与组件样式

public/                   原样拷贝的静态文件
  monitor/agent.sh        服务器监控探针
  workers/                浏览器端书源 Worker
  sources/                示例书源
  play/                   小游戏列表
  gba-frame.html          模拟器页

migrations/               D1 表结构（0001～0005）
```

新增一个模块 = `src/modules/xxx/` + 在 `src/index.ts` 里加一行 `app.route()` + 部署。

---

## 本地开发

需要 Node.js 20 以上。

```bash
npm install
```

表不用手动建，第一次打开页面时会自动建好。

然后开两个终端：

```bash
npm run dev       # 后端，http://127.0.0.1:8787
npm run dev:web   # 前端，http://127.0.0.1:5173，改代码自动刷新
```

平时改前端用第二个。改完想在 8787 上看效果，跑 `npm run build` 再重启第一个。

### 常用脚本

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动 Worker 本地模拟（API + 已构建的前端） |
| `npm run dev:web` | 启动 Vite 开发服务器，改代码自动刷新 |
| `npm run build` | 构建前端到 `dist/` |
| `npm run deploy` | 构建并部署到 Cloudflare |
| `npm run typecheck` | Worker 侧类型检查 |
| `npm run db:local` | 对本地 D1 应用迁移 |
| `npm run db:remote` | 对线上 D1 应用迁移 |

本地开发用 `wrangler dev` 的本地模拟，不需要真实的 D1 / KV 资源 ID。本地密钥写在 `.dev.vars`（已在 `.gitignore` 中，不会提交）。

---

## 部署

> [!WARNING]
> 按 [CC BY-NC-ND 4.0](./LICENSE)，部署属于「使用」，**仅作者本人可部署本作品**。
> 本节只作为作者自己的部署备忘，不是给他人的部署指南。

1. 创建资源并把 ID 填回 `wrangler.toml`：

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

---

## 后台配置

基本都在后台配，不用改代码。

| 位置 | 内容 |
| --- | --- |
| 内容 → 文章 / 写文章 / 评论 | 博客内容管理 |
| 内容源 → 视频源 | 苹果 CMS 接口地址、协议、超时、代理域名白名单；支持 TVBox 订阅批量导入 |
| 内容源 → 漫画源 | 导入 Venera `.js` 书源、订阅导入、图片策略、书源登录 |
| 内容源 → 小说源 | 导入「阅读」格式书源 JSON |
| 内容源 → 音乐歌单 | 网易云 / QQ 音乐歌单 ID、是否自动播放 |
| 站点设置 → 基本资料 | 站名、头像、简介、社交链接 |
| 站点设置 → 图床 | 上传后端与凭据 |
| 站点设置 → 网盘对接 | OpenList 服务地址与令牌 |
| 站点设置 → AI 接入 | API Key、各项 AI 功能的每日额度上限 |
| 运维 → 服务器监控 | 添加服务器、生成探针安装命令 |
| 运维 → 修改密码 | 后台密码 |

三个内容源面板都支持手动排序（上下移）与批量操作（全选后启用、停用、删除）。

---

## 环境变量

都可以不填，代码里有兜底。

| 名称 | 说明 |
| --- | --- |
| `ADMIN_PASSWORD` | 后台密码的初始值，不设就是 `admin` |
| `SESSION_SECRET` | 后台登录的签名密钥，不设会自动生成并存进数据库 |
| `STREAM_SECRET` | 播放地址与转发代理的签名密钥，不设同样自动生成 |
| `OPENLIST_URL` / `OPENLIST_TOKEN` | 网盘对接 |
| `GEMINI_API_KEY` / `GEMINI_BASE` | AI 功能；`GEMINI_BASE` 可换成其他兼容接口 |
| `IMG_BACKEND` | 图床后端：WebDAV / Telegram / R2 |
| `IMG_WEBDAV_URL` / `IMG_WEBDAV_USER` / `IMG_WEBDAV_PASS` | WebDAV 图床 |
| `IMG_TG_TOKEN` / `IMG_TG_CHAT` | Telegram 图床 |
| `IMG_PUBLIC_BASE` | 图床对外访问的域名前缀 |
| `IMG_BUCKET` | R2 绑定（图床选 R2 时才需要） |

---

## 安全与隐私提醒

- **默认密码是 `admin`**，公开可见，登录后第一件事就是改掉
- 签名密钥留在默认值上等于没有签名保护，部署后务必换掉
- 视频、漫画、小说都是采集资源，站本身不存内容；使用者需自行确保行为符合所在地区的法律法规
- 后台密码是加盐哈希存储的，但会话 Cookie 有效期为七天
- R2 是唯一超额会真扣钱的产品，图床默认走 WebDAV / Telegram
- 书源账号密码存在服务端，加载书源时会下发给浏览器 Worker；**公开站点上访客能从接口里看到账号**
- 大陆访问 Cloudflare 没有就近节点，静态资源想快可以再挂一层国内 CDN

---

## 许可协议

本仓库采用 **[CC BY-NC-ND 4.0](./LICENSE)**（署名-非商业性使用-禁止演绎 4.0 国际）许可。

| 项目 | 内容 |
| --- | --- |
| 作品 | MoeBLog |
| 作者 | KonoLLo |
| 来源 | <https://github.com/KonoLLo/MoeBLog> |
| 许可 | [CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/) |
| 变更 | 仓库内文件由作者本人维护，未作第三方修改 |

| | |
| --- | --- |
| ✅ 可以 | 查看、下载、阅读、学习；原样分享并署名；写文章或做视频介绍本作品 |
| ❌ 不可以 | 任何商业用途；修改、改编、翻译；把代码复用到其他项目；部署为公开服务；去除版权声明 |

完整条款见 [LICENSE](./LICENSE)，官方说明见 <https://creativecommons.org/licenses/by-nc-nd/4.0/>。

本仓库依赖的第三方库、字体、图标与运行时各自适用其自身的许可协议，不受本许可约束。

---

## 致谢

- [MoonTVPlus](https://github.com/mtvpls/MoonTVPlus) — 视频页布局参考
- [halo-theme-ethereal](https://github.com/AloneNanNan/halo-theme-ethereal) — 头图波浪与侧栏小组件参考
- [komari](https://github.com/komari-monitor/komari) — 监控面板的指标与展示方式参考
- [Venera](https://github.com/venera-app/venera) — 漫画书源格式
- [OpenList](https://github.com/OpenListTeam/OpenList) — 网盘挂载
- [ArtPlayer](https://github.com/zhw2590582/ArtPlayer) · [hls.js](https://github.com/video-dev/hls.js) — 播放器
- [APlayer](https://github.com/DIYgod/APlayer) · [MetingJS](https://github.com/metowolf/MetingJS) — 音乐播放器
- [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) — 掌机模拟器
