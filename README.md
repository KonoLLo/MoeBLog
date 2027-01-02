<div align="center">

<img src="public/logo.png" width="132" height="132" alt="MoeBLog 星星发夹猫耳头像">

# MoeBLog

**写下日常，收藏喜欢的书、影像和音乐。**

一个运行在 Cloudflare Workers 上的个人博客与媒体站

配套项目 **[MoeSource](https://github.com/KonoLLo/MoeSource)** 提供小说、漫画、听书和视频源订阅，也支持音乐播放和番剧日历。

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f48120?logo=cloudflare&logoColor=white)](wrangler.toml)
![Vue 3](https://img.shields.io/badge/Vue-3-42b883?logo=vuedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)
![Hono](https://img.shields.io/badge/Hono-e36002?logo=hono&logoColor=white)
[![License](https://img.shields.io/badge/License-MITNC--1.0-9676cf)](LICENSE)

**[部署上线](#-部署)　·　[Agent 部署教程](docs/usage.md#agent-部署教程)　·　[详细使用教程](docs/usage.md)　·　[常见问题](docs/usage.md#常见问题)**

</div>

---

用 Markdown 写一篇文章，给它配上相册里的照片，再挑一张喜欢的图做首页封面。你也可以接入自己的书源、歌单和网盘，把常用的内容放在同一个站点。

MoeBLog 将 Vue 3 与 Tailwind CSS 前端、Hono API 和静态资源部署到**同一个 Worker**。只写博客时，准备 D1 数据库、KV 缓存和管理员密码即可。

## 🌸 站点一览

| 想做什么 | 从哪里开始 |
| --- | --- |
| 写文章 | [新建文章](docs/usage.md#发布第一篇文章)支持 Markdown 预览、草稿、置顶、分类、标签和自定义链接。读者可用目录跳转、查看阅读进度 |
| 管理读者互动 | [审核评论与发布订阅](docs/usage.md#评论与订阅)，在站点设置中控制评论长度、文章分页与 RSS 篇数 |
| 布置首页 | [设置站点资料与外观](docs/usage.md#设置站点)，用相册做轮播，按需开启音乐、每日一言和 Live2D |
| 收藏图片 | [图片管理](docs/usage.md#图床与相册)支持 WebDAV、Telegram 和 R2，可将多张图片批量加入相册 |
| 看书和视频 | [导入媒体源](docs/usage.md#小说漫画与视频)，支持「阅读」书源、Venera 漫画源和苹果 CMS 视频接口。管理员可跨设备同步进度 |
| 听书 | 在「媒体资源 → 听书源」[接入 MoeSource 订阅](docs/usage.md#听书)，支持选章和自动连播，管理员跨设备续听，访客进度保存在本机 |
| 私人影库 | 在后台[绑定 Emby](docs/usage.md#emby-私人影库)，登录后可按季选集、切换版本，在视频页查看追剧和续播记录。视频流直连自己的服务器 |
| 接入外部服务 | [配置 AI 与网盘](docs/usage.md#ai-与网盘)，使用写作助手、文章摘要或浏览 OpenList 目录 |
| 维护站点 | [系统维护](docs/usage.md#维护与监控)支持图床 R2 加密备份、按模块恢复、Cloudflare 用量预警和健康检查。另有维护模式、缓存清理、服务器探针和 DNSHE 域名续期 |

> 项目不附带第三方内容源。请只接入可信且有权使用的资源和服务。

## 🚀 部署

> [!IMPORTANT]
> **新站先检查 [wrangler.toml](wrangler.toml) 中的 R2 配置。** 仓库预设桶名为 `hidekk`。不用 R2 时移除整个 `[[r2_buckets]]` 配置块。使用 R2 时改成自己账号中的实际桶名，保留 `IMG_BUCKET` 绑定。启用[备份与恢复](docs/usage.md#备份与恢复)还需要独立密钥 `BACKUP_SECRET`。已有站点请先看[更新与回退](docs/usage.md#更新与回退)。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/KonoLLo/MoeBLog)

点击按钮可直接导入上游模板。如需先调整 R2 配置，请使用自己的 Fork 部署。

| 方式 | 适合谁 | 操作 |
| --- | --- | --- |
| Git 自动部署 | 希望推送到自己的 Fork 后自动更新 | [连接 Workers Builds](docs/usage.md#通过-git-自动部署) |
| Wrangler 命令行 | 希望自己管理资源和发布时机 | [创建资源并部署](docs/usage.md#通过-wrangler-部署) |
| 编程 Agent | 已在 Codex 等工具中打开仓库 | [Agent 部署教程](docs/usage.md#agent-部署教程)，含可直接使用的指令 |

部署完成后，检查 Worker 的 `DB` 和 `CACHE` 绑定，再添加运行时 Secret `ADMIN_PASSWORD`。访问 `/admin/` 登录，保存站点名称并刷新首页。完整步骤见[首次登录](docs/usage.md#首次登录)。

## 💻 本地运行

建议使用 Node.js 24、npm 和 Git。以下命令在本机启动开发环境，无需先创建云端资源。

```sh
git clone https://github.com/KonoLLo/MoeBLog.git
cd MoeBLog
npm ci
```

在仓库根目录新建 `.dev.vars`，将示例值替换为自己的本地测试密码。文件已被 Git 忽略。

```dotenv
ADMIN_PASSWORD="换成仅用于本地的密码"
```

```sh
npm run dev
```

等构建结束，打开 [本地首页](http://127.0.0.1:8787/) 或 [管理后台](http://127.0.0.1:8787/admin/)。首次使用数据库时程序会自动建表。

修改前端时，保持上述进程运行，在另一个终端执行 `npm run dev:web`，通过 [Vite 开发站](http://127.0.0.1:5173/) 预览。`/api` 和 `/proxy` 请求会转给本地 Worker。

## 🧭 开发与验证

<details>
<summary><strong>展开查看类型检查、构建与试打包命令</strong></summary>


在仓库根目录执行命令。前后端共用一份依赖和锁文件。

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` | 检查 Worker 和 Vue 前端的类型 |
| `npm run build` | 将前端及同源资源构建至 `dist/` |
| `npx wrangler deploy --dry-run` | 在本地检查 Worker 打包和部署配置，不发布 |

</details>

- [项目结构与资源路径](docs/project-structure.md)说明如何定位业务代码、调整静态资源和检查构建。
- [CDN 与 Live2D](docs/usage.md#cdn-与-live2d)介绍资源地址设置。正式构建默认从仓库 CDN 读取 `public/` 资源，不把这些文件复制到部署包。
- [小游戏与模拟器](docs/usage.md#小游戏与模拟器)介绍如何添加游戏、封面和简介，也可以直接打开本机的游戏文件。
- [详细使用教程](docs/usage.md)包含后台菜单、发文示例、可选服务、升级和故障排查。

## 💜 致谢与许可

感谢 [Legado](https://github.com/LegadoTeam/legado)、[Venera](https://github.com/venera-app/venera) 和 [OpenList](https://github.com/OpenListTeam/OpenList)。

项目自有及获授权部分采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)，适用范围与排除条款见许可原文。第三方代码、依赖和素材遵循各自的许可，仓库收录的声明见 [docs/licenses](docs/licenses/)。

<div align="center">

<sub>✦　<a href="#moeblog">回到顶部</a>　·　<a href="docs/usage.md">开始搭建你的小站</a>　✦</sub>

</div>
