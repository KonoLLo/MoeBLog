# MoeBLog

个人聚合型博客与内容站。Vue 3 前端与 Hono 后端运行在同一个 Cloudflare Worker 中；D1 保存业务数据，KV 提供缓存，R2 图床按需使用，无需另外租用服务器。

![Vue 3](https://img.shields.io/badge/Vue-3-4FC08D?logo=vuedotjs) ![Tailwind CSS 4](https://img.shields.io/badge/TailwindCSS-4-38bdf8?logo=tailwindcss) ![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript) ![Hono](https://img.shields.io/badge/Hono-4-E36002?logo=hono) ![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare) ![License](https://img.shields.io/badge/License-MITNC--1.0-9b59b6)

| 亮色模式 | 暗色模式 |
| :---: | :---: |
| ![首页亮色模式](./docs/screenshots/home-light.webp) | ![首页暗色模式](./docs/screenshots/home-dark.webp) |

## 目录

- [功能一览](#功能一览)
- [部署前准备](#部署前准备)
- [方式一：一键部署](#方式一一键部署)
- [方式二：Fork 后从 Cloudflare 导入（推荐）](#方式二fork-后从-cloudflare-导入推荐)
- [方式三：本地 Wrangler 手动部署](#方式三本地-wrangler-手动部署)
- [首次部署后的设置](#首次部署后的设置)
- [更新、备份与回滚](#更新备份与回滚)
- [常见部署问题](#常见部署问题)
- [本地开发与测试](#本地开发与测试)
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

### 阅读与播放进度

后台管理员登录后，小说、漫画和视频分别自动同步最近记录及章节内位置（小说阅读比例、漫画图片位置、视频播放秒数）。访客仍只使用浏览器本地记录；既有访客历史不会自动上传到管理员账户。管理员记录仅由有效后台会话读取和写入，不会写入访客本地存储。收藏、离线正文和阅读外观设置仍保存在本机。

## 部署前准备

### 选择部署方式

| 方式 | 适合谁 | 特点 |
| --- | --- | --- |
| 一键部署 | 想从模板创建全新的站点 | Cloudflare 克隆公开仓库并配置 Worker；首次部署仍需核对资源 |
| Fork + Cloudflare Workers Builds | 希望保留自己的仓库、修改主题或跟踪上游 | **推荐**；每次向选定生产分支提交代码可触发更新 |
| Wrangler CLI | 熟悉终端、需要精确指定资源或手动控制更新 | 自行管理构建、绑定、部署和密钥 |

需要一个 Cloudflare 账号和 GitHub 账号。使用 Wrangler 或本地开发时，安装 Git、npm 和 **Node.js 22.19.0 或更新版本**（建议使用受支持的 Node 22 或 Node 24 LTS）。当前锁文件中 Wrangler 4.173.1 的 Node.js 最低要求为 22.19.0，不建议继续使用 Node 20。

MoeBLog 部署目标是 **Workers，而不是 Pages**。仓库根目录包含 `wrangler.toml`、`package.json`，Worker 入口为 `src/index.ts`，构建产物为 `dist/`。

### 认识资源绑定

| 绑定名称 | Cloudflare 资源 | 是否必需 | 用途 |
| --- | --- | --- | --- |
| `DB` | D1 数据库 | 必需 | 文章、设置、管理员、阅读进度等业务数据 |
| `CACHE` | Workers KV 命名空间 | 必需 | 低频更新站点配置等缓存 |
| `IMG_BUCKET` | R2 存储桶 | 可选 | 使用 R2 图床时保存公开图片 |
| `ASSETS` | Worker 静态资源 | 自动绑定 | 前端构建产物，保持原配置 |

> 当前仓库的 `wrangler.toml` 中，R2 示例绑定指向维护者自己的桶名 `hidekk`。首次部署前，请在**你自己的仓库或本地副本**中处理它：没有 R2 图床需求就删除整个 `[[r2_buckets]]` 配置块；需要 R2 则替换成你在同一个 Cloudflare 账号下实际拥有的桶名。不要照抄维护者的资源名称或原站资源 ID。

建议不同站点（包括测试站）分别创建独立的 D1、KV 和需要的 R2，不要复用其他站点的实际数据库。资源可能产生超出免费额度的费用，请查看 Cloudflare 账单和配额。

## 方式一：一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/KonoLLo/MoeBLog)

1. 点击按钮，用自己的 Cloudflare 账号登录。
2. 授权 Cloudflare 访问自己的 GitHub 账号。此入口会读取公开源码并创建/克隆一份到你选定的 Git 账号，不等同于连接已经存在的 Fork。
3. 核对 Worker 项目名、资源以及构建设置；默认名为 `moeblog`。新项目名应与 `wrangler.toml` 中的 `name` 一致。
4. 当前模板带有固定的 R2 桶名。若部署确认页无法修改该绑定，且你没有对应桶，建议改用下面的 Fork 导入方式，先处理配置再部署，避免 `R2 bucket not found`。
5. 确认 D1、KV 属于当前 Cloudflare 账号。Wrangler 支持为无 ID 的绑定自动建立资源，但已有同名资源可能需要显式指定 ID。
6. 等待构建并部署成功。打开 Worker 概览中的访问地址，继续完成[首次部署后的设置](#首次部署后的设置)。

如果你已经 Fork 了这个仓库，不需要再让一键按钮克隆一次，直接使用方式二更简单。

官方参考：[Deploy to Cloudflare](https://developers.cloudflare.com/workers/platform/deploy-buttons/)、[Wrangler 配置与自动资源创建](https://developers.cloudflare.com/workers/wrangler/configuration/)。

## 方式二：Fork 后从 Cloudflare 导入（推荐）

### 第一步：Fork 并处理配置

1. 打开 [MoeBLog 主仓库](https://github.com/KonoLLo/MoeBLog)，点击右上角 Fork，选择自己的 GitHub 账号，等待 Fork 完成。
2. 打开**自己的 Fork**，确认默认分支（通常为 `main`）中存在 `wrangler.toml`。
3. 如果你已有同名 Worker，修改 `name = "moeblog"` 为新站点名称，例如 `moeblog-test`。如创建新站，建议 D1 数据库名称也能区分站点。
4. 根据[部署前准备](#部署前准备)中的说明处理 `IMG_BUCKET`。不使用 R2 时，把该配置块删除。使用 R2 时，在 Cloudflare 控制台 R2 中确认或创建属于自己账号的桶，修改 `bucket_name` 为准确的名称。

对于首次部署、还没有对应资源 ID 的 D1 和 KV，可保留：

```toml
[[d1_databases]]
binding = "DB"
database_name = "moeblog"
migrations_dir = "migrations"

[[kv_namespaces]]
binding = "CACHE"
```

自动创建失败或已有资源时，使用当前账号对应的实际标识（示例为占位符，不可原样复制）：

```toml
[[d1_databases]]
binding = "DB"
database_name = "moeblog"
database_id = "<你的 D1 数据库 ID>"
migrations_dir = "migrations"

[[kv_namespaces]]
binding = "CACHE"
id = "<你的 KV 命名空间 ID>"
```

R2 只有实际选择 R2 图床才需要：

```toml
[[r2_buckets]]
binding = "IMG_BUCKET"
bucket_name = "<你已有的 R2 桶名>"
```

绑定名称必须是 `DB`、`CACHE`、`IMG_BUCKET`；名字与 ID 是三种不同的值。R2 用桶名，不用 D1/KV 的 ID。不要重复添加同一个绑定块。保存并提交后再继续。

### 第二步：连接 GitHub 仓库

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)。
2. 进入 **Workers & Pages → Create application（创建应用）**，选择连接或导入已有 Git 仓库，而不是创建 Cloudflare Pages 项目。
3. 连接 GitHub，确认授权的是 Fork 所在的账号，并允许 Cloudflare Workers & Pages GitHub App 访问该仓库。
4. 选择你自己的 `MoeBLog`，进入应用配置页。

不同语言或控制台版本的按钮文案可能略有区别。

### 第三步：填写 Workers Builds

| 配置 | 值 |
| --- | --- |
| 项目名称 / Worker name | `moeblog`，或你的 `wrangler.toml` 中的 `name` |
| 生产分支 | `main`（或你实际希望自动部署的分支） |
| 根目录 | 留空 / `.`（仓库根目录，不是 `web/`） |
| 构建命令 Build command | `npm run build` |
| 部署命令 Deploy command | `npx wrangler deploy` |
| 预览命令 Preview command | `npx wrangler preview`（仅启用预览构建时使用） |

说明：Wrangler 配置本身已经包含 `[build]` 的 `npm run build`，同时填写构建命令可能重复构建，通常不影响正确性。想避免重复时，可以在确定当前部署命令仍会执行项目构建后留空 CI 构建命令。默认自动安装依赖，不需要手动把 `node_modules` 或 `dist/` 上传至 GitHub。

如遇旧 Node.js 版本的构建错误，在 Worker 的 **Settings → Build → Build variables and secrets** 中将 `NODE_VERSION` 设为符合要求的版本，例如 `24`。这不是运行时变量，管理员密码不能放这里。

> 生产分支自动部署与非生产分支预览可能使用不同资源及环境变量。测试环境请配置独立资源，未准备好时可以关闭非生产分支预览。

### 第四步：部署并检查

点击部署，查看 Workers Builds 日志。依赖安装、静态资源上传成功不代表 Worker 版本一定已部署；必须等到最终部署成功。

在 Worker 的 **Settings → Bindings**（或 Bindings 页面）确认：

- `DB` 指向你为此站建立的 D1；
- `CACHE` 指向你为此站建立的 KV；
- `ASSETS` 已由 Wrangler 自动配置；
- `IMG_BUCKET` 仅在使用 R2 时存在，并指向自己的公开图床桶。

已有同名 KV 导致自动创建失败时，请在控制台确认对应命名空间，复制真正的 ID 到 `[[kv_namespaces]]` 的 `id`，再提交重试。不要删除已存在的资源来解决名称冲突。

官方参考：[GitHub 集成](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/)、[Workers Builds 配置](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)、[Build image](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/)。

## 方式三：本地 Wrangler 手动部署

适合不希望 Git 提交自动上线，或需要严格指定账号与数据库的用户。

### 1. 获取代码并登录

```bash
git clone https://github.com/KonoLLo/MoeBLog.git
cd MoeBLog
node --version
npm --version
npm ci
npx wrangler --version
npx wrangler login
npx wrangler whoami
```

如需要定制，克隆自己的 Fork。登录后确认输出中的 Cloudflare 账号是目标账号。

### 2. 创建资源或选用本账号专用资源

以下命令仅供创建新的站点资源。如果已存在目标站点的专用资源，直接使用它，不要重复创建。

```bash
npx wrangler d1 create moeblog
npx wrangler kv namespace create moeblog-cache
# 仅需要 R2 图床时创建：
# npx wrangler r2 bucket create moeblog-img
```

查询已有资源可使用：

```bash
npx wrangler d1 list
npx wrangler kv namespace list
npx wrangler r2 bucket list
```

把命令返回的数据库名、D1 database_id、KV id 和实际 R2 桶名填写到自己的配置中，绑定样例见方式二第一步。不使用 R2 就删除对应配置块。

建议将 `wrangler.toml` 复制为根目录下的 `.wrangler.production.toml` 并在这份副本中保存自己账号的资源标识。该文件已被 `.gitignore` 忽略。复制文件后只修改资源及项目名等必要配置，保留 `main`、`[build]`、`[assets]` 和业务需要的触发配置。它是独立的完整配置文件，不是对原 TOML 的自动覆盖。

### 3. 检查、部署及设置密钥

使用上面独立配置文件的流程：

```bash
npm run typecheck
npx wrangler deploy --config .wrangler.production.toml
npx wrangler secret put ADMIN_PASSWORD --config .wrangler.production.toml
```

`ADMIN_PASSWORD` 命令会交互式要求输入密码，不要把密码写在命令、配置、GitHub 或日志里。部署使用 TOML 中的构建命令；新 Worker 可以先部署再设置管理员密钥，因为未设置密码的新站禁止登录。

如果你选择**直接修改自己的** `wrangler.toml`，不使用单独配置文件，则对应命令为：

```bash
npm run deploy
npx wrangler secret put ADMIN_PASSWORD
```

切勿混用两份配置，以免部署到错误 Worker 或绑定错误数据库。

## 首次部署后的设置

### 1. 配置管理员密码

在 Cloudflare 控制台打开刚部署的 Worker：

1. 进入 **Settings → Variables and Secrets**。
2. 新增名称为 `ADMIN_PASSWORD`、类型为 **Secret** 的运行时密钥，值为你生成的强随机密码。
3. 保存并按控制台提示部署生效。

使用 CLI 时可以采用方式三中的 `wrangler secret put`。不要创建同名构建环境变量来代替运行时 Secret。

新站没有默认可用的管理员密码；未设置密钥时，登录被拒绝。若已通过后台修改密码，D1 中保存的加盐密码哈希优先于 `ADMIN_PASSWORD`，改环境变量不等于重置已有站点的后台密码。

### 2. 检查站点与数据库

部署成功后先使用 Worker 的 `*.workers.dev` 地址：

- 打开站点首页，检查页面、导航和静态资源；
- 访问 `/api/health`，应返回 `{"ok":true}`（仅表示 Worker 能响应，不代表 D1/KV 已通过业务检查）；
- 访问 `/admin/`，使用管理员密码登录；进入站点设置，保存一次非敏感站点配置确认业务数据库正常。

新站在需要数据库的首次请求中会自动建立或补齐表结构，通常无需执行 D1 migrations。旧站升级也会补齐必要结构；不要为了初始化而清空已有数据库、迁移记录或重复导入旧 SQL。

### 3. 自定义网站

在后台「站点设置」中核对名称、站点地址、介绍、头像、头图、主题、页脚和导航；按需启用评论、AI、图床或其他内容功能。所有第三方源和凭据留空也能先运行博客。

使用 AI、OpenList、WebDAV、Telegram、DNSHE 等功能前，应各自完成必要的授权和后台配置；不需要的功能保持关闭。R2 图床只用于可公开读取的图片，不放任何私密文件。

### 4. （可选）配置签名密钥

`SESSION_SECRET` / `STREAM_SECRET` 默认 `change-me`，应用会在 D1 中自动生成随机值。普通部署可以保留自动模式。

如果要设置明确的固定 Secret，先确认没有同名明文变量；从所使用的 Wrangler 配置的 `[vars]` 中去掉对应占位项，再通过 Worker 的 **Variables and Secrets** 或 `wrangler secret put` 以 Secret 方式设置。后续部署也不要重新声明同名明文变量。已有站点变更签名密钥可能让旧会话和已签名播放链接失效，请妥善保存原有配置并谨慎操作。

### 5. （可选）绑定自己的域名

先确认域名已添加到目标 Cloudflare 账号且 DNS 由此账号管理。

在 Worker 的 **Settings → Domains & Routes → Add → Custom Domain** 添加你自己的域名或子域名。不要覆盖其他站点正在使用的域名。等待证书和域名配置生效后，访问 HTTPS 地址并将后台站点地址更新为实际域名。

官方参考：[Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)、[Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)。

## 更新、备份与回滚

- **Git 自动部署：** 在自己的 Fork 使用 Sync fork 或合并上游更新，检查差异，特别注意 `wrangler.toml` 和自己已有的资源配置。提交到配置的生产分支后，Workers Builds 会执行新构建。
- **本地 Wrangler：** 先提交或备份个人改动，获取更新、检查配置与资源绑定，然后 `npm ci`、`npm run typecheck`，使用首次部署时相同的配置文件部署。
- **更新前备份：** 在 D1 控制台确认备份或 Time Travel 可恢复性；另外保存站点自己的资源绑定信息和需要的 Secret（安全保管）。需要保留的图片、配置及第三方服务另行备份。
- **回滚：** 在 Worker 的 Deployments 页面使用之前可用的版本。应用版本回退不会自动撤销数据库已发生的变化，不能用重新创建 D1 或删除迁移记录代替数据恢复。
- `npm run db:remote` 只在明确需要执行对应迁移、已检查 D1 目标并做好备份时使用。正常部署无需把它作为自动构建命令。

在 Fork 更新上游前注意自己更改过的资源绑定和站点名称；如果遇到冲突，先解决再部署。

## 常见部署问题

| 报错或现象 | 排查与处理 |
| --- | --- |
| 无法获取存储库内容（Unable to fetch repository content） | 确认仓库公开且 URL 正确；刚 Fork 后等待 GitHub 同步，确认 Cloudflare GitHub App 已获仓库权限；已 Fork 时建议直接导入已有 Git 仓库。 |
| `Couldn't provision KV Namespace binding "CACHE"` / `KV Namespace ... already exists` | 自动创建遇到同名 KV。找到目标站点自己的命名空间，复制 ID 填入对应绑定；或创建新命名空间再填写新 ID。已有数据不要删除。 |
| `R2 bucket 'hidekk' not found`（10085） | 上游配置引用了维护者的桶。无 R2 需求则删除整个 `[[r2_buckets]]` 块；有需求则改为自己的已有桶名，确认账号、大小写与名称均正确。 |
| D1 创建失败或已有同名数据库 | 检查目标 Cloudflare 账号、数据库名称和 `database_id`，为新站选独立数据库；不要覆盖其他站点的数据库。 |
| Worker 名称不匹配 | 控制台项目名与指定配置文件内顶层 `name` 应相同。 |
| Node engine / `EBADENGINE` | 查看 Build 日志中的 Node.js 版本，使用 22.19.0+，建议 `NODE_VERSION=24`。 |
| 找不到 `package.json`、没有 dist、静态页面 404 | 根目录应是仓库根目录；检查 `npm run build`、`[assets]` 的 `directory = "./dist"` 和部署命令。保留现有静态资源和路由配置。 |
| 静态资源上传成功但部署仍失败 | 查看日志末尾 Wrangler 的具体错误，重点检查 D1、KV、R2 绑定；上传成功不等于部署完成。 |
| 后台无法登录 | 新站必须设置运行时 Secret `ADMIN_PASSWORD`；核对访问的是已部署的正确 Worker。已有后台密码以 D1 中的哈希为准。 |
| 首页或后台业务出现 500 | 确认 `DB`、`CACHE` 绑定与真实资源、查看 Worker 实时日志和请求 ID；不要盲目重建数据库或重跑历史迁移。 |
| 更新后域名访问失败 | 先用 Worker 自身地址验证，再检查 Domains & Routes、域名所处账号、HTTPS 和已有 DNS 冲突。 |
| Live2D 模型无法显示 | 大体积 Whale 模型不随正式构建进入 dist，配置可访问且有权使用的资源地址；具体见后文资源说明。 |

若需要反馈部署问题，建议附上 Wrangler 错误码、构建及部署命令、是否使用 R2、以及脱敏后的绑定类型。请不要贴出密码、Token、Secret、包含私密信息的日志或数据库内容。

## 本地开发与测试

需要 Node.js 22.19.0+。本地运行时，Wrangler 默认使用本地模拟资源；确保未启用远程绑定，勿连接其他站点的线上资源。

在仓库根目录安装锁定的依赖：

```bash
npm ci
```

在根目录新建本地 `.dev.vars`（Git 已忽略）：

```dotenv
ADMIN_PASSWORD=替换为你自己的本地测试密码
```

不要将线上密钥复制进本地测试项目。分别开启两个终端：

```bash
npm run dev       # Worker，http://127.0.0.1:8787
npm run dev:web   # Vite，http://127.0.0.1:5173
```

Vite 开发服务器会将 API 请求代理到本地 Worker。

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

所有站点配置（含资源 CDN、图片代理、Bangumi 接口、Live2D、酒馆地址等）都在后台「站点设置」中修改，默认留空即可运行，不需要任何前端构建时环境变量。除初始化管理员密码外，其他环境变量均为按需的兜底配置；本地可写入根目录 `.dev.vars`（已忽略），线上敏感值使用 Worker 运行时 Secret，不要填入构建变量、Git 仓库或 Vite 前端环境变量。签名密钥未设置时自动生成。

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

- `ADMIN_PASSWORD` 必须设置为强随机密码，新部署未设置时禁止登录；所有凭据只放运行时 Secret 或明确的后台安全设置。不要把真实值提交到 Git。
- 视频、音乐、漫画、小说为第三方采集内容，本站不存储，请自行确保合规；仅导入可信书源，并使用有权访问的公开内容接口。
- R2 可能产生超额费用，按需启用；中国大陆访问 Cloudflare 无就近节点，可前置 CDN 加速。

## 致谢

[legado](https://github.com/LegadoTeam/legado)（小说书源）、[Venera](https://github.com/venera-app/venera)（漫画书源）、[OpenList](https://github.com/OpenListTeam/OpenList)（网盘挂载）。

## 许可协议

本项目自行创作或已获重新授权的部分采用 [MIT + NO CLAUDE License（MITNC-1.0）](./LICENSE)，具体以 LICENSE 条款为准。该许可采用 MIT 风格许可权限，允许符合条件的其他主体使用、修改、分发及商业使用，但排除许可证所定义的 Excluded Parties；其属于源码可用许可，并非 OSI 认可的开源许可。

第三方代码、字体、模型、资源与依赖继续遵守各自原有许可证和版权声明。已有版本取得的授权不因本次变更而自动撤销；本项目许可不授予对外部内容或第三方资产的权利。

许可来源：[MITNC-1.0](https://github.com/the-shop/mitnc)。
