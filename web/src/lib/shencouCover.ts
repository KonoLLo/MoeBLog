// The legacy ranking rule takes the first number in the row (often its rank).
// Prefer an actual cover, then derive the directory from the book link alone.
export function shencouCover(link: string, item?: Element) {
  if (!/^https?:\/\/(?:www\.|m\.)?shencou\.com\//i.test(link)) return
  const url = new URL(link)
  const id = url.searchParams.get('id') || url.searchParams.get('aid') || url.searchParams.get('bookid')
    || url.pathname.match(/(\d+)(?:\.html?|\/(?:index\.html?)?)?$/i)?.[1]
  const img = item?.querySelector?.('img')
  for (const attr of ['data-original', 'data-src', 'src']) {
    const value = img?.getAttribute(attr)
    const imageId = value?.match(/\/files\/article\/image\/\d+\/(\d+)\/\d+s?\./i)?.[1]
    if (value && imageId && (!id || id === imageId)) {
      try {
        const cover = new URL(value, link)
        if (/^https?:$/.test(cover.protocol)) return cover.href.replace(/^http:/i, 'https:')
      } catch {}
    }
  }
  if (!id || !/^[1-9]\d{0,9}$/.test(id)) return ''
  return 'https://www.shencou.com/files/article/image/' + Math.floor(Number(id)/1000) + '/' + id + '/' + id + 's.jpg'
}
