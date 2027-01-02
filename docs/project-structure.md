# 项目目录与依赖约定

前端和 Worker 共用根目录的依赖、锁文件与构建命令。在仓库根目录执行 `npm ci`。

| 路径 | 职责 |
| --- | --- |
| `src/worker.ts` | Cloudflare Worker 入口，导出请求处理器和备份工作流 `BackupWorkflow` |
| `src/index.ts` | 中间件、路由注册、页面请求和定时任务分发 |
| `src/modules/maintenance/` | 系统维护接口、备份与恢复、用量采集、健康检查和通知。共享类型在 `shared/maintenance/`，后台界面在 `web/src/features/admin/maintenance/` |
| `src/modules/` | 各业务的 API 和后端实现 |
| `src/lib/` | Worker 内部使用的数据库、会话、缓存、配置及网络工具 |
| `shared/` | 前端和 Worker 共用的数据处理、类型与校验函数 |
| `web/src/views/` | 路由入口。保留 `*View.vue` 命名，Vite 按此路径生成预加载提示 |
| `web/src/features/` | 按业务组织的组件、组合式函数与工具 |
| `web/src/components/`、`web/src/composables/`、`web/src/lib/` | 前端通用组件、组合式函数与公共工具 |
| `public/` | 需要仓库 CDN 加速的图片、网站图标、Live2D 模型和运行库 |
| `web/_headers` | Cloudflare 静态资源响应头和缓存规则 |
| `docs/` | 项目文档，第三方许可声明存放在 `docs/licenses/` |
| `migrations/`、`scripts/` | 数据库迁移、构建与部署脚本、服务器探针 |

## 从业务入口查找文件

以下目录均位于 `web/src/features/`。

| 功能 | 目录和入口 |
| --- | --- |
| 文章与后台管理 | `blog/` 负责文章展示，`admin/` 包含写作和各管理面板，站点设置在 `admin/settings/` |
| 小说 | `book/useBookPage.ts` 串联浏览与阅读。书源解析的公共入口在 `book/source/index.ts`，Legado 与 Sigma 解析实现位于同一目录 |
| 漫画 | `comic/useComicPage.ts` 串联浏览与阅读，`comic/comicWorker.ts` 与独立的浏览器 Worker 通信 |
| 共用阅读功能 | `reader/` 包含书架、备份、图片组件、手势及阅读偏好。跨小说、漫画和视频的进度同步位于 `web/src/lib/ownerProgress.ts` |
| 视频首页 | `video/VideoNav.vue` 管理栏目入口，`useVideoFeeds.ts` 加载榜单，`videoSpotlight.ts` 和 `VideoSpotlight.vue` 负责横版海报轮播与点击查找片源。`src/modules/video/trending.ts` 验证密钥、请求 TMDB 周榜并使用边缘缓存 |
| 视频搜索与详情 | `video/useVideoBrowse.ts` 管理分类筛选与翻页。`videoSearch.ts` 处理逐站响应和会话缓存，`useVideoResults.ts` 管理重试、筛选及本机搜索记录，`VideoDetailPanel.vue` 展示详情和选集 |
| 视频追剧与历史 | `video/VideoShelf.vue`、`VideoUpdates.vue` 和 `useVideoShelf.ts` 负责普通源收藏、观看状态和查更。`shared/media/videoShelf.ts` 统一校验收藏数据。`videoHistory.ts` 保留逐集进度，按站名和影片 ID 提取最近一集或移除整剧记录，`VideoHistoryList.vue` 展示历史 |
| 视频播放 | 普通源和 Emby 共用 `video/VideoWorkspace.vue` 和 `VideoSettings.vue`，右侧卡片和设置面板均可选集、换源。`useVideoCinema.ts` 和 `videoCinema.css` 管理影院浮层、固定面板和控件显隐。`videoLines.ts` 管理普通源候选队列，`videoResume.ts` 核对跨站续播条件，`useVideoPlayer.ts` 管理普通源播放和线路回退。选集后按需加载 `shakaSession.ts` |
| Emby 私人影库 | `admin/EmbyServers.vue` 管理服务器和用户绑定。`src/modules/video/emby.ts` 与 `embyAccess.ts` 读写配置和加密授权。`emby/useEmbySession.ts` 核验管理员权限、管理连接。`useVideoEmby.ts` 和 `videoRows.ts` 将续播和追剧合并到视频页，`EmbyDetail.vue` 由两个入口共用。`emby/` 负责浏览器直连、按季选集、播放协商和进度回传，`EmbyFollow.vue` 和 `follows.ts` 同步当前 Emby 用户的剧集收藏 |
| 视频源管理 | `admin/VideoSitesPanel.vue` 接入订阅管理和 `TmdbSettings.vue`。`src/modules/video/tmdb.ts` 管理后台密钥与 Worker 机密的读取顺序，和 Emby 共用 `src/lib/credentialVault.ts` 加密凭据。`src/modules/subscriptions/video.ts` 处理订阅差异、应用与回退 |
| 音乐、网盘与相册 | `music/` 包含播放器与歌词，`drive/useDriveDirectory.ts` 管理目录请求和导航，`gallery/` 处理上传与缩略图 |
| 监控与酒馆 | `monitor/` 包含图表组件，`tavern/` 包含嵌入页、过渡动画及相关配置工具 |

