# Legado 媒体兼容第二阶段：公开上下文基础与私有联调门槛

## 本次实现

- JS 规则可读取 `source.bookSourceName`、`book.name`、`book.author`、`book.abstract`、`chapter.title`、`chapter.index`。
- 书名、作者、简介来自已解析的公开书籍元数据；详情缓存命中也会补齐同样的上下文。章节索引为最终解析、去重、排序后的目录零基索引，未提供索引时为 -1。沙箱修改这些展示字段不能回写宿主。
- 值在发入沙箱之前限制长度；不把 URL、原生设备标识、账号、Cookie 或 Token 作为新增字段传入；不新增 D1/KV 或网络权限。
- 合成测试走搜索、详情、目录、选中音频全链路并验证上下文可见，测试元数据回写不影响宿主。

## 受限书源缓存与纯转换

参考 [Legado 官方 JS 帮助](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/assets/web/help/md/jsHelp.md)，补上常见的文本缓存和 JSON 内存缓存方法：`cache.put/get/delete` 和 `cache.putMemory/getFromMemory/deleteMemory`，以及 `java.hexEncodeToString`。

- 两个缓存命名空间仅在当前浏览器页、当前书源运行时有效，容量最多 32 项、单项序列化 UTF-8 大小 8 KiB、合计 64 KiB、最长 10 分钟。文本与 JSON 内存值分离；未命中为 null。刷新或重建书源运行时会清空，不能当作原生文件、数据库或永久缓存。
- 独立行解析保留原有上下文隔离。网络重放使用同一个初始缓存副本，成功收敛之后才提交更改；失败、取消不提交。并发提交仅合并实际更改的键，避免一个旧副本抹掉另一条规则的新键。
- 限制敏感类键和原型键；该约束不是对任意敏感值的识别机制。此缓存不接收管理员的会员凭据，不模拟 Cookie jar、设备身份或会员登录，不存入本站 D1/KV、localStorage 等持久存储。
- 合成测试覆盖跨详情/目录规则的缓存、过期/容量、源隔离、失败重放、并发更新、Worker 和 iframe 回退。


## 网络响应及 URL 规则

- 继续使用相同签名代理、同一请求预算与重放限制。现有 java.ajax 保持原始字符串；java.get（网络请求）、java.post 与 java.connect 的响应提供 body()、code()/statusCode()、message()、header()/headers() 等有界兼容接口，仍支持字符串转换/JSON.parse。没有伪造原生 Response：message 为状态码提示，非上游原文。
- 响应头仅提供代理返回的可验证 Content-Type 和 Retry-After，过滤任意其他响应头，包括 Set-Cookie、Authorization 和 Location。未增加 Cookie 罐、原生 raw()、真实会话或额外网络权限。
- java.toURL 实现纯解析，包括 host、origin、pathname 和查询参数 Map，拒绝非 HTTP(S) 或含凭据 URL，不发出任何请求。
- URL 附带参数只从可解析的尾部对象读取，保留路径/查询中的逗号与完整的 typed data 地址。GET/POST 以外的方法显式拒绝，不再误发 GET；原生 HEAD、PUT/PATCH/DELETE、任意 WebView 及身份 API 仍未接入。
- 已用合成请求测试 429 状态、公开响应头、无凭据回传、文本向后兼容、GET/POST、带逗号及嵌套选项、内部数据和拒绝非支持方法。Worker/iframe 回退均覆盖。

## 复杂选择规则

- JSONPath 解析器支持带引号、逗号、方括号和转义的对象键，多属性/下标联合，深层递归，含正负步长的切片，含嵌套属性和字面量的过滤条件。保留原有数组、组合、变量及逐行隔离语义。过滤表达式仍不执行 JavaScript；规则/token/遍历操作都有预算，超过上限完整失败而非返回半截数据。
- XPath 继续调用浏览器原生引擎，增加绝对和相对单斜线路径、轴语法识别，同时避免把 CSS 伪元素误认为 XPath。无效规则可交给后备选择器，结果超过一万项不静默截断。测试覆盖路由识别、节点和标量返回、无效表达式；已在真实 Chrome 验收受限 XPath 路径；更复杂真实书源仍需回归。
- 本轮未实现任意原生 Java 选择器执行或 Java 类能力，后续专门补齐沙箱内的通用 JS 选择接口。

