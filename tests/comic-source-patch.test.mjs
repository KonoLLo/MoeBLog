import assert from 'node:assert/strict'
import { test } from 'node:test'
import { patchComicSourceScript } from '../src/modules/comic/sourcePatch.ts'
import { isImageLikeUrl, looksLikeChallengeHtml } from '../src/modules/proxy/guards.ts'

const WEBTOON_SAMPLE = `// WEBTOON 繁體中文
const UA = 'Mozilla/5.0'
const REFERER = 'https://www.webtoons.com/'
// 图片域名 webtoon-phinf.pstatic.net 不带 Referer 会返回 403，
const PAGE_SIZE = 12

function parseDetail(html) {
  const doc = new HtmlDocument(html)
  const coverImg = doc.querySelector('.detail_header .thmb img')
  const cover =
    (coverImg ? absUrl(coverImg.attributes.src) : '') ||
    metaContent(doc, 'meta[property="og:image"]') ||
    ''
  return { cover }
}

async function fetchDoc(url) {
  const res = await network.get(url)
  const body = res.body
  if (body.length < 8000 && /停止响应|停止回應|无法显示此网页|無法顯示此網頁/.test(body)) {
    throw new Error('WEBTOON 当前出口被地区限制，请通过 MoeBLog 的 Cloudflare 代理访问')
  }
  return new HtmlDocument(body)
}

async function loadPagedList(base, p, size) {
  let entry = cacheGet(base)
  let comics = []
  if (!entry) {
    const doc = await fetchDoc(base)
    comics = parseList(doc)
    entry = { at: Date.now(), comics: comics }
    cacheSet(url, entry)
  }
  const step = size || PAGE_SIZE
  return { comics: entry.comics, step }
}

const source = {
  comic: {
    onImageLoad: (url, comicId, epId) => ({
      headers: { Referer: REFERER },
    }),

    onThumbnailLoad: (url) => ({
      headers: { Referer: REFERER },
    }),
  },
}
`

test('WEBTOON 源脚本补丁：封面优先 og:image、排除装饰横条', () => {
  const patched = patchComicSourceScript(WEBTOON_SAMPLE)
  assert.match(patched, /metaContent\(doc, 'meta\[property="og:image"\]'\)/)
  assert.match(patched, /ogCover/)
  assert.match(patched, /-cha\\\.\(\?:png\|jpe\?g\|webp\)/)
  assert.match(patched, /replace\(\/\\\?type=crop\\d\+_\\d\+/)
  assert.equal(patched.includes('detail_header .thmb img'), true)
})

test('WEBTOON 源脚本补丁：挑战页识别、空列表不缓存、图片请求头与主机注释', () => {
  const patched = patchComicSourceScript(WEBTOON_SAMPLE)
  assert.match(patched, /WEBTOON 请求被限流或拦截/)
  assert.match(patched, /WEBTOON 列表为空/)
  assert.match(patched, /'User-Agent': UA/)
  assert.match(patched, /Accept: 'image\/avif/)
  assert.match(patched, /swebtoon-phinf\.pstatic\.net/)
  assert.equal(patched.includes("entry = { at: Date.now(), comics: comics }"), true)
  assert.equal(
    /if \(!comics\.length\) \{\s+if \(p > 1\) return \{ comics: \[\], maxPage: p \}\s+throw new Error\('WEBTOON 列表为空/.test(
      patched,
    ),
    true,
  )
})

test('源脚本补丁幂等，非 WEBTOON 脚本原样返回', () => {
  const once = patchComicSourceScript(WEBTOON_SAMPLE)
  assert.equal(patchComicSourceScript(once), once)
  const other = 'function parseDetail() { return 1 }'
  assert.equal(patchComicSourceScript(other), other)
  assert.equal(patchComicSourceScript(''), '')
})

test('图片形态地址识别', () => {
  assert.equal(isImageLikeUrl('https://swebtoon-phinf.pstatic.net/a/0TW/x_IMG.jpg?type=w640'), true)
  assert.equal(isImageLikeUrl('https://swebtoon-phinf.pstatic.net/a/0TW/x_IMG.webp'), true)
  assert.equal(isImageLikeUrl('https://swebtoon-phinf.pstatic.net/a/0TW/x_IMG.PNG?x=1'), true)
  assert.equal(isImageLikeUrl('https://www.webtoons.com/zh-hant/episode/list?x=a.jpg'), false)
  assert.equal(isImageLikeUrl('https://www.webtoons.com/zh-hant/episode/list'), false)
  assert.equal(isImageLikeUrl('not a url .png'), true)
})

const enc = (text) => new TextEncoder().encode(text).buffer

test('盾页/限流页识别：正常页面不误判', () => {
  const normal = `<!doctype html><html><head><title>WEBTOON 繁體中文</title></head><body>${'<div class="card">正常内容</div>'.repeat(200)}<script src="https://cdn.example/challenge-platform/scripts/jsd/main.js"></script></body></html>`
  assert.equal(looksLikeChallengeHtml(enc(normal), 'text/html; charset=utf-8'), false)
  assert.equal(looksLikeChallengeHtml(enc('x'.repeat(5000)), 'image/jpeg'), false)
})

test('盾页/限流页识别：挑战标题、CF 标记、短错误页与空页', () => {
  assert.equal(looksLikeChallengeHtml(enc(''), 'text/html'), true)
  assert.equal(looksLikeChallengeHtml(enc('<html>tiny</html>'), 'text/html'), true)
  assert.equal(
    looksLikeChallengeHtml(
      enc(`<!doctype html><html><head><title>Just a moment...</title></head><body>${'x'.repeat(5000)}</body></html>`),
      'text/html',
    ),
    true,
  )
  assert.equal(
    looksLikeChallengeHtml(
      enc(`<!doctype html><html><head><title>429 Too Many Requests</title></head><body>${'x'.repeat(5000)}</body></html>`),
      'text/html',
    ),
    true,
  )
  assert.equal(
    looksLikeChallengeHtml(
      enc(`<html><head><title>WEBTOON</title></head><body>${'<div>blocked</div>'.repeat(20)}Too Many Requests</body></html>`),
      'text/html; charset=utf-8',
    ),
    true,
  )
  assert.equal(
    looksLikeChallengeHtml(
      enc(`<html><head><title>WEBTOON</title></head><body>${'<div>blocked</div>'.repeat(20)}You have been blocked</body></html>`),
      'text/html',
    ),
    true,
  )
  assert.equal(
    looksLikeChallengeHtml(
      enc(`<html><body>${'x'.repeat(5000)}<script>__cf_chl_opt</script></body></html>`),
      'text/html',
    ),
    true,
  )
  assert.equal(
    looksLikeChallengeHtml(
      enc(`<html><head><title>WEBTOON</title></head><body>${'x'.repeat(25000)}challenge-platform</body></html>`),
      'text/html',
    ),
    false,
  )
})

test('GoDa 源脚本补丁：详情页回退读取 bookmarkData 的 data-mid', () => {
  const sample = `class Goda extends ComicSource {
  comic = {
    loadInfo: async (id) => {
      const mangaEl = document.querySelector("#mangachapters");
      const mangaId = mangaEl && mangaEl.attributes ? mangaEl.attributes["data-mid"] : null;
      if (!mangaId) {
        throw "无法获取漫画ID";
      }
      return mangaId;
    }
  }
}`
  const patched = patchComicSourceScript(sample)
  assert.match(patched, /#bookmarkData\[data-mid\]/)
  assert.match(patched, /document\.querySelector\("\[data-mid\]"\)/)
  assert.equal(patchComicSourceScript(patched), patched)
})
