# 通用 Web 阅读个人账户认证：隔离可运行原型

目标是验证 **通用** 阅读器的账号模块结构，不适配某一个供应商，也不把模拟状态描述成任何真实平台登录。当前正式 Worker 入口、D1/KV schema、公开搜索/书源、代理、前台阅读页面和后台配置均未变更；无新资源、依赖、部署或真实账号。原型仅位于 tests/fixtures/provider-account，现有 auth integration 入口导入，生产 esbuild 模块图断言不存在此目录。

## 可以实证的生命周期

- 真实 Workerd 接受正常本地管理员登录（使用既有登录入口及 requireAdmin，仅作为进入测试的门）。现有管理员会话本身只有过期时间、全站 epoch 与签名，没有独立读者身份；不能拿它当作本人身份。
- 测试 Worker 创建独立、随机、HttpOnly/SameSite 会话 Cookie 与短时一次性确认状态；确认页面显式点击“同意合成阅读授权”后，调用固定、独立的本地 fake provider service binding，而非根据书源参数发请求。无 WebView、账号密码搬运、第三方 Cookie、私人凭据或设备模拟。
- Provider adapter 的三个正常职责为 authorize（授权结果和固定测试 scope/subject）、verify（服务端确认当前授权与过期时间）、revoke（退出撤销）。测试授权结果始终留在服务端短时内存，只给前台 boolean 状态或原创合成正文；不返回授权凭据。不持久化，单独模拟时钟可验证过期。
- 受限阅读示例仅一篇原创合成文本，管理员门与独立测试浏览器授权都成立才可阅读；第二浏览器即使通过相同管理员门，也不会自动获得第一次浏览器的阅读权限。显式退出撤销 provider grant 并清除独立浏览器会话。公开来源列表仍走原有本地生产接口，且不需要上述测试授权。
- 测试边界：只接受 loopback host、同源 POST、固定测试 service binding，所有其它出站拒绝；无真实业务源/登录协议、付费内容或 DRM。浏览器仅通过原型页面的正常表单和真实 ChromeDriver 点击操作，使用现有免费 CI 预装 Chrome，无下载浏览器和新 workflow。真实 Workerd 测试在本地运行；本地浏览器若不存在则跳过浏览器部分，CI 强制执行。

## 产品集成前的独立设计门槛

通用生产 reader identity 必须先独立设计：独立、可撤销、按人/设备会话而非管理员能力，按用户绑定 provider account、scope、期限、授权来源；管理员不能将某个私人授权隐式授权给所有访客。服务端应只与明确审核、供应商正式提供的授权协议通信，adapter 的能力/目的/固定域必须显式配置，确认授权/取消/失败状态，并对每次受限阅读核对作用域；不把 Web 登录按钮或非空配置视为登录成功。正式 provider adapter、token/callback 处理、撤销/会话与多用户隔离、实际供应商权限、存储/免费额度与隐私策略都是后续独立审查工作，本原型不部署、不引入真实 provider 接口或永久凭据。普通合法公开阅读与真正需要本人认证的阅读应清楚分离。

运行：`node --test tests/auth-hardening.integration.mjs tests/upstream-credentials.integration.mjs`；如本机已有 Chrome/ChromeDriver，可明确设置 `MOE_ACCOUNT_CHROME=1` 重复本地浏览器原型。此原型绝不访问光遇、轻小说文库或其他真实源，不能证明任何具体平台登录恢复。

## 独立候选核心（尚未启用）

`src/lib/readerAccount.ts` 是生产可审查但尚未被生产入口 import 的纯状态模块。类型明确包含外部可信身份服务已经确认的 reader/session ID 与会话截止时间、预先审核的 provider ID、source ID、仅正文作用域及 adapter 管理的内部不透明 grant reference。没有账号、密码、Cookie、Token 值、URL、任意方法/请求或运行规则字段。模块本身不执行任何适配器、存储或 I/O，不自创真实身份，也不将管理权限转化为个人主体。

生命周期显式 pending→confirming（调用者必须先原子提交一次性状态）→granted→verified→ended；授权结果与校验结果必须对应完全相同的 provider/source/reader/session/scope、外部主体、内部授权引用和期限。时间由可信服务提供，截止时间受读者会话及明确策略约束，只有已验证记录且验证尚新鲜时可授权阅读。验证失败必须停止阅读并提交结束状态，退出先使本地状态结束，再由真实适配器撤销，不在状态机做 I/O。状态对象复制并冻结保留必要元数据，不能把 Core 返回的引用当可向前台公开凭据。真实集成仍需每次操作可靠读取可信身份、选用预先审核 adapter、原子状态提交/并发恢复、真正逐人权限以及官方授权和撤销协议。

原测试 Worker 现在实际调用这些纯函数；假 adapter 仅在 tests/fixtures 中，真实 Workerd 与两 Chrome 浏览器原型不变。独立单测覆盖绑定不一致、错 scope、确认重放、过期、验证新鲜度、撤销状态及无关数据不保留。尚无生产路由、账号存储、供应商适配或动态表单运行。

## 独立候选声明式登录表单

