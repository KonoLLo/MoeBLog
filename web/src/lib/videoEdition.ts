type Edition = {
  siteId: number
  vodId: string
  name: string
  year?: string | null
  actors?: string | null
  language?: string | null
  episodes: { name: string }[]
}

// 保留语言、季数和版本，只移除清晰度等展示标签。
export function titleKey(value: string) {
  return value.normalize('NFKC').toLowerCase()
    .replace(/[\s\-_·・:：,，.。!！?？'"“”‘’()（）【】[\]「」《》]/g, '')
    .replace(/高清版?|蓝光|超清|全集|完结|更新至\d+集/g, '')
}

function yearOf(d: Edition) {
  return String(d.year ?? '').match(/\b(?:19|20)\d{2}\b/)?.[0] ?? ''
}

function cast(d: Edition) {
  return (d.actors || '').split(/[,，、/|;；]+/).map(x => x.trim())
    .filter(x => x && !/^(未知|暂无|不详|无|null|unknown)$/i.test(x)).slice(0, 6)
}

function language(d: Edition) {
  return (d.language || '').replace(/\s/g, '').replace(/汉语普通话|普通话/g, '国语')
    .replace(/粤语版/g, '粤语').replace(/^(未知|暂无|不详|无)$/, '')
}

export function editionLabel(d: Edition) {
  return [yearOf(d) || '年份未知', language(d), cast(d).slice(0, 2).join('、'),
    d.episodes.length + ' 集'].filter(Boolean).join(' · ')
}

// 同一个采集条目中的多条播放线路共享元数据。跨站时缺少年份或主演证据一律手选。
export function sameEdition(a: Edition, b: Edition) {
  if (!titleKey(a.name) || titleKey(a.name) !== titleKey(b.name)) return false
  if (a.siteId === b.siteId && a.vodId === b.vodId) return true
  if (!yearOf(a) || yearOf(a) !== yearOf(b) || language(a) !== language(b)) return false
  if (a.episodes.length !== b.episodes.length) return false
  const right = cast(b)
  return cast(a).some(x => right.includes(x))
}
