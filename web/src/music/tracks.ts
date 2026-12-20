export type Entry = { source: string; item: Record<string, any> }
export interface Song {
  name: string
  artist: string
  url: string
  pic: string
  lrc: string
  entries?: Entry[]
  duration?: number
}

export function mediaUrl(value: unknown) {
  if (typeof value !== 'string') return ''
  try {
    const url = new URL(value.replace(/^http:/, 'https:'))
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !/(^|\.)(kuwo\.cn|kugou\.com|kgimg\.com|qq\.com|gtimg\.cn|126\.net|music\.163\.com|migu\.cn|douyinpic\.com|byteimg\.com|douyinvod\.com|music\.tc\.qq\.com|y\.gtimg\.cn|kwcdn\.kuwo\.cn|kugou\.net)$/.test(
        url.hostname,
      )
    )
      return ''
    return url.href
  } catch {
    return ''
  }
}

export function songs(source: string, rows: any[]): Song[] {
  return rows
    .filter((t) => t?.id != null && t.title)
    .map((item) => ({
      name: String(item.title),
      artist: String(item.artist || '未知歌手'),
      url: '',
      pic: mediaUrl(item.artwork),
      lrc: '',
      duration: Number(item.duration) || 0,
      entries: [{ source, item }],
    }))
}

export function mergeTracks(rows: Song[]) {
  const result: Song[] = []
  const norm = (v: string) => v.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
  for (const row of rows) {
    const other = result.find(
      (x) =>
        x.duration &&
        row.duration &&
        Math.abs(x.duration - row.duration) <= 3 &&
        row.artist !== '未知歌手' &&
        norm(x.artist) === norm(row.artist) &&
        norm(x.name) === norm(row.name) &&
        !x.entries?.some((e) => e.source === row.entries?.[0].source),
    )
    if (other) {
      other.entries?.push(...(row.entries || []))
      other.pic ||= row.pic
    } else result.push({ ...row, entries: row.entries?.slice() })
  }
  return result
}

export function identity(song: Song) {
  const first = song.entries?.[0]
  return first ? first.source + ':' + first.item.id : song.url
}
