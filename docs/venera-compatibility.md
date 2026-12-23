# Venera 漫画源兼容性（四个小阶段）

对照**原版 Venera v1.6.3**（官方归档提交 `a0eba914f4c2a84ac1bc925adec2baabe920b9be`），不把 Venera-Next 或第三方源的扩展当作原版契约。

官方参考：[漫画源规范](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/doc/comic_source.md)、[JS API](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/doc/js_api.md)、[JS 宿主初始化](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/assets/init.js)、[原版解析器](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/foundation/comic_source/parser.dart)、[数据模型/跳转目标](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/foundation/comic_source/models.dart)、[原版宿主实现](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/foundation/js_engine.dart)。

“已支持”指项目实现及合成回归；下表另列真实 Chrome 浏览器的本地合成验收，不能视为实际外部漫画源通过。兼容版本标识仍是 1.6.0，不把局部接口增强宣传为完整 1.6.3。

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
| ImageLoadingConfig、onImageLoad/onThumbnailLoad | 部分 | 既有异步回调、url/method/data/headers、onResponse、图像处理、有限备用配置、并行图片传输/取消/释放。普通公开图片保留现有直连/授权代理。缩略图处理存在站点原有兼容扩展；静态 ComicDetails.thumbnails 支持公开匿名 PNG/JPEG/WebP 分批预览和 @x=…&y=… 原像素裁剪；动态 comic.loadThumbnails 暂未实现，预览不会调用源 hook 或代理。 |
| DOM、compute、存储 | 部分 | linkedom 常用 HTML 解析；有限独立计算线程、同步计算且无网络；源数据仅运行时内存。未完整支持原生持久存储、文件/设备、所有 WebView 和模块。 |
| 登录/设置/UI | 部分 | 现有管理员受控登录/配置、select/switch；原生输入设置、WebView/Cookie 登录、自动重登、注册、交互对话框未完整支持。 |
| 网络收藏/评论/社交/下载 | 未完整支持 | 原生远程收藏夹、评论回复、点赞/评分、归档下载和外部链接识别等不是已验收功能；本地书架/进度为不同功能。 |

## 代码与回归入口

- `public/workers/venera-worker.js`：createNetwork、loadSource、cursorPage、normalizeExplore、chaptersToEpisodes、loadImageBytes 与消息分发。
- `web/src/lib/comicWorker.ts`、`web/src/views/ComicView.vue`、`web/src/components/ComicImage.vue`：真实前端入口、页码、源切换、详情和正文图片。
- `tests/venera-next.test.mjs`、`tests/venera-pagination.test.mjs`、`tests/site-speed.test.mjs`、`tests/comic-source-patch.test.mjs`、`tests/comic-pages.test.mjs`：离线回归。第三阶段复现同源取消误杀、并发图片及钩子上下文；第四阶段复现原版单页页码、循环游标/旧链、缺省章节并补旧分类目标。统一运行 npm test、npm run typecheck、npm run build。
- `public/vendor/venera-digest-4.2.0.js`：MIT 授权文本随构建，npm ci 后运行 node scripts/build-venera-digest.mjs 可复现。

## 大阶段验收矩阵