## 引用和构建

- Web 端通过 `@/` 引用 `web/src/`，通过 `@shared/` 引用根目录 `shared/`。同一功能内优先使用相对路径。
- Worker 端通过相对路径引用 `shared/`。共享代码可使用两端均具备的标准 API，保持独立于 Vue、DOM、Worker 绑定和数据库。两端的 TypeScript 配置都会检查该目录。
- Web 和 Worker 各自依赖共享层。只有一端使用的功能放在相应端内。新增模块时，避免从 Web 直接导入 `src/`，也避免从 Worker 导入 `web/`。
- Vite 以 `web/` 为根目录，构建到 `dist/`。Wrangler 直接提供构建后的静态文件。

## CDN 与同源资源

根目录的 `public/` 是仓库 CDN 的文件清单来源。正式构建默认只收录文件路径，并为旧站内地址生成 `_redirects`。前端优先使用后台填写的 CDN，其次使用构建时的 `MOE_PUBLIC_CDN` 或 GitHub 仓库对应的 jsDelivr 地址。旧站内路径的跳转使用构建默认地址。构建时设置 `MOE_INCLUDE_PUBLIC=1` 可以把资源一起打包。移动这些文件时需考虑旧版客户端和已保存的站点配置。

- `public/deco/` 保留首页图片、酒馆过场素材、监控图片和 Whale 模型的原路径。`public/live2d/` 提供运行库。`public/logo.png` 是站点和浏览器标签页的默认图标，旧站内地址 `/favicon.svg` 会跳转到 `/logo.png`。
- 首页卡片风格和全站字体由 [`shared/appearance.ts`](../shared/appearance.ts) 定义。选择系统默认字体后，重新打开页面不会加载站点字库。
- 前后台正文、导航、按钮和表单默认使用 [霞鹜文楷屏幕阅读版](https://github.com/lxgw/LxgwWenKai-Screen)，分包来自 `lxgw-wenkai-screen-webfont@1.7.0`。[`public/fonts/wenkai-1.7.0/`](../public/fonts/wenkai-1.7.0/) 包含样式表、按需加载的 WOFF2 文件及原包的 `OFL.txt` 和 `LICENSE`。代码区保留等宽字体，阅读器保留用户的字体设置。
- 栏目与后台大标题使用 [站酷快乐体](https://github.com/googlefonts/zcool-kuaile) 的精简字库。用 FontTools 从 `@fontsource/zcool-kuaile@5.3.1` 的简体中文 WOFF2 提取固定标题用字与可打印 ASCII，改名为 MoeBlog Titles，放在 [`public/fonts/moe-titles-v1/`](../public/fonts/moe-titles-v1/) 并附上 OFL 许可。新增标题时，未收录的字会回退到文楷。
- CDN 需要允许字体跨域加载。更新字体时请换用新版本目录，并同步修改 `web/src/lib/displayFont.ts` 和 `web/_headers` 中的版本号，同时更新维护页和模拟器的独立样式表链接。
- `public/roms/` 放游戏和封面，平台对应关系和简介见 `web/src/features/games/platforms.ts`、`roms.json`。MoeROM 的 `games/minidayz/v1/` 放《余烬海岸版》的引擎和分卷。更新引擎或清单时需要同步更新独立页面内的 SHA-384 校验值。
- Whale 模型依赖同目录下的贴图、表情和动作。本地 Vite 与 Wrangler 开发模式都提供模型文件。正式构建仅保留其 CDN 映射，部署要求见 [README](../README.md)。
- [scripts/vite-assets.mjs](../scripts/vite-assets.mjs) 将下表的文件按原 URL 发布。开发服务器直接读取源文件，正式构建原样写入 `dist/`。这些文件、Vite 生成的 `/assets/` 和 API 地址均不参与仓库 CDN 改写。

| 仓库位置 | 发布路径 |
| --- | --- |
| `web/src/features/book/source/book-source-sandbox.html` | `/workers/book-source-sandbox.html` |
| `web/src/features/comic/workers/`、`web/src/features/comic/vendor/` | `/workers/venera-*.js`、`/vendor/*.js` |
| `web/src/features/games/gba-frame.html`、`web/src/features/games/games.json` | `/gba-frame.html`、`/play/games.json` |
| `web/src/features/games/game-frame.html` | `/play/games/*.html`，校验并启动 MoeROM 的三款内置游戏，保持原存档来源 |
| `scripts/monitor/agent.sh` | `/monitor/agent.sh` |
| `docs/licenses/opencc-js-NOTICE.txt`、`docs/licenses/quick-transfer/` | `/opencc-js-NOTICE.txt`、`/workers/licenses/` |
| `web/_headers` | `dist/_headers`，供 Cloudflare 应用响应头规则 |

新增固定 URL 的同源文件时，在映射表中登记，并检查 `web/_headers` 对应的规则。新增 CDN 文件或单文件游戏后，重启开发服务器或重新构建以更新清单。

## 本地验证

```bash
npm run typecheck
npm run build
npx wrangler deploy --dry-run
```

最后一条命令只在本地检查 Worker 打包和部署配置，不会发布到 Cloudflare。
