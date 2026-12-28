import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { toast } from '@/lib/toast'
import { cleanChapter, loadConversion } from './cleanChapter'
import { defaults, readCleanup, ruleKeys, saveCleanup, type CleanupOptions } from './cleanupRules'
import type { BookPage } from './useBookPage'
import type { StreamChapter } from './useChapterStream'

export function useChapterCleanup(model: BookPage['reader']) {
  const { session, layout, reader, registry, nav, detail } = model
  const { pageBox, html, curChapter, shownChapterTitle } = session
  const { cleaning, showSet, showToc, switching } = nav
  const settings = shallowRef(defaults())
  try { settings.value = readCleanup() }
  catch { toast('无法读取本机净化设置，本次显示原文','info') }

  const context = computed(()=>({
    keys:ruleKeys(registry.curSource.value?.sourceId,detail.book.value?.url || '',reader.bodySourceId.value),
    titles:[shownChapterTitle.value,curChapter.value?.name || ''],
  }))
  const original = ref(false)
  const selection = ref('')
  const initial = ref('')
  // A second chapter can be visible before it crosses the reading line.
  // Its source and preview belong to the selection, not to the current progress.
  const target=shallowRef<StreamChapter>()
  const dialogContext=computed(()=>target.value ? {
    keys:ruleKeys(registry.curSource.value?.sourceId,detail.book.value?.url||'',target.value.sourceId),
    titles:[target.value.title||target.value.chapter.name,target.value.chapter.name],
  } : context.value)
  const dialogHtml=computed(()=>target.value?.html??html.value)
  const dialogSource=computed(()=>{
    if (!target.value) return reader.currentSourceName.value
    const src=reader.sourceFor(target.value.chapter)
    return target.value.temporary||src?.bookSourceName||src?.name||''
  })
  watch(cleaning,value=>{if(!value)target.value=undefined})
  const ready = ref(false)
  const problem = ref('')
  watch(()=>settings.value.script,async (mode,_,cleanup)=>{
    let cancelled=false
    cleanup(()=>{cancelled=true})
    ready.value=mode==='keep'
    problem.value=''
    if (ready.value) return
    try {
      await loadConversion(mode)
      if (!cancelled) ready.value=true
    } catch {
      if (!cancelled) problem.value='简繁词典加载失败，已显示原文'
    }
  },{immediate:true})
  const output = computed(()=>{
    const raw=html.value
    if (!raw || !ready.value) return {html:raw,issue:problem.value}
    try {
      return {html:cleanChapter(raw,settings.value,context.value).html,issue:''}
    } catch (error) {
      return {html:raw,issue:error instanceof Error ? error.message : '无法处理本章，已显示原文'}
    }
  })
  watch(()=>output.value.issue,message=>{ if (message) toast(message,'info') })
  const formatted = computed(()=>!original.value && ready.value && !output.value.issue)
  const indent = computed(()=>formatted.value ? settings.value.indent : 2)
  const display = computed(()=>formatted.value ? output.value.html : html.value)
  const streamDisplay = computed(()=>reader.stream.rows.value.map(row=>{
    if (row.chapter===curChapter.value) return display.value
    if (!ready.value) return row.html
    try {
      return cleanChapter(row.html,settings.value,{
        keys:ruleKeys(registry.curSource.value?.sourceId,detail.book.value?.url || '',row.sourceId),
        titles:[row.title,row.chapter.name],
      }).html
    } catch { return row.html }
  }))
  const changed = computed(()=>output.value.html!==html.value || settings.value.indent!==2)

  // Source HTML, including the offline copy, is always immutable. Restore the
  // chapter ratio only for a display change within the same loaded chapter.
  watch([display,indent,html,curChapter],async ([, ,raw,ch],[, ,oldRaw,oldCh])=>{
    if (!raw || raw!==oldRaw || ch!==oldCh || !pageBox.value) return
    const ratio = layout.capturePosition()
    const box = pageBox.value
    await nextTick()
    if (box!==pageBox.value || ch!==curChapter.value || html.value!==raw) return
    layout.restorePosition(ratio)
    layout.updateReading()
  })
  watch([curChapter,html],()=>{
    selection.value=''
    original.value=false
    cleaning.value=false
  })

  function selectedBox() {
    const sel=window.getSelection()
    if (!sel || sel.isCollapsed) return
    const root=pageBox.value
    if (!root) return
    const boxes=reader.stream.enabled.value ? root.querySelectorAll<HTMLElement>('.stream-chapter .prose') : [root]
    return Array.from(boxes).find(box=>box.contains(sel.anchorNode)&&box.contains(sel.focusNode))
  }
  function selectionChanged() {
    const sel=window.getSelection()
    const valid=html.value && !cleaning.value && !showSet.value && !showToc.value &&
      !switching.value && !nav.annotating.value && sel && selectedBox()
    selection.value=valid ? sel.toString().trim() : ''
  }
  onMounted(()=>document.addEventListener('selectionchange',selectionChanged))
  onBeforeUnmount(()=>{
    document.removeEventListener('selectionchange',selectionChanged)
    cleaning.value=false
  })

  function open(selected = '') {
    if (!html.value) return
    if (selected.length>512 || /[\r\n]/.test(selected)) return toast('请选择同一段中的文字，最多 512 字','info')
    const url=selected && selectedBox()?.closest<HTMLElement>('.stream-chapter')?.dataset.chapter
    target.value=url ? reader.stream.rows.value.find(row=>row.chapter.url===url) : undefined
    initial.value=selected
    selection.value=''
    window.getSelection()?.removeAllRanges()
    showSet.value=false
    cleaning.value=true
  }
  function apply(next: CleanupOptions) {
    saveCleanup(next)
    settings.value=next
    original.value=false
    cleaning.value=false
  }
  return { streamDisplay, display, indent, changed, original, context, settings, initial, selection, open, apply, ready,
    dialogHtml, dialogContext, dialogSource }
}
