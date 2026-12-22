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
