# 阅读 Sigma 通用解析引擎重构

参考固定版本： [Luoyacheng/legado-E 8b87c5a](https://github.com/Luoyacheng/legado-E/tree/8b87c5aba4df91c39a3a0939a68a1180b9f2ee1c)。MoeBLog 已上线基线为 `5aba2ec280101b64b111dd6d5128d31561c24fe6`（115 自动测试、21 隔离 Worker 测试通过），在独立分支完成重构。不把上传的书源 JSON 纳入仓库。

## 原版行为规范（重构依据）

| 模块 / 原版位置 | 应对照的行为 | 已有证据及待办 |
|---|---|---|
| RuleAnalyzer.splitRule | 分辨顶层组合符，括号、引号与转义中的符号保留；原版按首次有效分隔符处理 | 单一种类组合先统一；混合优先级需单独验证，不猜测 |
| AnalyzeByJSoup.getElements / getStringList / getString0 | 列表保留顺序；文字合并为换行；URL取单值；CSS/旧式路径、索引、文字选择器 | 已验证常用静态行为；复杂 Jsoup 方言待补 |
| AnalyzeByJSonPath.getList / getStringList | JSON 列表按顺序合并；交错 `%%` 丢弃空列后选择首列长度；保留零/布尔值 | 当前部分路径已支持；更多纯数据路径待补 |
| AnalyzeByXPath.getElements / getStringList | 节点、标量与组合；交错同样跳过空列 | 使用原生浏览器 XPath 的受限子集；真实浏览器差分尚未验证 |
| AnalyzeRule.SourceRule / replaceRegex | 各模式、阶段顺序及正则替换；首次匹配提取不是全局替换 | 常用替换测试已有，完整 Java 正则及复杂组合待核对 |
| BookSourceExtensions.exploreKinds | 数据格式的分类定义、静态地址、动态分类输出与不可导航类型 | 92 个源中 70 个分类标签静态解析；6 个整段动态分类未执行，16 个未配置或禁用 |
| AnalyzeRule JS / RuleData | 仅普通数据输入输出、类型与变量作用域作差分；浏览器隔离限制独立维护 | 不移植原生权限、账号、外部进程或请求能力；不执行订阅未知脚本 |

## 七阶段交付

1. 固定版本与以上行为规范，保留上线基线。
2. 统一纯规则分词和组合执行；旧路径在未核实混合规则时保留。
3. 把已验证的静态选择器语义接入统一数据层。
4. 比对安全隔离内的纯 JS 数据转换、变量和上下文（不扩展权限）。
5. 分阶段迁移发现、搜索、详情、目录、正文与分页的入口；保留原安全边界、请求及缓存策略。
6. 对照原版行为测试；使用合成和有权使用的真实响应逐源验证，不将静态导入、语法、匹配空样本算作端到端通过。
7. 全量回归、合并和上线验证。任一项未验证如实列出。

参考入口和大部分组合行为以原版源码推导的独立期望为准；另对原版固定依赖进行独立 JVM 差分。它不是运行原 Android 客户端的全量差分。外部书站可用性不能由本地解析器测试保证。

## 当前独立模块和迁移进展

- `sigmaRuleCore.ts`：顶层规则边界、单类组合和交错运算，序列回退短路；未验证的混合组合保留原路径。既有书目空列恢复的同源、静态字段、内容和分页保护仍在原调用层。
- `sigmaStaticResolver.ts`、`sigmaTextRules.ts`：原有普通 CSS/旧式路径、XPath、JSONPath、文本提取与净化从业务函数分离。新增静态 Jsoup 文本字段按已验证的交错语义返回各匹配；普通静态 JSON 文本可处理有限深度的字面量 AND/OR 过滤器（不对 URL/list 或 JS 沙箱选择器打开新能力）。
- `sigmaRuleContext.ts`：内存源/书/章节变量分离、独立列表行、类型化纯数据；超预算元素树明确失败，不悄悄截断。现有网络桥与 iframe/Worker 限制保持不变。
- 原运行器只增加纯章节标题数字转换及已有公开 source key 的别名；没有新增请求、账号、存储、执行、验证码或访问权限。新增纯文本 `java.t2s`，采用上游同版本 0.2.17 的 Apache-2.0 基础字典（9978 条），不新增请求权限；Sigma 应用层排除词、简转繁和真实脚本运行仍未验收。
- `sigmaPage.ts`：统一处理已获得的 HTML、JSON、内部数据与损坏 JSON。搜索和分类仍走原请求流程；延续详情/正文已有回退策略，目录分页解析失败或空的中间页返回不完整警告，保留已经验证的目录行，不继续请求。

测试仅使用固定合成 HTML/JSON 与上传书源定义作为静态数据。原 Android 运行时及具备合法授权的真实响应未提供，因此还不能声称全量等价或源端到端通过。

静态规则补充：以 [Jsoup selector 官方文档](https://jsoup.org/apidocs/org/jsoup/select/Selector) 的兄弟元素零基索引语义为准，普通文字元数据中的 `:eq(n)`、`:lt(n)` 和 `:gt(n)` 转为等价 CSS 兄弟索引。保持普通地址、目录列表及动态规则的原路径；不会因文字选择器修复而扩大请求范围。


## 原版固定依赖的实际差分

使用 Sigma 锁定的 Jsoup 1.16.2 和 Jayway JSONPath 2.10.0，在独立 JVM 内仅用合成 HTML/JSON 跑参考依赖，与新引擎输出逐项比较。脚本要求明确提供匹配固定摘要的本地官方依赖，不自动下载或调用任何书源。

- `MOE_JSOUP_REFERENCE_JAR=/path/to/jsoup-1.16.2.jar node scripts/sigma-jsoup-diff.cjs`：10/10。覆盖文字筛选、否定、兄弟选择、兄弟序号、直接文本、预格式文本及普通空白处理。
- `MOE_JSONPATH_REFERENCE_DIR=/path/to/verified-jars node scripts/sigma-jsonpath-diff.cjs`：14/14。覆盖字段、零、false、负索引、并集、切片、通配、递归、引号内点及运算符、字面过滤、布尔组合和缺失字段。此差分的组合谓词仅在显式普通数据选项下开启，原受限或私有投影路径不启用。

全部 92 条用户提供的书源定义在隔离导入和静态复验中与之前的 70 个源/1173 分类标签结果一致；动态脚本不实际执行，不将定义解析视为真实书目响应的通过。繁转简应用层排除词、简转繁、复杂 XPath/正则和完整混合表达式仍待补齐。主线在验证分支完成端到端验收之前不替换。

- `MOE_T2S_REFERENCE_JAR=/path/to/quick-transfer-core-0.2.17.jar node scripts/sigma-t2s-diff.cjs`：14/14。对照上游文档列出的 Maven Central 同版本库基础字典；没有宣称与 Sigma Android 应用的额外排除词策略完全等价。字典来源、摘要和许可在 `public/workers/licenses/`。
- `node scripts/sigma-regex-diff.cjs`：12/12。普通正文清理新增 Java 替换语义（完整匹配 `$0`、命名分组 `${name}`、按有效分组解析数字、反斜杠转义）。对照 JVM `Pattern` 的同一合成样本；URL、动态规则以及不支持的 Java 正则句法仍走原路径，不宣称完整 Java 正则等价。

## 混合组合与 XPath 边界

- 普通 JSON 文本元数据按原版 `RuleAnalyzer` / `AnalyzeByJSonPath.getString` 的首个顶层运算符分组，再递归处理子组。`a&&b||c&&d` 不再在 `b` 命中后漏掉 `d`。仅静态 JSON 文本使用共享预算的新树；不改变地址、书目/目录列表、动态规则、私有投影或网络路径。Jsoup 的混合规则组并非同一递归实现，未套用这一规则。
- `MOE_XPATH_REFERENCE_DIR=/path/to/verified-jars node scripts/sigma-xpath-reference.cjs`：使用同版本 JsoupXpath 2.5.3、Jsoup 1.16.2 和锁定摘要的依赖，对照标准 JVM XPath。13 项中 9 项一致，4 项有实际差异：并集顺序、括号后全局索引、`string()` 函数和元素结果序列化。这个实验不是浏览器结果，也不证明网站现有 XPath 已兼容全部规则。当前浏览器无法访问隔离的本地测试页，故保留既有 XPath 运行路径，记录差异等待实际浏览器复验，而不直接修改地址或目录选择能力。

### XPath 纯文本兼容补强

- `MOE_XPATH_REFERENCE_DIR=/path/to/verified-jars node scripts/sigma-xpath-union-diff.cjs`：6/6。用原版 JsoupXpath 的并集合并输出，对照独立标准 JVM XPath 的各操作数，再由新纯文本合并器按操作数顺序组合；包含重复节点、重复值、引号里的管道及空操作数。普通文本元数据路径和混合组短路已加入测试，未改动地址、目录列表、JS 选择器或网络权限。实际浏览器 XPath 仍待复验。
- 普通纯文字正文的静态 XPath 元素结果可以保留段落/强调等排版，但继续使用项目已有的无属性、无资源、无活动内容的文字排版边界；替换后再次净化。取 URL、媒体、列表和脚本仍走原路径。合成接口测试覆盖段落、去掉图片/链接属性/脚本；没有直接复制原版元素 HTML。
- 原版依赖在合成测试中不支持的全局括号索引和 `string()` 函数，不主动移除项目既有标准浏览器 XPath 行为。它们是兼容差异而非必然需要禁用的功能。浏览器真实验证和92源真实验收依旧未完成。

### JS 运行器的纯文字兼容

- `MOE_JSOUP_REFERENCE_JAR=/path/to/jsoup-1.16.2.jar node scripts/sigma-jsoup-dynamic-text-diff.cjs`：11/11。固定合成节点对照原版 Jsoup 的 `Element.text()`、`ownText()`、`Elements.text()`；修复行内文字被插空格、块级/换行边界、预格式文本及节点列表错误返回 HTML。现有序列化节点与文字预算不放宽，未知动态书源未执行。
- 新增本地纯选择器与固定 JS 表达式的组合测试：JSON 查询保留零，HTML 节点列表正确返回文字。仅使用进程内数据和原有选择器回包接口，无外部网络、私有数据、书源脚本或浏览器安全验证，不增加任何脚本能力。

### 特殊标题选择器与非标准规则

- `MOE_JSOUP_REFERENCE_JAR=/path/to/jsoup-1.16.2.jar node scripts/sigma-title-matches-diff.cjs`：4/4。普通章节标题的静态 `:matches(文字[0-9]+文字)@text` / `\\d+` 使用有界数字匹配，不执行任意用户正则；支持原版常用数字标题规则，仅对已经取得的第一章页面元数据进行文本检查。多项命中时不覆盖目录标题，不改变正文、URL或JS选择器。
- 对照实际 Jsoup 1.16.2，`:regex(...)` 直接抛选择器解析错误。样本中涉及该写法的配置标注为非标准规则，未通过定制场站规则或添加任意正则执行来伪造兼容。

- `node scripts/sigma-browser-fixture.cjs /path/to/new/Sigma-browser-fixture.html` 生成独立浏览器测试页：直接捆绑现有解析器及沙箱 HTML，使用固定合成文档和纯表达式；不包含92源数据、账号或真实来源地址。CSP 禁止网络连接。实际浏览器结果需通过获授权的隔离本机 HTTP 测试页验证，不使用任意代码/其他页面绕过浏览器限制。

## 真机隔离浏览器验证（2026-12-24）

以新引擎生成的 `Sigma-browser-fixture.html`（261348 bytes，SHA-256 `5039c24f2e68ebb8c44d6a6cc2fee50b5d95104100a8ef45cc100b3916bd7dcc`）在获授权的 Windows Chrome 中通过本机独立 HTTP 测试页运行。实际页面显示 **17 passed / 0 failed**：8 个原生 XPath 操作、并集顺序和重复项、混合组合、纯文本元素排版、数字标题，以及5个 JS 沙箱纯表达式/数字/繁简/动态元素/本地选择器用例。测试结束后临时服务已停止。无任何生产访问、真实书站请求或上传脚本执行。

测试版本：`798ad2c8fceeef04404f77b71418a669a4aca6de`；144项自动测试、21项隔离集成测试通过。92源离线配置分组（只统计搜索、详情、目录、正文定义）：41个静态规则完整，43个含动态步骤且无记录缺项，8个至少一处规则缺项或不完整。92个导入通过，实际阅读通过数仍未核实；必须以授权来源响应/测试环境做逐源链路验收后才能替换主线。

### 首个用户提供书源定义的隔离流程验证

选取用户提供文件的第71条静态配置（原始分类定义15项成功解析）。使用其原有分类/搜索/详情/目录/正文选择规则，替换所有请求地址为本地测试占位地址，不带任何原请求头或源站内容，提供独立合成 HTML 响应。分类、搜索、详情、目录、正文五个阶段均通过，测试仅命中5个内存响应、外部网络请求为0。该测试验证对应规则能处理预期结构，**不证明真实来源可用或内容准确**，不能计入92源真实阅读通过数。

复现：`MOE_BOOK_IMPORT_FIXTURE=/path/to/authorized-source-definitions.json MOE_BOOK_SAMPLE_INDEX=71 node scripts/book-provided-static-fixture.cjs`。测试中的合成页面是验收数据，不是运行时兼容补丁；未保存任何用户配置、原始地址或内容。
