# MoeBLog

<div align="center">
  <img src="./public/favicon.svg" alt="MoeBLog" width="120">
</div>

> 🌸 **MoeBLog** 是一个人的二次元小站。博客、视频、漫画、小说、网盘、相册、服务器监控都有，全部跑在单个 Cloudflare Worker 上，不用买服务器，也没有月租。

<div align="center">

![Vue](https://img.shields.io/badge/Vue-3-4FC08D?logo=vuedotjs)
![TailwindCSS](https://img.shields.io/badge/TailwindCSS-4-38bdf8?logo=tailwindcss)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript)
![Hono](https://img.shields.io/badge/Hono-4-E36002?logo=hono)
![License](https://img.shields.io/badge/License-MIT-green)

</div>

---

## ✨ 功能特性

- 📝 **博客**：Markdown 写作、分类标签、中文全文搜索、评论（AI 预审）、AI 摘要
- 🎬 **视频**：苹果 CMS 采集站聚合搜索，ArtPlayer + HLS.js 播放，直连优先、被拦才走代理，播放进度跨设备续播
- 📖 **漫画**：兼容 Venera 书源，书源脚本在浏览器 Web Worker 里执行，服务器只做网络转发
- 📚 **小说**：兼容「阅读」App 格式书源，正文提取后只保留白名单标签
- ☁️ **网盘**：对接 OpenList，302 跳转直链下载，文件字节不经过本站
- 🖼 **相册**：图床后端（WebDAV / Telegram / R2），按文件夹展示
- 📊 **服务器监控**：自带 Bash 探针，采集 CPU / 内存 / 磁盘 / 网络 / 负载，带趋势图
- 🤖 **AI**：写作助手、内容生成、自然语言找文章、评论审核；每日额度自己定，到顶即停
- 🎮 **小游戏 / 模拟器**：单文件网页游戏，EmulatorJS 掌机模拟器（浏览器本地选 ROM）
- 🎨 **外观**：樱粉配天蓝的贴纸手账风，整套配色由一个色相变量驱动，亮暗模式、头图模式、樱花特效都能调

---

## 🗺 目录

- [技术栈](#技术栈)
- [部署](#部署)
- [本地开发](#本地开发)
- [后台配置](#后台配置)
- [目录结构](#目录结构)
- [安全与隐私提醒](#安全与隐私提醒)
- [License](#license)
- [致谢](#致谢)

---

## 技术栈

| 分类 | 主要依赖 |
| --- | --- |
| 前端框架 | Vue 3 · Vite 6 · Vue Router 4 |
| UI & 样式 | Tailwind CSS 4 · Lucide Icons |
| 语言 | TypeScript |
| 播放器 | ArtPlayer · HLS.js |
| 后端框架 | Hono 4 |
| 存储 | Cloudflare D1 · KV · R2 |
| 部署 | Cloudflare Workers |

---

## 部署

### 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/KonoLLo/MoeBLog)

点按钮，登录 Cloudflare 账号，等它跑完。

数据库、缓存、签名密钥都是它自己建的，表在第一次打开网站时自动建好，不用你动手。跑完会给你一个 `xxx.workers.dev` 的网址。

打开这个网址，用 `admin` 登录后台。**第一件事是去「系统 → 修改密码」把密码换掉**，不换的话谁都进得去。

就这一步，没别的了。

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

平时改前端用第二个。改完想在 8787 上看效果，就跑 `npm run build` 再重启第一个。

---

## 后台配置

基本都在后台配，不用改代码。

| 位置 | 内容 |
| --- | --- |
| 系统 → 修改密码 | 后台密码，默认 `admin` |
| 系统 → AI 设置 | 各项 AI 功能的每日额度上限 |
| 模块 → 头图 | 头图图片地址，一行一个，多张会轮播 |
| 模块 → 视频采集站 | 苹果 CMS 接口地址、代理域名白名单；也支持填 TVBox 配置订阅地址批量导入 |
| 模块 → 网盘 | OpenList 服务地址 |
| 模块 → 图床 | 上传后端 |
| 模块 → 漫画源 / 书源 | 导入书源文件 |
| 模块 → 音乐 | 网易云 / QQ 音乐歌单 ID |
| 模块 → 监控 | 添加服务器，生成探针安装命令 |

环境变量，都可以不填：

| 名称 | 说明 |
| --- | --- |
| `ADMIN_PASSWORD` | 后台密码的初始值，不设就是 `admin` |
| `SESSION_SECRET` | 后台登录的签名密钥。不设会自动生成一个随机的存进数据库 |
| `STREAM_SECRET` | 播放地址和转发代理的签名密钥。不设同样自动生成 |
| `OPENLIST_URL` / `OPENLIST_TOKEN` | 网盘 |
| `GEMINI_API_KEY` | AI 功能 |

---

## 目录结构

```
src/            Worker 后端
  index.ts      入口：登录、模块挂载、SPA 兜底
  lib/          认证、缓存、限流、自动建表、密钥
  modules/      blog / video / drive / comic / read / img / ai / extra / monitor
web/            前端源码
  src/views/        页面
  src/components/   外壳、卡片、后台面板
  src/lib/          API 封装、Markdown、书源解析、偏好
public/         原样拷贝的静态文件：探针脚本、书源 Worker、模拟器页
migrations/     D1 表结构
```

---

## 安全与隐私提醒

- 视频、漫画、小说都是采集资源，站本身不存内容
- 签名密钥留在默认值上等于没有签名保护，部署后务必换掉
- 后台密码是加盐哈希存储的，但默认密码 `admin` 是公开的，登录后马上改
- R2 是唯一超额会真扣钱的产品，图床默认走 WebDAV / Telegram
- 大陆访问 Cloudflare 没有就近节点，静态资源想快可以再挂一层国内 CDN

---

## License

[MIT](./LICENSE)

---

## 致谢

- [MoonTVPlus](https://github.com/mtvpls/MoonTVPlus) — 视频页布局参考
- [halo-theme-ethereal](https://github.com/AloneNanNan/halo-theme-ethereal) — 头图波浪与侧栏小组件参考
- [komari](https://github.com/komari-monitor/komari) — 监控面板的指标与展示方式参考
- [Venera](https://github.com/venera-app/venera) — 漫画书源格式
- [OpenList](https://github.com/OpenListTeam/OpenList) — 网盘挂载
- [ArtPlayer](https://github.com/zhw2590582/ArtPlayer) · [hls.js](https://github.com/video-dev/hls.js) — 播放器
