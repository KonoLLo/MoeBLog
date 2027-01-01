import { mediaId, sourceId } from './listen'
// Only the portable fields cross devices. Directory scans and errors belong
// to the device that checked the source. Never serialize a source definition.
export function mediaBookmark(kind: 'book' | 'comic' | 'listen', input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const row = input as Record<string, unknown>
  const { source, id, title, sub, author, group, cover, addedAt } = row
  if (typeof source !== 'string' || !source || source.length > 2048 ||
      typeof id !== 'string' || !id || id.length > 2048 || typeof title !== 'string' || !title ||
      JSON.stringify([source, id]).length > 4096) return null
  if (kind === 'listen' && (!sourceId.test(source) || !mediaId.test(id))) return null
  const pictures: { chapter: string; label: string; page: number }[] = []
  if (kind === 'comic' && Array.isArray(row.pictures)) {
    for (const p of row.pictures) {
      if (typeof p?.chapter !== 'string' || !p.chapter || p.chapter.length > 4096 ||
          typeof p.label !== 'string' || !Number.isSafeInteger(p.page) || p.page < 0) return null
      pictures.push({ chapter: p.chapter, label: p.label.slice(0, 500), page: p.page })
    }
  }
  return {
    source, id, title: title.slice(0, 500), sub: typeof sub === 'string' ? sub.slice(0, 500) : '',
    addedAt: typeof addedAt === 'number' && Number.isSafeInteger(addedAt) ? addedAt : undefined,
    author: typeof author === 'string' ? author.slice(0, 500) : undefined,
    cover: typeof cover === 'string' && /^https?:\/\//i.test(cover) && cover.length <= 4096 ? cover : undefined,
    group: typeof group === 'string' ? group.slice(0, 32) : undefined,
    pinned: row.pinned === true, finished: row.finished === true, later: row.later === true,
    tags: Array.isArray(row.tags) ? row.tags.filter(t => typeof t === 'string').slice(0, 48).map(t => t.slice(0, 100)) : undefined,
    pictures: pictures.length ? pictures : undefined,
  }
}