真实 Chrome 159.0.8154.58 / ChromeDriver 159.0.8154.59 已通过隔离合成数据的实际模块 Worker 及 Vue 页面验收（[CI run 51094432499](https://github.com/KonoLLo/MoeBLog/actions/runs/51094432499)，代码 `73b17164d46c6ffb66028ce59c6d40f527c3df3c`）。同时 237/237 单测、2/2 隔离 Worker 认证测试、类型检查和生产构建通过。

| 验收项目 | 离线合成 | 真实 Chrome 本地合成 | 尚待验收 |
| --- | --- | --- | --- |
| 加载源、单源/聚合搜索、探索/分类、页码/循环游标/末页 | 核心覆盖 | 实际 Worker 生命周期、single/mixed/页码探索、分类、循环游标；Vue 单源/聚合与第二页终止通过 | Vue 分类浏览完整交互、实际远程源 |
| 缺省/空/分组章节、详情到正文、切章、返回 | 关键结构覆盖 | Worker 缺省/空/分组；Vue 分组目录、缺省正文、下一话、返回搜索第2页通过 | 其他阅读模式、完整手势与滚动位置 |
| 普通图像读取、并行预取、取消与失败处理 | 核心覆盖 | 自生成 PNG 实际解码：Worker 图像 Blob 2×3 与 3×2、同页网络并发数 2；loopback 4×2 PNG 直连解码通过 | 真实远程授权图片、实际浏览器中取消/失败/重试 |
| 浏览器/设备和性能 | 待测量 | 桌面 headless Chrome 159；未新增浏览器或依赖 | 真实 iOS Safari、其他设备、耗时和内存 |
| 原生持久变量、完整 WebView/UI、独立 VM | 部分或未实现 | 未验收 | 安全与后续功能阶段 |
| 外部源准确性、访问许可和可用性 | 未访问漫画业务接口 | 无外部流量 | 明确授权的外部源单独验证 |

`tests/venera-browser.integration.mjs` 使用现有公开项目 GitHub Actions 的预装 Chrome/ChromeDriver，在 loopback 提供生产 dist 和原创合成漫画源/PNG；Chrome 网络仅允许 loopback，死代理、DNS 拒绝与 CSP 防止外部业务流量。包括实际 Worker 脚本消息和实际 Vue 交互点击，不把 Node 单测当成浏览器验收。测试没有新增 runner、依赖、secret、收费资源或部署；当前提交结果以 CI 为准。

后续验证须使用明确授权或自有内容，在隔离预览中按搜索→详情→章节→阅读→切页→取消→返回执行。不要导入含私人凭据的未审查源或访问受保护内容。源站验证或拒绝不是扩大代理、Cookie、请求方法/主机权限的理由；不引入设备冒充和访问限制绕过。

整个阶段不改变免费 Worker+D1+KV 架构，不新建计费服务或资源。草稿已完成本地合成 Chrome 验收，真实远程源和 iOS Safari 尚未验收；仍须协调既有安全草稿的 Worker 变更，才可讨论合并部署。

## 宿主安全防御独立阶段 A

- 仅调整 Venera 浏览器 Worker 宿主及计算线程：捕获原生 fetch 和消息响应器，关闭公开宿主签名/代理请求的本站浏览器 Cookie；管理员专用、已验证同源 login-result 保存地址才携带本站会话，拒绝重定向。书源自己通过 Network 生成的合法原站请求头、GET/POST 正文、每源上下文队列、取消和图片并行行为不改变。
- 直接全局能力和可配置原型链上的 fetch、postMessage、Worker、WebTransport 等被封锁。Worker 生产 CSP 允许现有固定同源模块（包括摘要）/计算线程和本站代理；计算线程不允许网络。签名缓存按 sourceKey+origin（含协议及端口）+Referer 分离，最多512项；不改变服务端签名格式或增加自动重签/网络权限。
- 这些是纵深防御，不是恶意脚本完整独立 VM 或 opaque-origin 隔离。动态同源脚本、共享全局、DoS 等完整威胁模型仍需后续设计。独立管理员临时登录不会发布为阅读源；这不是个人会员资源的共享授权。
- 本阶段不修改服务器、D1/KV、Cloudflare 配置、源策略或真实生产认证。新的服务器签名无效标记、动态 origin/POST 配置、读者权限、图床和网盘迁移留在独立安全草稿；不假设新版服务器已上线。真实浏览器测试使用固定合成源及本机 fixture，验证生产 CSP、Cookie 隔离、计算和摘要、合法登录结果边界以及原有漫画体验，外部源/iOS 仍未实测。

## 静态公开缩略图预览（独立阶段）

只读取已有详情返回的静态 `ComicDetails.thumbnails`，默认折叠、显式展开，每批12项（省流/低内存6项），只处理前144项并保留原始页索引。公开静态 PNG/JPEG/WebP 经已有 `publicImageUrl` 和 `fetchPublicBookImage` 匿名 CORS GET，禁止 Cookie、认证头、Referer、重定向、代理和源 hook；不调用 `comic.loadThumbnails`。格式不支持、无 CORS、受保护或异常资源只显示不可用，不尝试换线。GIF/BMP/AVIF/动画及无法可靠预检的格式暂不解码。

终端 `@x=start-end&y=start-end` 在本地拆分，合法 URL 的 @ 不被误拆；可单轴裁剪，坐标非负有界，依据实际解码尺寸拒绝越界，不钳位。静态文件头预检（拒绝动画、重复/冲突尺寸头）、8 MiB 响应上限、8192 单边及800万像素（低内存400万）之后才解码；实际输出每边不超过320。当前批同一个 sprite 只请求/解码一次，最多两个 sheet 并发（低内存一个）并使用现有图片队列；短暂的压缩缓存上限4 MiB，切源/离开/收起取消，释放 bitmap/画布/Blob URL。不会写入 D1/KV 或预览持久记录。

仅在普通源、无可见登录标记且明确唯一正文时提供显式点击页码；复用当前普通阅读入口，检查实际页索引、目标公开 URL 和无 Worker 图像管线，无法确认时提示用户使用原阅读入口。无可见登录标记不代表其他凭据不存在，预览本身不会读取它们。动态预览元数据需单独核验匿名政策和授权边界，未实现。

合成 Chrome 测试使用精确拦截的自生成公开 PNG sprite，检验像素、分页、图集去重、非法 URL/裁剪/MIME/超限、跳页和取消。以当前提交 CI 为准；不访问外部漫画源，实际公开来源可用性和 Safari 待验。

## 同源探索「查看更多」补充

原版 v1.6.3 的 `multiPartPage` / `mixed` 分区可声明 `viewMore`。仅在明确选中的普通启用源中保留合法的同源 search/category 目标；支持旧字符串、旧 action 对象及现代 page/attributes 对象。拒绝外部地址、跨源字段、未知字段、非空未验证 options、保留入口和超长参数；同名分区冲突不猜目标。保留原分区，不加入自动首页候选，只有点击「查看更多」才触发原有分类/搜索查询，每次显式查询或翻页先刷新现有轻量分级列表，确认源仍开启且是普通源。未修改代理及凭据策略；不是匿名网络的保证。聚合源浏览原样。真实 Chrome 合成验收覆盖现代/旧跳转、原分区返回、翻页、特殊源重新分级、取消与非法目标；无真实外部业务请求。

## 图片管线不确定状态（独立补充）
正文的 `__imagePipeline` 仅接受明确布尔结果；查询错误、超时和畸形结果不等于没有图片 hook。不在此状态直接尝试原始 URL 或跳转静态预览；正常阅读显示脱敏提示，静态预览返回详情，取消及旧请求不发布。已有用户显式重试入口；不增加自动请求、代理范围或凭据权限。公开源实际失败仍需按具体设备、作品和章节检查。

添加离线合成测试覆盖明确有/无 hook、畸形结果、超时及取消；Chrome 合成验收增加未知管线、静态预览不跳入正文、明确结果后的显式重试，以及 274 页长章节的手机暗色条漫/单页切换、控件和懒加载。以具体提交 CI 为准，Chrome 模拟移动端不等于真实 iOS WebKit。

## 本地漫画标签文本建议（独立补充）

原版 v1.6.3 的 `search.enableTagsSuggestions` 使用内置标签翻译数据，选中建议只填入搜索框，随后由用户提交。此阶段仅在已知启用的普通单源明确声明自有静态布尔 true 时提供原创小型中性题材/主题词表（标签原文与中文显示），不复制原版第三方词库、特殊数据或源站专用语法，不承诺原版标签词典/翻译全量。不调用可选源脚本 `onTagSuggestionSelected`，只替换当前末词普通文本；聚合、特殊、未知、未 opt-in 源没有建议。

输入法组合中、非末尾插入点、失焦不弹出；键盘方向键/Enter 和点击只选择文本，Escape 关闭；原搜索提交、各源聚合、源级别复查和持久化原样。无新增请求、依赖、D1/KV、历史读取或保存；词表仅进入漫画懒加载包。精确 CI 包括本地纯函数和真实 Chrome 合成输入焦点、键盘/点击、IME、聚合和特殊源的验收，以提交结果为准。

同基线本地构建 gzip（Vite 约数）：漫画 JS 22.65→24.37 kB、漫画 CSS 2.10→2.41 kB、Discovery JS 11.70→11.74 kB；通用媒体 JS/CSS 3.20/1.23 kB 不变，入口 97.46→97.47 kB（资产指纹变化）。原通用 SearchBar 不变，首页未引入词表或组件。

## 沉浸阅读页码（独立补充）

原版 Venera v1.6.3 提供 Show Page Number，页码叠层独立于会隐藏的阅读顶/底栏。这里默认开启会话级“沉浸时显示页码”，仅在当前有效解码正文页（双页需要当前有效两页，最后单页例外）且顶/底栏隐藏、非加载/错误/空章节时显示安全区高对比小页码；再次点击恢复原控件时不重复。阅读设置可关闭，刷新后恢复默认，不写入已有本地偏好、历史或任何 D1/KV。图片解码信号只供界面判断，不增加请求、滚动、缓存、代理或自动重试。

离线纯状态及真实 Chrome 合成长章节验收覆盖条漫、单页、双页范围、中部触摸、开关、恢复控件、空/错误态及懒加载取消。以精确提交 CI 为准。该改动仅改善阅读位置提示，不证明 iPhone WebKit 黑屏原因或修复真实 Webtoon 故障。

同基准本地 gzip（Vite 约数）：漫画 JS 24.43→24.72 kB、漫画 CSS 2.41→2.54 kB，共享 Discovery JS 11.74→11.80 kB；通用媒体 JS/CSS 3.20/1.23 kB、首页入口 JS/CSS 97.47/24.27 kB 不变。

阅读设置另提供原版 Tap to turn Pages 对应的会话级“轻点两侧翻页”（仅单/双页模式，默认开启保持既有行为）。关闭后未缩放时侧点只显隐工具栏，滑动和方向键仍翻页；条漫、中部点按、右/左翻页方向、放大拖动与交互控件守卫按原浏览器行为。不持久化、不增加自动请求；真实 Chrome 合成触屏验证开关、双页位置保持、侧点不产生额外图片请求、实际滑动及方向键仍翻页。

## 双页首页单图（独立补充）

原版 v1.6.3 的 Show single image on first page 可在多图分页时将封面单独显示。漫画双页设置增加默认关闭的会话级“首页单图”：开启为原图索引 [0]、[1,2]、[3,4]…，统一跳图、继续阅读、正反翻页、跨话、左右阅读方向、末页、预取范围和沉浸页码；关闭保持原 [0,1]、[2,3]… 分组。条漫和单页不改变该设置的行为。会话偏好不写入持久配置。

切换时保留原逻辑图索引，反复开关不漂移；只临时保留当前实际解码且已经挂载的当前/下一屏索引并集（最多五张，原元素key不变），下次主动翻页、跳图、切话或切换布局解除。已有缓存/代理/权限/并发/格式及资格不变，不保留全章DOM，不为旧历史图重取而扩大缓存。新分组确实需要、已不在现有驻留范围的邻图仍按原加载规则获取。纯分组和有限保留测试覆盖1–275图奇偶、恢复、相邻及上限；真实 Chrome 全本地 no-store 274/5页 fixture 以DOM对象身份和单图请求计数验证，不宣称外部真实源或WebKit实测。依精确提交CI为准。

同基线本地构建 gzip（Vite 约数）：漫画 JS 24.82→25.19 kB、Discovery JS 11.80→12.03 kB；漫画 CSS 2.54 kB、通用媒体 JS/CSS 3.20/1.23 kB 均不变，入口资产指纹约数无增加。

## 可选单页竖向翻页（网页保守原型）

原版 v1.6.3 Gallery (Top to Bottom) 有独立竖轴分页；这里仅在单页模式显式开启会话级“单页竖向翻页”、100%未缩放且当前图真实解码后完整落在可视viewport、分页容器及整个阅读页均无溢出时启用上下点按、竖滑和Up/Down。默认旧横向；只观察当前容器/图和viewport，页面/尺寸/选项变化立即撤销fit判定，触摸和键盘输入再核实实际几何；无法确认fit、缺少视觉viewport/ResizeObserver、长图、放大或pinch时保留旧横向分页和浏览器原生纵向滚动，不强制缩小长图。防误触开关仍有效，RTL只影响原横向模式；单双页分组、封面、图片懒加载/预取/缓存、阅读位置及持久偏好不改，无新增资源、请求或依赖。横向连续模式仍未实现。

纯几何/手势及真实 Chrome 合成短图/长图验收覆盖fit、上下点滑键、长图实际纵滚、缩放/viewport变化、会话开关默认和双页RTL。以精确提交 CI 为准。此原型不声称原版PhotoView或真实iOS WebKit全等价。

- 每作品独立阅读设置（原版 [ReaderSettings](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/pages/settings/reader.dart) / [appdata](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/foundation/appdata.dart)）：Web 默认沿用原全局设置，只有已知普通且明确无已配置 token/Cookie 的源可手动启用当前作品独立设置；仅此浏览器按 source+comic 的 SHA-256 摘要查询（不是匿名保障），存储至多 50 条、32 KiB，只保存明确修改的既有阅读 UI 字段（未修改字段沿用全局；此前会话选项仍不写全局持久存储）。不保存原始 ID、标题、URL、凭据、图片或访问记录；不读取特殊/未知/凭据源对应设置，不迁移原书架或阅读进度，不增加请求。清除后本次阅读排版不变，下次从详情进入正文恢复全局。超额、损坏、拒绝存储有明确反馈，不声称同步/完整原生设备设置。

## 平面章节字典的原版 primitive 标题
原版 Venera v1.6.3 的 [ComicChapters.fromJson](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/foundation/comic_source/models.dart#L348-L372) 对平面目录的非Map值转换为标题；现有 Web 曾丢弃数字/布尔标签导致整部目录空或漏章。仅有限 numeric 与 boolean（如 0、2.5、-3、false、true）按 primitive 转文本，ID仍为精确原字符串（含前导零、长数字字符串）；原字符串、有效 Map/分组及有序数组、缺省/null/显式空目录保持。字典无效条目/非有限数值/嵌套对象标题或普通 accessor 明确拒绝，不调用对象 toString、源自己的 Map entries 或属性 getter；沿用有界目录长度/ID/标题。仍是现有共享 JS Worker，不保证恶意 Proxy trap 的完整隔离；无新增脚本回调、网络、代理、授权、持久数据或资源。合成真实 Chrome 验证普通源数字/混合目录、第二话原ID、实际解码图、跨话及恢复。

## 静态分类跳转的预置筛选
原版 Venera v1.6.3 的 [PageJumpTarget.jump](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/foundation/comic_source/models.dart#L536-L556) 将现代 category target 的 attributes.options 传入 [CategoryComicsPage](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/pages/category_comics_page.dart#L68-L105)，缺项使用分类声明默认值。原 Web 丢弃该字段。仅已知普通且明确无已配置凭据的源，保留自有静态 fixed/random 同源现代分类目标的有限字符串预设（不调用普通 getter 或源回调；共享运行时仍非恶意 Proxy 的独立隔离）。只在明确点击该分类且仍具相同资格时，用已有 compact 分类筛选 choices 逐索引精确校验，缺项沿用默认；任意无效项整组回到默认并提示，不把未知值传给源。保留已选筛选翻页/手动修改、源切换与取消；自动首页、自动首分类、聚合、特殊/凭据源、动态分类、原 tag 跳转及 #24 viewMore 非空 options 禁用全部不变。不新增源回调、调用次数、网络代理、权限、资源、依赖或持久数据。合成真实 Chrome 对照有无预设的首页请求数、点击/compact选择/缺项、第二页、手调、无效提示及取消边界。

### 静态中性单源搜索选项（有限兼容）

原版 v1.6.3 的 search.optionList 支持 select、multi-select（JSON 字符串数组）、dropdown（未选为 null）。此补充仅在当前明确开启的普通无 Token/Cookie 源、静态自有 optionList 且所有选项组和显示名/值均能对应有限中性语言、排序白名单时允许前台临时选择。未知组、数值/不透明值、取值器、动态字段、不一致的标签/值、未声明默认值或后台默认向量不合格时整源不发布该选项面板，不改变已有搜索。标签不能证明未知脚本的行为，本功能不是额外的恶意脚本隔离或授权；不开放隐含访问、付费、成人等选项，不增加代理或源站请求权限。

搜索结果页打开、修改、取消均无源回调或额外请求，仅显式「应用并搜索」重新执行已有搜索，后续页码/游标使用同一向量；返回首页/换源/新查询复位，不写本地存储、数据库或配置。后台默认和聚合原样。不承诺全量 Venera 搜索选项兼容。

### 原版 HTML / fetch 实际 ABI

以固定原版 1.6.3 的 [assets/init.js](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/assets/init.js#L776-L866) 实际接口为准：补充 HtmlElement.innerHTML、previousElementSibling、nextElementSibling 三个只读属性，保留既有旧拼写 innerHtml、previousSibling、nextSibling。兄弟节点仍只包含元素，跨文本/注释并在边界返回 null；HTML 不执行脚本，不扩展现有解析接口。原版 fetch 的 statusText 字段为恒定空字符串，保持原有响应及网络/认证路径不变。

离线测试使用实际同源 vendored parser，检查两套拼写、内嵌 HTML、文本/注释、空兄弟边界、普通请求及返回状态；真实 Chrome 本地合成源通过上述属性实际提取搜索、详情、目录和合法 PNG 图址。无新增权限、网络调用、依赖、服务端资源或真实业务流量。验收以具体提交 CI 为准。

### 分卷目录与阅读定位（独立阶段）

对照原版 1.6.3 [详情分卷目录](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/pages/comic_details_page/chapters.dart#L161-L299) 和 [阅读器分卷目录](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/pages/reader/chapters.dart#L84-L179)，现有已解析分卷漫画可在详情选择卷、按组内正倒序和分页浏览；正文目录按当前卷及当前章所在页打开。组选择/分页不改变源顺序、不重新调用源，正文上一/下一话依旧在原全局目录顺序跨卷，实际 loadEp ID 不变。跨卷重复 ID 仍使用原有组区分的本地阅读记录键，不新增持久字段、网络资源或第三方脚本能力。混合目录中的未分卷话可选中「未分卷」，原顺序保留；普通单卷/无卷目录可照常浏览。

目录索引只存原章节位置，组内每页最多18条；分卷选择每次最多80个选项，更多卷可通过分卷列表分页跳转，避免展开全章/全卷 DOM。真实Chrome本地合成两卷20/22话、重复 ID、组内倒序和页码、跨卷读图、TOC/current、返回和重新进入恢复、混合目录跨组及现有无卷场景。无真实漫画源、账户或外部业务网络，以精确 CI 验收为准。

### 原版图加载配置错误与静态 Map 数据（独立阶段）

原版 1.6.3 [parser.dart](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/foundation/comic_source/parser.dart#L1016-L1044) 的图片配置回调异常不等同成功获得默认配置。目前显式主配置回调一旦抛出（且当前请求不是取消），Worker 返回固定脱敏错误标志，不向原URL发签名/请求、不走备用推测；Venera 图片组件保持既有点击重试入口、确定配置失败不自动重试（包括已失败预载图转到当前页）。普通HTTP失败、取消、现有正常图配置及小说公开图片路线不变，不新增源调用、代理或权限。

原版旧 singlePageWithMultiPart 的命名分区映射若为真正 JS Map，可安全读取原顺序键和数组（最多128分区、8192条，单分区2048条、总字符串4 MiB），投影原 Comic 的有限纯数据字段，拒未知形状、访问器/对象隐式转换、越界。不把分区名作为对象属性，不复制源自定义函数/任意字段或额外权限；既有普通字典和单页末页行为保持。原版详情 Map<string,string[]> 标签也按结构化克隆后的数据数组解析（128组、4096标签、单组256，受限长度和总量），Vue 文本渲染复用现有显式同源标签路径，未加新回调或自动搜索。

离线合成前测复现配置异常仍成功请求原字节、Map 分区丢失与 Map 标签空列表；后测覆盖合法/非法量、原始顺序、对象键与 getter、脱敏、现有显式重试。真实 Chrome 合成验收覆盖实际Map发现/详情/标签、单页调用计数、失败无签名/图片请求/自动重试、预载转当前页和明确用户重试合法PNG解码。无真实业务源或账号测试；以精确 CI 为准。

### 原版游标分页契约（搜索、探索及排行）

固定 Venera 1.6.3 的 [parser.dart](https://github.com/venera-app/venera/blob/a0eba914f4c2a84ac1bc925adec2baabe920b9be/lib/foundation/comic_source/parser.dart#L596-L629) 使用 `String? next`。既有游标路径只接受自己的非空原始字符串数据字段（最多 8192 UTF-16 单元），保留字符和空格，不转换对象或触发其属性 getter。缺省、null、空字符串、非字符串、访问器和超限值均终止后续分页，保留本页漫画；不传回畸形 token、不新增请求、不在错误中输出 token。近期 100 页已留存链内循环终止、反向重载变更时淘汰旧后续 token、64 个查询条件缓存上限、显式第一页重建及有限回填规则仍保留；不声称检测已淘汰历史中的任意长度循环。合成真 Chrome 与回归测试覆盖完整 Unicode/空格、畸形值不发后页、重新第一页、当前漫画保留及循环终止。无新网络权限、依赖或资源。