参照固定版本 [Legado 官方 JS 帮助：登录](https://github.com/LegadoTeam/legado/blob/330e606c4d57e08adc056ff8ab7a4132c784da9a/app/src/main/assets/web/help/md/jsHelp.md) 的旧版表单数组/JSON 与动态 `rows` 形状，而不是执行 `loginUi(state)` 或 `loginAction` 函数。候选 `src/lib/readerLoginSchema.ts` 仅接受有界 JSON 声明（或可信 adapter 生成的普通数据对象），支持 text/password/label/select/toggle/button、旧行缺 key 时明确合法 name 回退、唯一区分字段 key、有限选项及声明默认值。所有动作必须是审核注册的 opaque ID；不接受 URL、HTML、脚本、未知属性、非空 text/password 预填。暂不实现原版 countdown、任意 JS 动态行、任意状态、原生 WebView、持久化 login 命令、自动副作用或请求头。表单命令只允许审核的非敏感枚举 state、当前字段/通用错误文本和 close；close 自身不代表授权。

候选组件 `web/src/lib/readerLoginForm.ts` 用普通 DOM 安全控件和 textContent 渲染，无 innerHTML、网络、脚本执行或存储。显式事件只给审核调用者 action、已声明选择/开关值与 text/password 是否填写的布尔值；不会导出原值，不保留已关闭或替换步骤输入。这里验证的是通用表单体验和安全动作编排，**不是实际密码验证**；正式审核 provider 才可能设计受控、独立的秘密输入传输/清除路径，必须先确定真实逐人身份、合法官方认证和访问策略。

测试-only fixture 实际使用两个候选模块，旧数组初始化→空输入错误提示→输入自造文字及虚构占位值、切换合法选项及开关→现代 rows 确认→显式执行已有 mock 生命周期→验证、正文、过期、出口与独立第二浏览器隔离。候选不挂载生产，依旧固定本机假服务，原型未处理实际账号、凭据或真实源；未新增路由、生产权限、资源、依赖。生产入口模块图不含候选；正常构建不打包表单和 mock。

### Stage 4 — Single-owner personal reading session candidate (not mounted)

`src/lib/readerSessions.ts` adds a reusable D1-backed identity issuer for a **single-owner** site. The existing real administrator verification is necessary on every private operation, but is not itself a reader session. Explicit opening creates a server-generated opaque 256-bit token; the isolated store contains only its SHA-256 digest, an independent session identifier, the singleton server-created owner ID, the admin epoch, and timestamps. No owner ID or session ID is accepted from the browser. The module can produce the `TrustedReaderIdentity` required by stage 2, but does not call a provider or authorize any third-party publication. If the admin password is shared, this design cannot distinguish different people; it is not a multi-user account system.

- Fixed 30-minute (non-sliding) deadline, up to eight concurrent active sessions per current epoch, bounded expiration cleanup on explicit open (16 rows); no periodic refresh, background jobs, or per-page session writes. Issue uses an atomic D1 batch and compares the captured epoch inside the SQL insert; verification requires another current administrator check and an authoritative matching epoch in the session query. The candidate uses the primary D1 binding directly, not KV or replica/cache reads. Independent exit deletes only that session. The existing administrator logout/password change advances the epoch and invalidates old sessions. If an existing admin logout cannot advance the epoch owing to a database outage, server-wide revocation is **not** guaranteed by the unchanged existing handler; the cleared admin cookie blocks that browser and candidates have a fixed deadline. Database exceptions propagate to the caller, which must deny private reading and never report successful server revocation when deletion fails. The existing auth implementation is unchanged.
- Production cookie policy metadata: `__Secure-moe_reader`, Secure, HttpOnly, SameSite=Strict, host-only (omit Domain), Path `/api/reader-private`. Cookie issuance is outside the store, never JSON, URL, or logging. The fixture uses a separate test cookie with Secure disabled **only** on fixed HTTP loopback. A future mounted handler must enforce same-origin mutations and `Cache-Control: private,no-store`; never route personal content through publicly signed proxies, public cache, or ordinary source search. Existing public reading remains unchanged. No real provider credentials, session copying, device spoofing, or third-party origin traffic.
- `tests/fixtures/reader-session/schema.sql` is a disposable local-only schema, **not** a migration. A dedicated local Workerd fixture calls the unchanged existing admin login/logout/password and public catalog endpoints, with only a synthesized original private chapter. Tests cover explicit independent opening, owner and session identities, stored hash only, normal own-session exit, expiration, current admin epoch transitions, eight-session admission, indexed token lookup, anonymous public catalog, and zero external calls. Neither fixture nor candidate is imported by production; no database migration, production API, visual interface, actual provider, real data, or resources are changed. Rollback is removal of this isolated candidate; activation and production migration would require independent review.

Free-plan estimate (not production measurement): the two primary queries plus unchanged administrator check are a few indexed rows per successful private request (roughly 2–6 including current epoch/auth and session/owner lookups). At a hypothetical 1,000 private reads/day that is approximately 6,000 D1 rows/day before any actual provider operations, against [Cloudflare D1 Free limits](https://developers.cloudflare.com/d1/platform/pricing/) of 5M rows read/day, 100k rows written/day and 5 GB total. Explicit open/exit and bounded cleanup only generate writes; no recurring KV operations, additional Workers, or bindings. Index maintenance and preexisting admin checks also consume quotas; local query plan confirms indexed token lookup, not actual production billing. Worker requests/CPU still count against [Workers Free](https://developers.cloudflare.com/workers/platform/pricing/); assess real private-reading workloads separately before any deployment. No [KV](https://developers.cloudflare.com/kv/platform/pricing/) writes are needed for session revocation.
