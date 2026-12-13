import { computed, ref, type Ref } from 'vue'
import { confirmDialog } from '@/lib/confirm'
import { post, put } from '@/lib/api'
import { toast } from '@/lib/toast'

type BatchAction = 'enable' | 'disable' | 'delete'

/**
 * 源列表的手动排序与批量操作。视频 / 小说 / 漫画三张表结构不同，
 * 但排序和批量的读写完全一样，收在这里一份。
 * base 是后台接口前缀（到 /sources 或 /sites 为止），label 是弹窗里说的名词。
 */
export function useSourceOrder<T extends { id: number }>(
  rows: Ref<T[]>,
  base: string,
  label: string,
  reload: () => Promise<void>,
) {
  const selected = ref<Set<number>>(new Set())
  const allSelected = computed(() => rows.value.length > 0 && rows.value.every((r) => selected.value.has(r.id)))

  function toggleSel(id: number) {
    const next = new Set(selected.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selected.value = next
  }

  function toggleAll() {
    selected.value = allSelected.value ? new Set() : new Set(rows.value.map((r) => r.id))
  }

  function clearSel() {
    selected.value = new Set()
  }

  /** 删过的源别留在选中集合里 */
  function pruneSelected() {
    const alive = new Set(rows.value.map((r) => r.id))
    selected.value = new Set([...selected.value].filter((id) => alive.has(id)))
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
      await put(base + '/order', { ids: next.map((x) => x.id) })
    } catch (e) {
      toast(e instanceof Error ? e.message : '排序失败', 'err')
      await reload()
    }
  }

  async function batch(action: BatchAction) {
    const ids = [...selected.value]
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
      await post(base + '/batch', { ids, action })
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

  return { selected, allSelected, toggleSel, toggleAll, clearSel, pruneSelected, move, batch }
}
