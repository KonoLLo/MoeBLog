/**
 * 线上漫画书源脚本保存在数据库里，仓库发版不会改到它。
 * 这里对已入库的 WEBTOON 脚本做两处必要的兼容修正，读取 / 签名时统一套用：
 *  - 详情封面优先用 og:image / twitter:image 海报，别拿装饰性标题横条 -cha.png；
 *  - 限流 / 盾页 / 空列表不写入书源内部 5 分钟列表缓存，避免分区被脏缓存清空。
 */
const WEBTOON_COVER_OLD = `  const coverImg = doc.querySelector('.detail_header .thmb img')
  const cover =
    (coverImg ? absUrl(coverImg.attributes.src) : '') ||
    metaContent(doc, 'meta[property="og:image"]') ||
    ''`

const WEBTOON_COVER_NEW = `  const cleanCover = (u) => absUrl(String(u || '').replace(/\\?type=crop\\d+_\\d+(?:&.*)?$/i, ''))
  const ogCover = cleanCover(metaContent(doc, 'meta[property="og:image"]'))
  const twitterCover = cleanCover(metaContent(doc, 'meta[name="twitter:image"]'))
  const coverImg = doc.querySelector('.detail_header .thmb img')
  const headerCover = coverImg
    ? absUrl(
        coverImg.attributes['data-url'] ||
          coverImg.attributes['data-src'] ||
          coverImg.attributes.src,
      )
    : ''
  const cover =
    ogCover ||
    twitterCover ||
    (/-cha\\.(?:png|jpe?g|webp)(?:\\?|$)/i.test(headerCover) ? '' : headerCover) ||
    ''`

const WEBTOON_FETCH_OLD = `  if (body.length < 8000 && /停止响应|停止回應|无法显示此网页|無法顯示此網頁/.test(body)) {
    throw new Error('WEBTOON 当前出口被地区限制，请通过 MoeBLog 的 Cloudflare 代理访问')
  }
  return new HtmlDocument(body)`

const WEBTOON_FETCH_NEW = `  if (body.length < 8000 && /停止响应|停止回應|无法显示此网页|無法顯示此網頁/.test(body)) {
    throw new Error('WEBTOON 当前出口被地区限制，请通过 MoeBLog 的 Cloudflare 代理访问')
  }
  const head = body.slice(0, 8000)
  if (
    (body.length < 60000 &&
      /<title[^>]*>[^<]*(?:Just a moment|Attention Required|Too Many Requests|Access Denied|請稍候|请稍候|安全验证|安全驗證|429)[^<]*<\\/title>/i.test(
        head,
      )) ||
    (body.length < 8000 &&
      /cf-browser-verification|cf-chl-|__cf_chl_/i.test(head))
  ) {
    throw new Error('WEBTOON 请求被限流或拦截，请稍后重试')
  }
  return new HtmlDocument(body)`

const WEBTOON_LIST_CACHE_OLD = `    entry = { at: Date.now(), comics: comics }
    cacheSet(url, entry)
  }
  const step = size || PAGE_SIZE`

const WEBTOON_LIST_CACHE_NEW = `    if (!comics.length) {
      if (p > 1) return { comics: [], maxPage: p }
      throw new Error('WEBTOON 列表为空，可能被限流，请稍后重试')
    }
    entry = { at: Date.now(), comics: comics }
    cacheSet(url, entry)
  }
  const step = size || PAGE_SIZE`

const WEBTOON_IMAGE_HEADERS_OLD = `    onImageLoad: (url, comicId, epId) => ({
      headers: { Referer: REFERER },
    }),

    onThumbnailLoad: (url) => ({
      headers: { Referer: REFERER },
    }),`

const WEBTOON_IMAGE_HEADERS_NEW = `    onImageLoad: (url, comicId, epId) => ({
      headers: {
        Referer: REFERER,
        'User-Agent': UA,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    }),

    onThumbnailLoad: (url) => ({
      headers: {
        Referer: REFERER,
        'User-Agent': UA,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    }),`

const WEBTOON_HOST_COMMENT_OLD = `// 图片域名 webtoon-phinf.pstatic.net 不带 Referer 会返回 403，`
const WEBTOON_HOST_COMMENT_NEW = `// 图片域名 webtoon-phinf.pstatic.net、swebtoon-phinf.pstatic.net 不带 Referer 会返回 403，`

const GODA_IMAGE_OLD = `  comic = {
    onThumbnailLoad: (url) => {`

const GODA_IMAGE_NEW = `  comic = {
    onImageLoad: (url) => {
      return {
        headers: this.headers
      }
    },
    onThumbnailLoad: (url) => {`

const GODA_ID_OLD = `      const mangaEl = document.querySelector("#mangachapters");
      const mangaId = mangaEl && mangaEl.attributes ? mangaEl.attributes["data-mid"] : null;`

