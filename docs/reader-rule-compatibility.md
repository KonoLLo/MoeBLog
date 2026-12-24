# 阅读 Sigma 规则实现与兼容验证

## 参考与范围

以阅读 Sigma 的规则模型和通用解析行为为参照，而非某个站点的规则文本。本次比对的原仓库版本：[Luoyacheng/legado-E @ 8b87c5a](https://github.com/Luoyacheng/legado-E/tree/8b87c5aba4df91c39a3a0939a68a1180b9f2ee1c)。

订阅 JSON 仅用于本地导入形态与验收清单，不能成为解析器的特殊分支，也不代表访问第三方内容的授权。测试使用合成 HTML、JSON 和文字，不执行订阅里的未知脚本，不访问真实书源，不放宽既有访问控制、资源上限或清理策略。

## 原版通用语义对照（已验证的子集）

| 原版语义 | MoeBLog 实现 | 回归测试 |
| --- | --- | --- |
| 普通旧版规则对象的 JSON 字符串表示 | 仅解码为静态对象数据，空值视为未配置；不激活动态字符串包装规则 | 合成旧版书源导入与搜索 |
| 静态文本字段获取多匹配结果（普通 CSS / 旧式选择器） | 静态元数据以换行拼接；地址仍使用原单值路径 | 多作者、多简介与两个目录地址 |
| JSON 文本字段返回列表时换行连接 | 静态 JSONPath 元数据列表拼接 | 作者、简介、分类列表 |
| 旧式裸孩子索引（如 `[1]@text`） | 仅静态文本元数据的索引转为等价的 children 路径；不改变显式 CSS 地址或脚本规则 | 根元素、嵌套、排除和逆序 |
| `textNodes` 提取各直接文本节点并过滤空白 | 每个直接文本节点先去除首尾空白、忽略空节点，保留换行分隔 | 带嵌套元素的合成文字 |
| `ownText` 仅直接文字并整理空白 | 不引入子元素文字 | 合成文字与空白 |
| JSON 根数组正文 | 对已获得的静态原始 JSON 字符串/数值数组按文本段落读取，始终转义、不作资源地址 | 根数组正文与普通文字标记 |
| 发现文本分隔符与普通 URL 分类类型 | 支持换行与顶层 `&&`，保护 URL 参数和结构化选项文本；仅普通 URL 类型可导航 | 混合分隔、JSON 说明/按钮不作链接 |
| 普通正文净化的 `##正则` 省略替换值即删除 | 在既有正文替换阶段支持 | 只删除指定合成标记 |
| Java 常用前置正则标志 `(?i)`、`(?m)`、`(?s)` | 仅在已有普通正文替换路径映射为对应 JS 正则标志，未实现的标志保持原文 | 大小写、多行、跨行与首次匹配 |
| `##正则##替换###` 取首个匹配片段并替换 | 限定为已下载普通正文的文本操作，不改变 URL 规则 | 合成编号与无匹配情况 |
| `||` / `&&` 常规组合及目录方向 | 用合成数据固定现有正确行为 | 备选结果、合并列表、正倒序 |
| 章节分页必须识别后一章边界 | 保留资源上限和边界，未完成目录显式提示；不会把不完整的正文当作成功 | 多页内容、目录截断、目录重试 |

原版对照文件：

- [SearchRule.kt（规则对象反序列化）](https://github.com/Luoyacheng/legado-E/blob/8b87c5aba4df91c39a3a0939a68a1180b9f2ee1c/app/src/main/java/io/legado/app/data/entities/rule/SearchRule.kt)
- [AnalyzeByJSoup.kt](https://github.com/Luoyacheng/legado-E/blob/8b87c5aba4df91c39a3a0939a68a1180b9f2ee1c/app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeByJSoup.kt)
- [AnalyzeByJSonPath.kt](https://github.com/Luoyacheng/legado-E/blob/8b87c5aba4df91c39a3a0939a68a1180b9f2ee1c/app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeByJSonPath.kt)
- [BookSourceExtensions.kt（发现分类格式）](https://github.com/Luoyacheng/legado-E/blob/8b87c5aba4df91c39a3a0939a68a1180b9f2ee1c/app/src/main/java/io/legado/app/help/source/BookSourceExtensions.kt)
- [AnalyzeRule.kt](https://github.com/Luoyacheng/legado-E/blob/8b87c5aba4df91c39a3a0939a68a1180b9f2ee1c/app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeRule.kt)

## JS 数据返回与上下文（分开验收）

已用固定的合成沙箱返回值验证宿主规则适配：独立表达式复用既有受限 JSON 行上下文，后置规则显式返回空值时不再恢复原始选择器结果，数组与标量转换保持现有路径。没有更改沙箱权限、网络桥、资源预算或实际脚本执行方式。

`npm run test:book` 中的 JS 适配测试只接收固定测试返回值，不运行书源脚本，不能当作实际浏览器沙箱验证。另备有 [纯合成浏览器测试页](../scripts/fixtures/js-rule-fixture.html) 及 [测试脚本](../scripts/fixtures/js-rule-fixture.ts)，仅用于本机开发环境（开发者可将其分别放入 web 与 web/src 目录，通过既有 Vite 开发服务运行；网络回调固定拒绝，不使用真实书源）。当前自动测试环境的浏览器未能连接本机测试页，未获得实际执行结果。这两个文件不在生产页面入口中。

另有 `scripts/book-js-runtime.test.cjs`：直接使用仓库内原运行器代码，在本地独立 V8 测试上下文中执行固定的合成表达式、返回值、JSON 行、纯函数和变量作用域案例。仅模拟消息传递和必要的文本编码标准接口，没有输入任意规则的入口、网络或生产数据。此测试不是浏览器隔离安全审计，也不能代替浏览器中的 iframe/Worker 全链路验证。当前 10 项运行器合成测试通过。

## 尚未声明等价

复杂混合运算符优先级、完整 XPath 和 JsonPath 方言、Java 与 JavaScript 正则差异、复杂动态脚本、原生运行时功能以及扩展资源处理未完成逐项等价性验证。对于这些情况，不应因为结构导入成功而标记整条规则兼容，或以站点定制补丁掩盖规则缺口。

## 验证方法

- `npm run test:book`：实际解析入口，合成响应，网络完全被禁用。
- `node scripts/book-source-profile.cjs <本地 JSON> [结果.csv]`：只检查结构，逐行标记规则是否配置，未运行规则。
- `MOE_BOOK_IMPORT_FIXTURE=<本地 JSON> npm run test:integration`：隔离 SQLite 中的真实导入接口测试。
- `node scripts/book-static-acceptance.cjs <本地 JSON> <结果.csv>`：调用纯静态分类解析器，识别分类、规则结构及动态脚本语法（不执行脚本、不请求书站）。导出含书源名称，供文件所有者本机核对；所有无真实响应的项目明确标记未实测。

旧版分类 JSON 末尾逗号仅在字符串之外规范化，再按 JSON 数据解析。另补充 Jsoup 的字面文本选择器 `:contains(...)`，在既有已取得的惰性文档上进行纯文本匹配；支持标准 CSS 的组合、兄弟选择器及否定，清理临时匹配属性。不新建网络、脚本或授权能力。

后台小说源面板提供本次标签会话的链路诊断摘要；每个书源、每个阶段最多保留最新的固定状态、耗时和时间。手动刷新/导出不发起新的书源请求，不包含 URL、关键词、脚本或响应正文。

逐源验收证据：书源导入结果可导出行号、源 ID、导入状态与时间（重复导入不覆盖原源，不能算新版本通过）。本机诊断摘要可另行导出。 `node scripts/book-acceptance.cjs profile.csv book-import-mapping.csv book-diagnostics.csv evidence.csv` 只连接三份本地 CSV，拒绝未知标签，忽略导入之前的旧诊断，区分没有配置和没有实际记录。即使每个阶段出现正常记录，也只是已观察到结果，仍须人工核对书名、目录顺序、正文完整性等正确性。没有自动向任意书源发请求的功能。

真实端到端验收需有权使用的响应样本或合法可控测试环境，分别验证发现、搜索、详情、目录和正文；不存在的规则与受访问限制的来源单独标记。不能保证第三方响应、可用性或内容授权。