## JS 内部纯选择器

- 新增 java.getString、getStringList、getElement、getElements、setContent，可在当前 result、显式传入的 JSON/HTML 或新的临时内容上运行有界纯选择。支持 JSONPath、常用 CSS/基础 class、tag、id 简写、属性取值及纯组合；列表提供 get/size/isEmpty 和 JavaScript 数组行为，HTML 元素为原来的轻量元素包装。isUrl 只解析合法 HTTP(S) 或有效内部 typed data 地址，不额外发请求。
- HTML 在独立空文档的惰性 template 中解析；内部 XPath 将模板节点投影为无命名空间 XML 文档，调用浏览器原生 evaluator 的受限子集。不附加到用户页面、不提供真实 DOM/Cookie/储存或主线程脚本执行。命名空间和复杂原生语义、正则脚本/插值、高级简写/交错列表仍未接入。
- 一次求值最多 16 个不同的局部选择、单次输入和输出各 128KiB、累计 512KiB、最多 2048 个结果及 6000 节点，并保留原网络请求/POST 预算，不静默截断大目录。读请求和局部选择先收敛，未解析的占位值不能提前触发 POST；失败/取消不提交状态。
- 合成端到端样本的搜索、详情和章节标题实际经 JS 选择器计算；测试 Worker/iframe 回退、JSON/HTML、模拟原生 XPath、并发、取消、POST 顺序、1025 项目录与超限。真实浏览器 XPath 已通过以下隔离验收；现网代表性源仍未验证。

## 公开图片章节与直接音频格式