const GODA_ID_NEW = `      const mangaEl = document.querySelector("#mangachapters") ||
        document.querySelector("#bookmarkData[data-mid]") ||
        document.querySelector("[data-mid]");
      const mangaId = mangaEl && mangaEl.attributes ? mangaEl.attributes["data-mid"] : null;`

function replaceOnce(script: string, from: string, to: string): string {
  if (!script.includes(from)) return script
  return script.replace(from, to)
}

export function patchComicSourceScript(script: string): string {
  let src = String(script ?? '')
  // GoDa 阅读图和缩略图共用同一套防盗链请求头（Referer 必须是站内地址），
  // 补上 onImageLoad 让正文图也走 Worker 签名代理，而不是无 Referer 直连拿到占位图。
  if (
    src.includes('class Goda extends ComicSource') &&
    !src.includes('onImageLoad') &&
    src.includes(GODA_IMAGE_OLD)
  ) {
    src = replaceOnce(src, GODA_IMAGE_OLD, GODA_IMAGE_NEW)
  }
  // 部分作品详情页没有 #mangachapters，只有 #bookmarkData[data-mid]，旧脚本会误报“无法获取漫画ID”
  if (src.includes('class Goda extends ComicSource') && src.includes(GODA_ID_OLD)) {
    src = replaceOnce(src, GODA_ID_OLD, GODA_ID_NEW)
  }
  // Baozi's catalog links contain the section and slot, which need not be sequential.
  // Prefer the chapter URL published by the cn.webmota.com redirect (no extra proxy hop).
  if (src.includes('class Baozi extends ComicSource') && src.includes('baoziStandardReadPages') &&
      src.includes('try { first = await load(app); }') && src.includes('let chapters = new Map();')) {
    src = src.replace(/let chapters = new Map\(\);\s*let i = 0;[\s\S]*?(?=let recommend = \[\];)/, String.raw`let chapters = new Map();
      const list = document.querySelectorAll('#chapter-items a[href], #chapters_other_list a[href]');
      const links = list.length ? list : Array.from(document.querySelectorAll('div.comics-chapters a[href]')).reverse();
      for (const link of links) {
        const href = (link.attributes.href || '').replace(/&amp;/g, '&');
        const slot = href.match(/[?&]chapter_slot=(\d+)(?:&|$)/);
        if (!slot) continue;
        const section = href.match(/[?&]section_slot=(\d+)(?:&|$)/)?.[1] || '0';
        const title = (link.querySelector('span') || link).text.trim();
        if (title) chapters.set(section === '0' ? slot[1] : section + '_' + slot[1], title);
      }
      `)
    src = src.replace('let first, start = app;', `let first, start = app;
      if (this.baseUrl === 'https://cn.webmota.com') {
        start = 'https://cn.twbzmg.com/comic/chapter/' + comicId + '/' + section + '_' + chapter + '.html';
        try { first = await load(start); } catch (_) { start = app; }
      }`).replace('try { first = await load(app); }', 'try { if (!first) first = await load(app); }')
  }
  // This version rejects every chart if just one of its twelve parallel requests fails.
  if (src.includes('嗶哩漫畫-排行榜') && src.includes('排行榜未完整加载') && src.includes('this.parseBookList(body)')) {
    src = src.replace(/\{\s*title: "嗶哩漫畫-排行榜",\s*type: "mixed",\s*load: async \(page\) => \{\s*let ranks = (\[[^\]]+\]);[\s\S]*?return \{ data: parts, maxPage: 1 \};\s*\},\s*\}/,
      `...$1.map(r => ({
        title: r.title,
        type: "multiPageComicList",
        load: async page => {
          const body = await this.fetchBody("top-" + r.key + "-" + page, this.baseUrl + "/top/" + r.key + "/" + page + ".html")
          return { comics: this.parseBookList(body) }
        }
      }))`)
  }
  if (!/WEBTOON|webtoons\.com|webtoon-phinf/i.test(src)) return src
  const looksWebtoon =
    src.includes('parseDetail') &&
    (src.includes('detail_header .thmb img') || src.includes('detail_header'))
  if (!looksWebtoon) return src

  let out = src
  out = replaceOnce(out, WEBTOON_HOST_COMMENT_OLD, WEBTOON_HOST_COMMENT_NEW)
  out = replaceOnce(out, WEBTOON_COVER_OLD, WEBTOON_COVER_NEW)
  out = replaceOnce(out, WEBTOON_FETCH_OLD, WEBTOON_FETCH_NEW)
  if (!out.includes('WEBTOON 列表为空')) {
    out = replaceOnce(out, WEBTOON_LIST_CACHE_OLD, WEBTOON_LIST_CACHE_NEW)
  }
  out = replaceOnce(out, WEBTOON_IMAGE_HEADERS_OLD, WEBTOON_IMAGE_HEADERS_NEW)
  return out
}
