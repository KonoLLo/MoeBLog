import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { chapterId, itemKey } from './shelfUpdates'
import { toast } from '@/lib/toast'
import { confirmDialog } from '@/lib/confirm'

type HistoryMode = 'checking' | 'guest' | 'owner'
interface HistoryEntry {
  source: string
  id: string
  title: string
  chapter: string
  sourceName: string
  at: number
  position?: string
  available: boolean
}
export type HistoryRow = HistoryEntry & { key: string }

function latestHistory(entries: HistoryEntry[]): HistoryRow[] {
  const works = new Map<string, HistoryRow>()
  for (const entry of entries) {
    if (typeof entry.id !== 'string' || !entry.id || typeof entry.source !== 'string' || !entry.source ||
        typeof entry.title !== 'string' || !entry.title.trim() || typeof entry.chapter !== 'string' ||
        !Number.isSafeInteger(entry.at) || entry.at <= 0 || entry.at > 8640000000000000) continue
    const key = itemKey(entry)
    if ((works.get(key)?.at ?? 0) < entry.at) works.set(key, { ...entry, key })
  }
  return [...works.values()].sort((a, b) => b.at - a.at)
}

export function positionLabel(kind: 'book' | 'comic', value?: number) {
  if (value == null || !Number.isFinite(value) || value < 0) return ''
  if (kind === 'comic') return '第 ' + (Math.floor(value) + 1) + ' 页'
  return value > 0 && value <= 1 ? '本章 ' + Math.round(value * 100) + '%' : ''
}

// 历史是原有进度的一个视图。仅在本机存隐藏标记，云端书名、网址和阅读位置不复制到访客存储。
// 再次阅读后时间戳改变，作品自然重新出现。
function stamp(row: HistoryRow) { return chapterId(JSON.stringify([row.key, row.at])) }

export function useReadingHistory(kind: 'book' | 'comic' | 'listen', mode: Ref<HistoryMode>, entries: () => HistoryEntry[]) {
  const verb = kind === 'listen' ? '收听' : '阅读'
  const active = ref(false)
  const query = ref('')
  const pageSize = 30
  const shown = ref(pageSize)
  const hidden = shallowRef(new Set<string>())
  const storageKey = computed(() => 'moe.history.hidden.' + kind + '.' + mode.value)
  const all = computed(() => mode.value === 'checking' ? [] : latestHistory(entries()))
  const visible = computed(() => all.value.filter(row => !hidden.value.has(stamp(row))))
  const filtered = computed(() => {
    const term = query.value.trim().normalize('NFKC').toLowerCase()
    return term ? visible.value.filter(row => [row.title, row.chapter, row.sourceName]
      .some(value => value.normalize('NFKC').toLowerCase().includes(term))) : visible.value
  })
  const rows = computed(() => filtered.value.slice(0, shown.value))
  const more = computed(() => filtered.value.length > shown.value)
  function loadHidden() {
    let data: unknown
    try { data = JSON.parse(localStorage.getItem(storageKey.value) || '[]') } catch {}
    hidden.value = new Set(Array.isArray(data) ? data.filter(v => typeof v === 'string') : [])
  }
  function sync(event: StorageEvent) {
    if (active.value && (!event.key || event.key === storageKey.value)) loadHidden()
  }
  window.addEventListener('storage', sync)
  onScopeDispose(() => window.removeEventListener('storage', sync))
  watch([mode, active], () => {
    query.value = ''
    shown.value = pageSize
    if (active.value && mode.value !== 'checking') loadHidden()
    else hidden.value = new Set()
  }, { flush:'sync' })
  watch(query, () => { shown.value = pageSize }, { flush:'sync' })

  function hide(rows: HistoryRow[]) {
    if (mode.value === 'checking' || !active.value) return
    const keys = new Set(rows.map(stamp))
    const next = all.value.map(stamp).filter(k => keys.has(k) || hidden.value.has(k))
    try {
      localStorage.setItem(storageKey.value, JSON.stringify(next))
      hidden.value = new Set(next)
    } catch { toast('无法保存本机历史设置', 'err') }
  }
  async function clear() {
    const key = storageKey.value
    const rows = visible.value
    if (!rows.length || !await confirmDialog({
      title: `清空本机${verb}历史？`,
      text: '从本机列表隐藏这 ' + rows.length + ` 条记录。书架和${verb}进度会保留，再次${verb}后会重新显示。`,
      okText: '清空列表',
    })) return
    if (key === storageKey.value) hide(rows)
  }
  return {
    verb, active, query, rows, more, clear, hide, count: computed(() => visible.value.length),
    showMore: () => { shown.value += pageSize },
  }
}

export type ReadingHistory = ReturnType<typeof useReadingHistory>
