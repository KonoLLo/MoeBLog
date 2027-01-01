import { computed, ref, watch, type Ref } from 'vue'
import { confirmDialog } from '@/lib/confirm'
import { post, put } from '@/lib/api'
import { toast } from '@/lib/toast'

type BatchAction = 'enable' | 'disable' | 'delete'

/**
 * 书源、漫画源和采集站共用筛选、选择和排序。批量操作只针对可见行，
 * 移动行仍按完整列表的顺序提交，避免丢失被筛掉的站点。
 */
export function useSourceOrder<T extends { id: number; name: string; enabled: number | boolean }>(
  rows: Ref<T[]>,
  base: string | {
    order: (rows:T[])=>Promise<void>
    batch: (ids:number[],action:BatchAction)=>Promise<void>
  },
  label: string,
  reload: () => Promise<void>,
  searchFields: (row: T) => string[],
) {
  const filter = ref<'all' | 'enabled' | 'disabled'>('all')
  const query = ref('')
  const counts = computed(() => {
    const enabled = rows.value.filter(row => row.enabled).length
    return { all: rows.value.length, enabled, disabled: rows.value.length - enabled }
  })
  const filtered = computed(() => {
    const term = query.value.trim().toLowerCase()
    return rows.value.filter(row => {
      if (filter.value === 'enabled' && !row.enabled) return false
      if (filter.value === 'disabled' && row.enabled) return false
      return !term || row.name.toLowerCase().includes(term) ||
        searchFields(row).some(field => field.toLowerCase().includes(term))
    })
  })
  const selected = ref<Set<number>>(new Set())
  const allVisibleSelected = computed(() =>
    filtered.value.length > 0 && filtered.value.every(row => selected.value.has(row.id)))

  watch(filtered, visible => {
    if (!selected.value.size) return
    const ids = new Set(visible.map(row => row.id))
    const next = new Set([...selected.value].filter(id => ids.has(id)))
    if (next.size !== selected.value.size) selected.value = next
  })

  function toggleSel(id: number) {
    const next = new Set(selected.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selected.value = next
  }

  function toggleAllVisible() {
    selected.value = allVisibleSelected.value ? new Set() : new Set(filtered.value.map(row => row.id))
  }

  function clearSel() {
    selected.value = new Set()
  }

  /** 上下移一行：先动界面，写库失败再整表重拉还原 */
  async function move(row: T, dir: -1 | 1) {
    const i = rows.value.findIndex((x) => x.id === row.id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= rows.value.length) return
    const next = [...rows.value]
    ;[next[i], next[j]] = [next[j], next[i]]
    rows.value = next
    try {
      if (typeof base !== 'string') await base.order(next)
      else await put(base + '/order', { ids: next.map((x) => x.id) })
    } catch (e) {
      toast(e instanceof Error ? e.message : '排序失败', 'err')
      await reload()
    }
  }

  async function batch(action: BatchAction) {
    const ids = filtered.value.filter(row => selected.value.has(row.id)).map(row => row.id)
    if (!ids.length) return
    if (
      action === 'delete' &&
      !(await confirmDialog({
        title: `批量删除${label}`,
        text: `确定删除选中的 ${ids.length} 个${label}？`,
        okText: '删除',
        danger: true,
      }))
    )
      return
    try {
      if (typeof base !== 'string') await base.batch(ids,action)
      else await post(base + '/batch', { ids, action })
      toast(
        action === 'delete' ? `已删除 ${ids.length} 个` : `已${action === 'enable' ? '启用' : '停用'} ${ids.length} 个`,
        'ok',
      )
      selected.value = new Set()
      await reload()
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作失败', 'err')
    }
  }

  return { filter, query, counts, filtered, selected, allVisibleSelected, toggleSel, toggleAllVisible, clearSel, move, batch }
}