- Legado 图片型章节走独立资源解析，不把图片表当作文字或音频。允许最多 200 项公开 HTTPS 栅格地址（JSON 字符串列表或逐行地址），保持目录顺序、重复页；遇到无效、疑似受保护或不支持的地址明确拒绝整章，不从中静默过滤页面。会员、付费及分卷章节不进入直接图片或音频播放。
- 前台图片类型复用阅读工具栏与现有懒加载组件的独立 public-only 模式，页面内竖向滚动、当前会话内记忆位置。图片直接走浏览器匿名 CORS GET，禁止凭据、Referer、重定向、签名代理或原生插件；检查栅格魔数、响应类型与 8 MiB 单张字节上限，拒绝 SVG/HTML/非图像。离开可视区释放 Blob；无 IntersectionObserver 时逐页手动加载，不主动下载整章。该模式无额外 D1/KV/Worker 媒体流量、无本地持久图片或媒体地址缓存，不复用付费章节的授权信息。
- 音频直链扩展名兼容 M4B、OGA、WEBA，实际解码仍取决于浏览器，保持既有直链、凭据、DRM/付费约束；不接入 HLS、受保护流及任意凭据代理。
- 已以合成图片目录和音频全链路、重复页、会员拒绝、超限、格式/字节/匿名请求、取消与现有阅读回归验证；2026-12-22 夜间低频真实公开资源验收：Wikimedia Commons [公有领域 Example image.png](https://commons.wikimedia.org/wiki/File:Example_image.png) 经新匿名读取函数取得 PNG 6310 字节，站方 CORS 为 *；[CC BY-SA 3.0 Example.ogg](https://commons.wikimedia.org/wiki/File:Example.ogg) 验证 HTTPS 公开直链、HTTP 206、bytes 0–4095/104793、OggS 魔数和 CORS *。这些是实际合法公开资源的 HTTP/字节验证，不代表已在真实浏览器播放或显示，也不是会员源验收。真实浏览器界面和合成媒体播放器已完成下述隔离验收；这里的 HTTP 记录仍不等于远程浏览器播放。CORS 或重定向受限的图源不会尝试绕过。

## 仍不支持的原生宿主能力

| 能力 | 当前边界 |
| --- | --- |
| 原生登录 UI、验证码、Cookie jar、账号登录状态 | 没有完整实现；不假造成功状态，不复用公共书源认证接口 |
| 原生 DeviceID / AndroidID、WebView 和交互浏览器 | 不伪造设备、不执行任意原生调用；用户需在授权平台登录 |
| 全局/磁盘缓存、跨页面原生变量、书架同步 | 仅提供当前页/源有界内存缓存，不是原生持久缓存；不将任何源代码生成的值自动存入 KV/D1 |
| 阅读器配置、图片布局、播放授权、付费标志 | 仅有公开图片的基础竖向阅读；原生布局与授权仍未支持，公开音频限制不变 |


## 后台登录与配置（不另建部署）

现有管理面板已支持服务端请求头、Cookie、Token、账号等配置，并提供针对已有图片验证码协议的登录与自动续期。继续沿用原接口和 D1/KV，无新增权限系统或云资源。普通源仍由管理员启停及分级，默认对正常前台开放。

新增管理员登录能力摘要：验证码协议、明确的 HTTPS 网页登录、尚未支持的原生登录、需 HTTPS、无需登录。识别以 `loginUrl` 本身为依据，不把公共 JS 库中出现的认证字样误判为支持登录；原生 `loginUi` 的任意按钮和脚本不会在后台执行。列表不返回登录脚本或真实凭据；登录与续期禁止 HTTP 明文，官方网页登录入口只接受明确的 HTTPS 链接。旧的已支持验证码协议与自动续期继续沿用，增加了真实本地 Worker 的模拟验收。

### 会员源尚未完成的能力

原生 Legado 登录规则可能有本机设备及 Cookie 状态、浏览器交互、原生按钮和缓存操作。这些不能直接交给后台任意执行；也不能把现有特定验证码协议错误套用到其他服务。需先确认供应商允许的网页/客户端认证及播放方式，再加入相应适配；没有合法接口时保留“原生登录待适配”的明确提示。不能伪造设备、跳过验证码、付费或 DRM 限制。

当前公开 `GET /api/read/sources` 会发布启用源规则，`POST /api/read/sign` 能签发公开代理范围；后台登录仅保护配置操作，不自动限制所有匿名代理请求。特殊源分级也不是访问控制。一般公开源不新增限制，但个人会员凭据或受限音频不能通过公开签名借给未获授权的访客。仅在源站明确允许的共享方案下开启该能力；否则用其官方个人入口。现有后台保存状态不能证明会员登录或实际播放有效。

本阶段书源、账号和 UI fixture 只用合成数据；无实际账号、支付或会员播放测试；未导入原始用户书源。公开示例素材有单独的低频 HTTP 及可选浏览器验收记录，不代表会员源。

## 实际 Chrome / Vue 阅读器验收（2026-12-22）

- 使用标准 GitHub Actions 公共仓库的既有 `ubuntu-latest` check job，实际预装 Chrome 159.0.8154.58 / ChromeDriver 159.0.8154.59；不下载浏览器、不新增 runner、依赖、Cloudflare 资源或部署。浏览器指向隔离本地 Vite，并限制所有业务请求为合成源，不访问生产或原始私有书源。
- [正常 CI #51093742688](https://github.com/KonoLLo/MoeBLog/actions/runs/51093742688) 全部通过：244 项常规测试、4 项实际 Workerd 测试、TypeScript 检查、真实 Chrome、Vite 构建。浏览器执行真实 CSS、XPath 和原沙箱 JS 规则，完成搜索、详情、目录与正文解析。真实 Vue `/read/` 在桌面尺寸以 WebDriver 用户输入和点击验证三种书源：文字正文及返回、图片章渲染及返回、听书选集、Dock 真实播放进度及暂停。图片、音频的 VIP 条目不可点击，保护地址未被请求。
- 自制 PNG 1×1 与 WAV 5 秒通过精确 synthetic HTTPS 地址的 CDP 应答进入真实浏览器网络和解码栈（图像检查实际 MIME/字节与匿名头、blob 图片 naturalWidth/Height；音频检查实际播放及进度）。另有 Canvas 自制 PNG 2×3 的真实解码、WAV 本机 HTTP 实际点击播放记录。这不是真实外站、iOS/Safari或会员源兼容保证。可复用 `tests/legado-browser.integration.mjs`，正常运行不请求外部媒体。

### 单次公开授权媒体尝试

- [Example image.png（Jahoe，公有领域）](https://commons.wikimedia.org/wiki/File:Example_image.png)：[原文件](https://upload.wikimedia.org/wikipedia/commons/c/ce/Example_image.png)。[Example.ogg（JesseW，CC BY-SA 3.0）](https://commons.wikimedia.org/wiki/File:Example.ogg)：[原文件](https://upload.wikimedia.org/wikipedia/commons/c/c8/Example.ogg)，[许可证](https://creativecommons.org/licenses/by-sa/3.0/)；不修改、保存或再分发媒体文件。此处保留作者与许可归属。
- 默认关闭的 `LEGADO_WIKIMEDIA_ONCE=1` 且 `GITHUB_RUN_ATTEMPT=1` 才启用专用浏览器 session。普通 HTTPS CONNECT 仅准 `upload.wikimedia.org:443`，CDP 只准上述精确原始 URL 各一次匿名 GET，拒绝重定向及带凭据/Referer 请求，其余外部连接拒绝；首次失败即止，禁止重试。图片使用实际匿名读取及浏览器解码；音频设计为真实浏览器一次 CORS GET，再使用 Blob 作真实用户点击和解码，避免 Range 多次回源。这是测试设施，不改变生产网络策略。

- [单次受控尝试 CI #51095041933](https://github.com/KonoLLo/MoeBLog/actions/runs/51095041933)：真实外站 PNG 通过匿名 CORS GET、字节校验、Chrome 显示解码，6310 bytes、image/png、600×400。音频在公开 URL 校验后执行了一次真实浏览器 CORS GET；HTTP 成功且无重定向，已读取 Blob，但本次测试的严格音频大小/Content-Type 联合检查失败（日志未保留具体哪项），因此未完成 Ogg 魔数/浏览器解码/点击播放验收。两条精确 URL 总计各允许一次 GET，未重试、未改头或绕过任何限制。合成 WAV 播放和真实 Vue 听书进度/暂停仍通过。该次 CI 的此前一轮仅在本地 Dock 解析/点击时序失败，未打开外网；在测试中等待真实 Audio 就绪后点击避免取消尚未收敛的请求，无生产代码改动。
- 远端尝试后立即恢复工作流默认隔离（移除临时环境开关）；保留可选脚本和明确的 STOPPED 记录，常规 PR/主分支 CI 不再次访问两份资源。没有会员账号、原始书源或第三方业务地址进入测试。

## JS 内部纯索引选择补充

仅在现有惰性 HTML 选择桥中加入 class/tag/id/children 的数值索引子集，旧式 `.0:2` / `!-1` 及新版 `[2,0]` / `[!1]` / 含终点区间，负值相对末尾。沿用普通规则原有 readIndexes 算法，按每个父节点分别取值，不改变普通规则和普通 CSS；重复去重、按索引顺序、越界处理与原有普通规则一致。严格限制语法、索引数值、每段累积节点及结果预算，拒绝不受支持的属性、脚本及正则。没有增加网络、账号、设备、缓存、权限、依赖或云资源；不表示支持任何特定供应商或原生登录。测试仅合成 HTML/JSON、现有 Worker/iframe 和浏览器真实 Vue 文字书搜索/详情/目录，外部源与 Safari 未验。

### 登录能力与本站验证状态

纯 HTTPS 登录地址只打开独立的源站网页，不会在 MoeBLog 建立或验证会话；原生规则和不安全 HTTP 地址也没有自动登录适配。后台区分登录能力和“本站未验证”提示，已有普通配置字段和保存/清除接口保持不变，配置存在不代表授权有效。不会指导复制个人网站会话到共享书源，不新增账号接入或后台验证权限。这里仅修复通用状态提示及合成回归，并不代表轻小说文库（Wenku8）实际登录已恢复。

## JS 本地交错列表补充（纯 CSS/JSONPath）

固定原版 Legado `330e606c4d57e08adc056ff8ab7a4132c784da9a` 的 [JSoup 字符串与元素交错算法](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeByJSoup.kt#L68-L190)、[JSONPath 交错算法](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeByJSonPath.kt#L74-L168) 支持 `%%`。此前普通目录解析已有交错逻辑，但 JS 局部 `getStringList` 返回空，`getElements` 明确拒绝。现在仅在现有惰性局部选择桥中实现纯 CSS（含本来支持的有界索引简写）和有效 JSONPath 的同类列交错。结果按首列长度、从左至右逐行取值，不把较长列尾部拼入；字符串与 JSON 列表跳过空列，HTML `getElements` 保留空首列，所以空首列结果为空。三列以上一次合并，而非二元递归交错。原有 `&&`/`||`、普通规则不改，引用字面文本、转义或括号里的 `%%` 不识别为操作符。

最多8列，共享已有 JSONPath 50000 遍历预算、6000 CSS 命中/节点预算、2048 累积项、128 KiB输出及原有局部选择限制。无效/混合顶层组合、未知属性/超限、XPath 混搭、脚本或正则均明确拒绝，不能将一个失败列假装为空后返回其他列。普通 JSONPath 以往行为保持不变；严格错误与共享预算只用于本地交错。无新增权限/请求/原生脚本/账号/依赖/资源。合成 Worker/iframe 测试覆盖首列较长/较短、第三列、两种空列语义、引号、原有&&/||、拒绝混合/危险规则和累积预算；现有真实 Chrome Vue 隔离文字源目录与正文经局部交错规则生成，检查目录和正文顺序及较长尾列不显示。真实供应商、会员或 Safari 未接入/验证。

## 文字副文（仅既有首次响应的纯文字）

固定原版 [BookContent.kt](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/java/io/legado/app/model/webBook/BookContent.kt#L62-L178) 从最初章节响应取一次 `subContent`，分页主文之后追加；音频为歌词、视频为弹幕，原版媒体可能获取额外 URL。本阶段仅文字书源/章节，首次已经取得的普通 HTTP(S) 正文响应上执行有限纯 CSS 文本或 JSONPath 字符串/字符串列表选择，16KiB、64行，原局部输入和遍历预算。惰性模板删除活动/资源节点，禁止HTML/资源属性、脚本、正则、未知混合、URL结果、超限或异常；副文不可让主文为空/失败变为成功。仅在原主文净化和替换之后追加转义 `<p>` 文字一次，避免副文引入图片/链接或额外访问。原版全文替换/富HTML副文尚不完全兼容；主文原替换、分页、污染、备用、取消和地址直取优化不变，不为优化分支补取页面。现有会话内存cache、普通规则和媒体接口保留，不新增HTTP/存储/权限/资源、无真实源/会员访问。实际Chrome合成文字阅读验收检查副文顺序、仅一次及请求数。

- 音频 `subContent`：只从已用于解析普通公开直链的既有 HTTP(S) 章节响应提取 CSS/JSON 纯文字同步 LRC，16 KiB/64 行/128 个时间点；不取歌词地址、不执行副文 JS、不保存歌词、不支持会员或受保护媒体。复用 Dock 歌词高亮/跳转，切章及关闭清除。原版额外 URL 歌词、LRC 元数据和其他字幕格式仍不支持。

## 在线目录显式分卷（isVolume）

固定 Legado [BookChapterList.kt](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/java/io/legado/app/model/webBook/BookChapterList.kt#L230-L283) 将明确分卷且无URL的条目保留为目录标识。MoeBLog 原有HTML/JSON目录过滤会丢弃它们，并在数字章节号重新从1开始时跨卷排序。现仅原有 `isVolume` 规则的明确真值（true/1/yes）且非空标题保留为分卷，标题最多256 UTF-16单元，URL始终为空；仅目录专用有限序号key，不形成网络地址、不会按同名合并。普通缺URL条目继续拒绝；真实普通章依旧按URL去重，重复卷名或章节号但实际不同URL均保留。既有规则执行顺序不变，不新增书源请求能力。含卷目录不再跨卷数字重排；显式原有 `reverse` 时反向分组和组内章节但标题仍组首（原版扁平反向语义的网页分组适配），用户倒序显示同理；无卷旧排序原样，未新增 `+/-` 规则前缀支持。目录/阅读抽屉分卷用非交互标题展示，正文入口拒绝、前后章及预取跨过分卷、进度匹配与正文缓存不接收卷；仅卷时提示没有可读章节。HTML/JSON静态合成分页与实际Vue读取测试验证上述边界，不接触真实来源或账号，不新增代理/签名/依赖/持久化/资源。

## 在线目录静态方向前缀（chapterList +/-）

固定 Legado [BookChapterList.kt](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/java/io/legado/app/model/webBook/BookChapterList.kt#L48-L61) 先剥离单个方向符再解析目录选择器；[#L118-L137](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/java/io/legado/app/model/webBook/BookChapterList.kt#L118-L137) 最终方向为 `+` 原顺序、`-` 反向。Moe 原实现把符号交给选择器（普通 `li` 和 `$.chapters[*]` 可返回项目，加 +/- 原返回0）。此阶段只识别明确单字符前缀后的静态 CSS/既有静态阅读链或 JSONPath（512字符/8个CSS步骤；严格JSONPath及惰性空DOM选择器语法检查），拒绝未知JS、正则、XPath、混合、双符号或不明确规则，不为此前无效前缀开启脚本能力。前缀优先于Moe自定义reverse和数字排序，在现有目录分页/地址去重/相邻备用章合并后只做一次方向；分卷沿已有组语义保留卷首、组及组内反向。无前缀旧解析/排序/cache key 原样；明确静态方向单独会话缓存。无新增网络权限/业务请求路径、存储、资源或依赖。合成HTML/JSON及实际Vue验证方向、分页去重、原章正文、无前缀旧路径与带方向分卷；不接触真实源/账户。

## 在线正文静态交错（%%）

原版 Legado [AnalyzeByJSoup.kt](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeByJSoup.kt#L68-L140) 与 [AnalyzeByJSonPath.kt](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeByJSonPath.kt#L74-L168) 支持字符串列表交错；此前 Moe 仅目录列表及 JS 局部选择支持，普通文字正文规则不能正确交错。现在仅已取得 HTTP(S) 正文响应、明确同类纯 CSS 文字（text/ownText/textNodes）或 JSONPath 字符串列，复用现有本地交错引擎，首个非空列锚定长度，空列跳过，最多8列、原128KiB输入输出、2048项、6000节点、50000 JSON遍历预算。删除惰性模板活动/资源节点，拒绝混合组合、非文字属性、非字符串和超预算；沿原替换步骤将结果转义为正文文字，不能新增资源标签。非交错、既有 JS、媒体与原地址解析保持原实现；不增加请求、权限或资源。合成测试及实际 Vue Chrome 验证 HTML/JSON 顺序、尾项忽略、字面标记和既有分页/章节请求计数。没有访问真实供应商或账号。


## 在线搜索与发现静态方向（bookList +/-）

固定 Legado [BookList.kt](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/java/io/legado/app/model/webBook/BookList.kt#L89-L147) 先剥离单个方向符再解析书籍列表，按 [SearchBook.kt](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/java/io/legado/app/data/entities/SearchBook.kt#L65-L67) URL 去重后反向。原 Moe 对搜索和发现的带符号列表漏掉有效结果。仅已获取 HTTP(S) 响应中的明确静态 CSS/JSONPath 列表及静态字段复用目录方向校验；+保留源顺序，-在URL去重后反转一次，拒绝带符号的脚本、变量、动作、正则或不明字段，不启用内部data地址。新增静态列表结果跳过自动详情补封面，用户明确点击普通HTTP(S)书籍时继续沿既有地址及权限行为。无前缀、直达详情、搜索备用字段、聚合、特殊源及请求路由保持；不增加权限、请求或资源。合成HTML/JSON与真实Vue搜索及分类检查方向、去重、拒绝脚本、准确请求数和无自动详情，保留原目录正文验收。

## 在线文字正文静态 @all 子集

固定原版 [AnalyzeByJSoup.kt](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeByJSoup.kt#L228-L264) `@all` 返回所选节点 outerHTML；此前 Moe 直接当成节点属性，合成 `article@all` 和 `article p@all` 均为空正文。此阶段只对原有HTTP(S)文字正文响应的明确静态 CSS 选择器 `...@all` 提供纯文字排版子集，不复制原始HTML。惰性模板与既有128KiB输入输出、2048匹配、6000节点、8级选择器预算；递归64层，超限完整拒绝。输出限 p/div/span/br/h1–h4/strong/em/blockquote/ul/ol/li，b/i映射strong/em，删除全部属性及活动/资源/表单/隐藏节点，链接只保留纯文字而不链接，未知标签只保留文字结构。既有正文替换后再次静态白名单，禁止替换引入资源，不改变原 `@html`、脚本、媒体、普通地址和分页规则。不额外发请求、不增加授权、依赖或云资源；不宣称原版任意 outerHTML 兼容。合成单元/章节真实调用和真实 Vue Chrome 阅读验证段落、强调、斜体、字面标记、替换、零额外请求与原有读章流程；无真实供应商或账号。
