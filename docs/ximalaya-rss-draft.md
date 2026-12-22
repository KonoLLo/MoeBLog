# 喜马拉雅公开播客 RSS 适配器（未启用草稿）

这个独立模块没有挂入 `src/index.ts`，没有将音源添加到默认目录、后台或生产配置。它只能覆盖创作者主动通过官方 RSS 发布的公开节目，不是喜马拉雅全站搜索/会员听书接口。**当前没有真实音频播放验收，不可作为已经可用的正式音源安装。**

官方依据：

- 喜马拉雅创作中心的 RSS 输出说明：https://www.ximalaya.com/helper/questionPage?questionId=108
- Apple 公开播客分发规则（公开 RSS 免费节目、订阅音频/私有 feed 独立）：https://podcasters.apple.com/support/5108-how-apple-podcasts-distributes-your-shows-to-listeners
- Apple Search API 只用于发现 RSS，不使用 Apple 试听音频或推广图片：https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/

## 接口约定（仅供未来验收时挂载）

独立 Hono router `src/modules/ximalayaRss.ts`：

- GET `/search?q=书名`：Apple 官方公开 podcast 目录，只有明确 0 价格且 feed 为 `https://www.ximalaya.com/album/<数字>.xml` 才出现在结果。保留作者、节目、Apple 播客和喜马拉雅来源链接。不使用 Apple 预览或图片。
- GET `/album/:appleId`：只凭公开 Apple 目录 ID 查询并核对官方 RSS，不接受任意 feed URL。返回 `albumItem/musicList/total/isEnd`，章节只返回元数据，不批量下发音频地址。章节 ID/作者/源链接可接现有听书记录。
- GET `/media/:appleId/:trackId`：按当前已确认公开 RSS 中的章号取得 publisher enclosure，并原样返回播放器可用的 URL。客户端遵循原始公开 enclosure 的跳转，不抽取或替换其中的 CDN URL；Worker 不获取、不转发、不缓存任何音频。上游不能播放则提示并可跳转原发布页，不能自动绕过 403 或限流。

公开 RSS 也要逐章验证：不接受 block/explicit 标记、付费/会员/预览等提示，不接受 trailer/非完整节目、未知或不合法 audio MIME、无公开 enclosure 或可疑跳转。严格限制官方 origin、路径、album/track ID、查询项及嵌套 CDN 目的地。不接触登录、订阅、App 私有 API/凭据、任何 DRM 内容。只缓存短期、限量的目录元数据在 isolate 内，不存音频；429 遵守 Retry-After，不重试拒绝或超时。Apple 搜索仅用于发现；发布者拥有节目权利，须保留归属和链接。

## 真实验收与边界

- 2026-12-22：Apple 公共目录返回明确免费《红楼梦》官方 RSS（专辑89472050），正常 GET XML；490章、解压后约688KB，离线全量解析可以提取有效公开 enclosure，但该大小不适合直接假定符合免费 Worker 10ms CPU。草稿在线限制 128KiB、80章，不声称支持超大型专辑。
- 另一《我读你听·三国演义》官方 RSS（专辑101498602）正常 GET XML，13章、约19KB，离线解析成功并验证公开原 enclosure。
- 两个样本的原始 `jt.ximalaya.com` enclosure 指向官方 `podcast.xmcdn.com`。第一个 HEAD 403；第二个按原始 URL 进行一次普通短 Range 请求，经正常跳转后 CDN 超时，无可解码音频字节。没有改变凭据、URL、网络路线或重复被拒请求。故仅目录能力已验证，**真实播放未验证**。
- Apple lookup 路径按官方公开接口设计，当前只做合成回归，没有对真实 lookup 再次发请求。草稿没有生产部署，真实 Cloudflare Free CPU 限额尚未验收。
- 若未来验证成功，再按实际播放器入口检查开始播放、拖动位置、正常结束，确认合法公开免费内容，并由维护者明确启用。未知域名/字段/大型目录先报不可用，不能扩大范围来制造通过。

本地测试：`node --test tests/ximalaya-rss-draft.test.mjs`，拦截全部出站请求，不接触真实媒体。
