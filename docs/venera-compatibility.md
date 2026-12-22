# Venera 漫画源兼容性（四个小阶段）

对照**原版 Venera v1.6.3**（官方归档提交 `a0eba914f4c2a84ac1bc925adec2baabe920b9be`），不把 Venera-Next 或第三方源的扩展当作原版契约。

官方参考：[漫画源规范](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/doc/comic_source.md)、[JS API](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/doc/js_api.md)、[JS 宿主初始化](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/assets/init.js)、[原版解析器](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/foundation/comic_source/parser.dart)、[数据模型/跳转目标](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/foundation/comic_source/models.dart)、[原版宿主实现](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/foundation/js_engine.dart)。

“已支持”指项目实现及合成回归，不等于通过实际浏览器或外部漫画源验收。兼容版本标识仍是 1.6.0，不把局部接口增强宣传为完整 1.6.3。

## 兼容矩阵

| 接口/契约 | 状态 | 证据和边界 |
| --- | --- | --- |
| 元数据、初始化及身份 | 部分 | 兼容省略旧字段；显式最低版本校验、重复 key/失败源不发布、更新移除旧源、渐进首源。保留后台配置 key 与脚本 key 区别；未复刻完整全局源注册表。 |
| Network / 全局 fetch | 部分 | 现有签名和授权代理；GET/POST 保真，其他方法不静默改为 GET。Response/Headers/额外选项非原生全量实现；Cookie 为现有内存兼容层，非完整原生持久 jar。 |
| Convert | 核心支持 | UTF-8/GBK/Base64、MD5、SHA1/256/512、HMAC 同步 ArrayBuffer、hmacString 小写 hex；未知算法明确报错。已锁 CryptoJS 4.2.0 同源静态模块；原有 await 可用，依赖 Promise.then 的非原版用法不兼容。既有 AES 合成向量覆盖部分模式；RSA 没有完整验收，不新增保护协议解密。 |
| 请求上下文/内存/取消 | 部分 | 每源有界回调队列，不同源与原始图片传输保持并行，Referer/取消信号独立；取消或重载不发布过时结果、不污染不同详情缓存。顶层 API 副本、WeakMap 源数据隔离。共享 JS 原型及未等待异步任务不构成独立 VM；不结束的脚本可能需刷新。 |
| explore | 核心支持 | singlePageWithMultiPart 对象/ multiPartPage 数组均无参 load()、只一页；multiPageComicList 1-based，mixed 0-based 数组/分区。load 优先 loadNext；有界游标补页、末页、循环阻断、旧链失效。富 viewMore 跳转按钮未完整移植。 |
| category/categoryComics、ranking | 核心支持 | 固定/随机/动态及新旧格式；legacy keyword/namespace 搜索、条件筛选、排名页码/游标。只映射支持的本地 search/category 动作，不将其他目标变成外部导航。 |
| search | 核心支持 | 页码/游标、默认/多选 JSON 字符串/下拉 null、筛选隔离。原生标签建议 UI 未实现。 |
| comic.loadInfo/loadEp、目录 | 核心支持 | 详情、有序/平面及分组目录；缺省 chapters 与 null 为无章节正文，loadEp(id,null)，显式空目录保持空。旧方法、章节 ID 不改写。 |
| ImageLoadingConfig、onImageLoad/onThumbnailLoad | 部分 | 既有异步回调、url/method/data/headers、onResponse、图像处理、有限备用配置、并行图片传输/取消/释放。普通公开图片保留现有直连/授权代理。缩略图处理存在站点原有兼容扩展；comic.loadThumbnails 分页列表和 @x=…&y=… 裁剪缩略图无完整前端入口。 |
| DOM、compute、存储 | 部分 | linkedom 常用 HTML 解析；有限独立计算线程、同步计算且无网络；源数据仅运行时内存。未完整支持原生持久存储、文件/设备、所有 WebView 和模块。 |
| 登录/设置/UI | 部分 | 现有管理员受控登录/配置、select/switch；原生输入设置、WebView/Cookie 登录、自动重登、注册、交互对话框未完整支持。 |
| 网络收藏/评论/社交/下载 | 未完整支持 | 原生远程收藏夹、评论回复、点赞/评分、归档下载和外部链接识别等不是已验收功能；本地书架/进度为不同功能。 |

## 代码与回归入口

- `public/workers/venera-worker.js`：createNetwork、loadSource、cursorPage、normalizeExplore、chaptersToEpisodes、loadImageBytes 与消息分发。
- `web/src/lib/comicWorker.ts`、`web/src/views/ComicView.vue`、`web/src/components/ComicImage.vue`：真实前端入口、页码、源切换、详情和正文图片。
- `tests/venera-next.test.mjs`、`tests/venera-pagination.test.mjs`、`tests/site-speed.test.mjs`、`tests/comic-source-patch.test.mjs`、`tests/comic-pages.test.mjs`：离线回归。第三阶段复现同源取消误杀、并发图片及钩子上下文；第四阶段复现原版单页页码、循环游标/旧链、缺省章节并补旧分类目标。统一运行 npm test、npm run typecheck、npm run build。
- `public/vendor/venera-digest-4.2.0.js`：MIT 授权文本随构建，npm ci 后运行 node scripts/build-venera-digest.mjs 可复现。

## 仍待大阶段验收

| 验收项目 | 离线合成 | 实际浏览器 |
| --- | --- | --- |
| 加载源、单源/聚合搜索、探索/分类、前三页和末页、返回位置 | 核心接口已覆盖 | 未验收 |
| 缺省/空/分组章节、详情到正文、切章和返回 | 关键结构已覆盖 | 未验收 |
| 自有或授权的公开普通图片、直连与现有授权代理、并行预取、取消/失败/重试 | 核心模拟已覆盖 | 未验收 |
| 实际 iOS Safari 与桌面、静态资源、耗时和内存 | 待测量 | 未验收 |
| 原生持久变量、完整 WebView/UI、独立安全 VM | 部分或未实现 | 未验收 |
| 外部源准确性、访问许可和可用性 | 未访问漫画业务接口 | 未验收 |

新增 `tests/venera-browser.integration.mjs`：现有公开项目 GitHub Actions 的预装 Chrome/ChromeDriver 在 loopback 服务生产 dist，真实 Worker 和 Vue 搜索、目录、阅读、PNG 解码、并行与返回均采用原创合成 fixture；执行结果以当前提交 CI 为准。外部网络禁用，无真实远程源、iOS Safari、生产后端验收。

真实验收须使用明确授权或自有内容，在隔离预览中按搜索→详情→章节→阅读→切页→取消→返回执行。不要导入含私人凭据的未审查源或访问受保护的内容。源站验证或拒绝不是扩大代理、Cookie、请求方法/主机权限的理由；不引入设备冒充和访问限制绕过。

整个阶段不改变免费 Worker+D1+KV 架构，不新建计费服务或资源。草稿通过合成和构建后，仍须完成浏览器验收并协调既有安全草稿的 Worker 变更，才可讨论合并部署。
