<div align="center">

# MoeBLog

**一个部署在 Cloudflare Workers 上的个人聚合博客与内容站。**

博客 · 小说 · 漫画 · 视频 · 音乐 · 图床 · 服务器监控

![Vue 3](https://img.shields.io/badge/Vue-3-42b883?logo=vue.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38bdf8?logo=tailwindcss&logoColor=white)
![Hono](https://img.shields.io/badge/Hono-4-e36002?logo=hono&logoColor=white)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f38020?logo=cloudflare&logoColor=white)
[![License](https://img.shields.io/badge/License-MITNC--1.0-9b59b6)](./LICENSE)

[功能特性](#功能特性) · [快速部署](#快速部署) · [本地开发](#本地开发) · [常见问题](#常见问题)

</div>

| ☀️ 亮色模式 | 🌙 暗色模式 |
| :---: | :---: |
| ![首页亮色模式](./docs/screenshots/home-light.webp) | ![首页暗色模式](./docs/screenshots/home-dark.webp) |

MoeBLog 将 Vue 前端、Hono API 和静态资源部署在单个 Cloudflare Worker 中，使用 D1 持久化数据、KV 缓存配置，并可选用 R2 图床，无需额外购买服务器。

## 功能特性

| 模块 | 功能 |
| :--- | :--- |
| **博客** | Markdown 编辑、分类标签、中文搜索、评论、RSS、AI 摘要与写作助手 |
| **小说 / 漫画** | 兼容「阅读」JSON 书源与 Venera JS 书源、自定义阅读体验、离线阅读 |
| **视频 / 音乐** | 视频聚合、HLS 播放、TVBox 订阅导入、首页 Meting 音乐播放器、LRC 歌词 |
| **网盘 / 图床** | OpenList 对接、相册管理、WebDAV / Telegram / R2 图床 |
| **AI** | 写作辅助、内容生成、文章检索、评论审核与每日额度 |
| **服务器监控** | CPU、内存、磁盘、流量、负载采集与趋势展示 |
| **个性化** | 主题色、亮暗模式、头图、樱花特效、Live2D 看板娘 |
| **其他** | 小游戏、掌机模拟器、友链、酒馆入口、可选 DNSHE 域名续期 |

管理员登录后，小说、漫画及视频的阅读或播放进度可跨设备同步。访客的记录和个人阅读外观仍保存在本机。

> 本项目不内置第三方内容源。请自行导入有权使用的可信书源、视频源、漫画源及音乐接口。

## 快速部署

### 1. 环境与资源

MoeBLog 部署在 **Cloudflare Workers**，不是 Cloudflare Pages。

| 资源 | 绑定名 | 是否必需 |
| :--- | :--- | :---: |
| D1 数据库 | `DB` | ✅ |
| KV 命名空间 | `CACHE` | ✅ |
| R2 存储桶 | `IMG_BUCKET` | 可选 |
| 静态资源 | `ASSETS` | 自动配置 |

本地部署或开发需要 **Node.js 22.19.0+**（推荐 Node.js 24 LTS）、npm 和 Git。

### 2. 选择部署方式

<details open>
<summary><b>方式 A · Fork + Cloudflare Git 部署（推荐）</b></summary>

1. Fork [本仓库](https://github.com/KonoLLo/MoeBLog) 到自己的 GitHub 账号。
2. 打开自己的 Fork，编辑根目录 `wrangler.toml`。
3. 若不使用 R2 图床，删除整个 `[[r2_buckets]]` 配置块；若使用，先在自己的 Cloudflare 账号建立存储桶，再将 `bucket_name` 改为实际桶名。

> 上游配置中的 R2 桶名为 `hidekk`。直接部署到没有此桶的账号会失败，需按上述方法调整。

4. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)，进入 **Workers & Pages → 创建应用 → 导入 Git 仓库**。
5. 授权 GitHub，选择自己 Fork 的 MoeBLog，填写下列配置：

| 配置项 | 内容 |
| :--- | :--- |
| 项目名称 | `moeblog`（与 TOML 中 `name` 一致） |
| 生产分支 | `main` |
| 根目录 | 留空或 `.` |
| 构建命令 | `npm run build` |
| 部署命令 | `npx wrangler deploy` |
| 预览命令（可选） | `npx wrangler preview` |

6. 点击部署。完成后检查 Worker 的绑定页面，确认 `DB` 和 `CACHE` 均指向自己的资源。

如果 Cloudflare 没有自动创建 D1/KV，或已有同名资源，可在 `wrangler.toml` 显式填写实际资源 ID：

```toml
[[d1_databases]]
binding = "DB"
database_name = "moeblog"
database_id = "<你的 D1 ID>"
migrations_dir = "migrations"

[[kv_namespaces]]
binding = "CACHE"
id = "<你的 KV ID>"
```

`DB` 与 `CACHE` 是程序使用的绑定名，不能随意更改。ID 必须属于当前 Cloudflare 账号；新站和测试站请使用独立资源。

</details>

<details>
<summary><b>方式 B · Deploy to Cloudflare 一键部署</b></summary>

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/KonoLLo/MoeBLog)

点击按钮并完成 Cloudflare/GitHub 授权，按页面提示创建项目与资源。

该方式会克隆模板仓库。若没有上游配置中的 R2 桶、遇到资源冲突，或已经 Fork 仓库，请改用方式 A，先修正自己的配置再部署。

</details>

<details>
<summary><b>方式 C · Wrangler CLI 手动部署</b></summary>

克隆仓库并安装依赖：

```bash
git clone https://github.com/KonoLLo/MoeBLog.git
cd MoeBLog
npm ci
npx wrangler login
npx wrangler whoami
```

首次部署时，创建专用资源（已有资源无需重复创建）：

```bash
npx wrangler d1 create moeblog
npx wrangler kv namespace create moeblog-cache
# 可选：使用 R2 图床时
# npx wrangler r2 bucket create moeblog-img
```

将 D1 和 KV 的 ID 填入 `wrangler.toml` 对应绑定，并处理可选 R2。

```bash
npm run deploy
npx wrangler secret put ADMIN_PASSWORD
```

建议将个人生产配置保存到已被 Git 忽略的 `.wrangler.production.toml` 中；使用该文件时，部署和配置密钥均加上 `--config .wrangler.production.toml`。

不要把密码、Token 或 Secret 提交到 Git 仓库。

</details>

### 3. 首次部署后

**设置管理员密码**

进入 Worker 的 **Settings → Variables and Secrets**，新增：

| 名称 | 类型 | 值 |
| :--- | :--- | :--- |
| `ADMIN_PASSWORD` | Secret | 自己生成的强随机密码 |

请使用 Worker **运行时 Secret**，而不是 Build 环境变量。新站未设置密码时禁止登录；已有站点通过后台修改的密码优先于环境变量。

**访问站点**

- 打开 `*.workers.dev` 访问站点首页。
- 访问 `/api/health`，确认 Worker 返回 `{"ok":true}`。
- 访问 `/admin/` 登录后台，在站点设置中完善名称、头像、主题与功能。

数据库表会在需要数据库的首次请求中自动建立或补齐，通常不需要手动执行迁移。健康检查仅证明 Worker 可响应，实际业务状态以后台正常登录和保存配置为准。

**绑定自定义域名（可选）**

进入 Worker 的 **Settings → Domains & Routes → Custom Domain**，添加自己账号中管理的域名。HTTPS 生效后，在后台设置正确的站点地址。

## 配置项

日常配置在后台「站点设置」中完成，无需填写所有环境变量。以下运行时变量仅按需使用：

| 名称 | 用途 |
| :--- | :--- |
| `ADMIN_PASSWORD` | 初始后台密码，必设 |
| `SESSION_SECRET` / `STREAM_SECRET` | 会话与播放地址签名密钥，未设置时自动生成 |
| `GEMINI_API_KEY` / `GEMINI_BASE` | AI 接入 |
| `OPENLIST_URL` / `OPENLIST_TOKEN` | 网盘接入 |
| `IMG_BACKEND` / `IMG_PUBLIC_BASE` | 图床后端及公开访问地址 |
| `IMG_WEBDAV_URL` / `IMG_WEBDAV_USER` / `IMG_WEBDAV_PASS` | WebDAV 图床 |
| `IMG_TG_TOKEN` / `IMG_TG_CHAT` | Telegram 图床 |

如需固定签名密钥，先删除 TOML 中对应的 `change-me` 明文占位项，再使用 Secret 设置。已有站点更换签名密钥可能使旧会话和签名链接失效。

- **Live2D：** Whale 模型不随正式构建进入 `dist/`，请在站点设置中配置有权使用的资源 CDN 或独立模型地址。
- **酒馆：** 在站点设置 → 集成与代理中填写独立部署的 SillyTavern 地址，并允许相应站点嵌入。
- **域名续期：** 默认关闭，按需参阅 [DNSHE 续期配置](docs/dnshe-renewal.md)。
- **书源：** 参阅 [Sigma 规则兼容说明](docs/reader-rule-compatibility.md)。

## 本地开发

在仓库根目录：

```bash
npm ci
```

建立本地 `.dev.vars` 文件（已被 Git 忽略），设置自己的测试密码：

```dotenv
ADMIN_PASSWORD=替换为本地测试密码
```

分别开启两个终端：

```bash
npm run dev       # Worker: http://127.0.0.1:8787
npm run dev:web   # Vite:   http://127.0.0.1:5173
```

本地开发默认使用 Wrangler 的模拟资源，不要连接生产数据库。

| 命令 | 说明 |
| :--- | :--- |
| `npm run build` | 构建前端至 `dist/` |
| `npm run deploy` | 构建并部署 Worker |
| `npm run typecheck` | TypeScript / Vue 类型检查 |
| `npm test` | 核心功能回归 |
| `npm run test:book` | 小说书源与阅读回归 |
| `npm run test:cache` | 会话缓存回归 |
| `npm run test:integration` | 隔离的 Worker / SQLite 集成测试 |
| `npm run db:local` | 本地数据库迁移 |
| `npm run db:remote` | 线上数据库迁移（需先确认目标与备份） |

## 更新与回滚

- **Git 部署：** 在自己的 Fork 同步上游更新，确认资源绑定、站点名称和个人配置没有被覆盖，再提交到生产分支。
- **手动部署：** 获取更新后执行 `npm ci`，使用首次部署时的相同配置重新部署。
- **备份：** 升级前确认 D1 的备份或 Time Travel 可用，并妥善保存独立资源和密钥。
- **回滚：** 在 Worker 的 Deployments 页面选择旧版本。代码回退不会自动撤销数据库变化，切勿删除旧数据库或迁移记录。

## 常见问题

| 问题 | 解决方法 |
| :--- | :--- |
| 无法获取存储库内容 | 确认仓库公开、GitHub 授权正确；刚 Fork 时等待同步，也可直接导入 Fork。 |
| KV Namespace already exists | 找到自己的 KV 命名空间，将其 ID 填入 `CACHE` 绑定；勿删除已有资源。 |
| R2 bucket 'hidekk' not found / 10085 | 修改为自己的真实 R2 桶名，或在不使用 R2 时删除整个 `[[r2_buckets]]`。 |
| Worker 名称不匹配 | 项目名称必须与 Wrangler 配置的 `name` 相同。 |
| Node / EBADENGINE | 在 Workers Builds 的构建变量中设置 `NODE_VERSION=24`，确认运行时满足 Node 22.19.0+。 |
| 静态资源上传成功但部署失败 | 检查日志末尾的 Worker 上传错误以及 D1/KV/R2 绑定。 |
| 后台无法登录 | 确认目标 Worker 存在运行时 Secret `ADMIN_PASSWORD`，并已部署生效。 |
| 首页或后台出现 500 | 确认 D1/KV 资源绑定正确，通过 Worker 实时日志排查，不要盲目重建数据库。 |

官方参考：[Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) · [Wrangler](https://developers.cloudflare.com/workers/wrangler/configuration/) · [Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

## 致谢

感谢以下项目：

[Legado](https://github.com/LegadoTeam/legado) · [Venera](https://github.com/venera-app/venera) · [OpenList](https://github.com/OpenListTeam/OpenList)

## 许可协议

本项目自行创作或已获授权的部分采用 **[MITNC-1.0（MIT + NO CLAUDE License）](./LICENSE)**。

其他符合条款的主体可以使用、修改、分发和商业使用；排除许可证规定的 Excluded Parties。此许可属于源码可用许可，并非 OSI 认可的开源许可。第三方代码、依赖及资产继续遵循各自授权。

<div align="center">

<sub>Made with Vue, Hono & Cloudflare Workers</sub>

</div>
