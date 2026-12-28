<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Download, SlidersHorizontal, Upload, X } from 'lucide-vue-next'
import { cleanChapter, loadConversion, type ChapterContext } from './cleanChapter'
import {
  applies, checkRule, copyCleanup, defaults, importRules, MAX_FILE, MAX_RULES, sameRule,
  type CleanupOptions, type CleanupRule, type RuleScope,
} from './cleanupRules'

const props = defineProps<{
  html: string; settings: CleanupOptions; context: ChapterContext
  source: string; book: string; initial: string; apply: (settings: CleanupOptions)=>void
}>()
const emit = defineEmits<{close:[]}>()
const draft = ref(copyCleanup(props.settings))
const dialog = ref<HTMLDialogElement>()
const file = ref<HTMLInputElement>()
const tab = ref<'format'|'rules'|'preview'>(props.initial?'rules':'format')
const tabs = [['format','净化排版'],['rules','替换规则'],['preview','原文对照']] as const
const toggles = [
  ['title','去除重复标题','只移除章首与本章标题一致的行'],
  ['duplicates','去除重复段落','仅处理相邻且相同的多句长段（至少 64 字）'],
  ['join','修复异常换行','合并被截断的长句，保留短行和对白'],
  ['split','重新分段','优先在长段的句末断开'],
  ['punctuation','规范中文标点','中文后的半角标点改为全角'],
] as const
const scopes: Record<RuleScope,string> = {book:'本书',source:'本书源',global:'全局'}
const scope = ref<RuleScope>('book')
const find = ref(props.initial)
const replacement = ref('')
const editing = ref(-1)
const notice = ref('')
const error = ref('')
const busy = ref(false)
const converterIssue = ref('')
const importBusy = ref(false)
const previewMode = ref<'before'|'after'>('after')
const ruleList = computed(()=>draft.value.rules)
const active = computed(()=>ruleList.value.filter(r=>applies(r,props.context.keys) && r.enabled))
const relevant = (rule: CleanupRule)=>applies(rule,props.context.keys)
const pending = computed(()=>!!find.value || !!replacement.value || editing.value>=0)

watch(()=>draft.value.script,async (mode,_,cleanup)=>{
  let stale=false
  cleanup(()=>{stale=true})
  busy.value=true
  converterIssue.value=''
  try { await loadConversion(mode) }
  catch { if (!stale) converterIssue.value='无法加载简繁词典，请稍后再试或选择保留原字' }
  finally { if (!stale) busy.value=false }
},{immediate:true})

const preview = computed(()=>{
  if (busy.value || converterIssue.value) return
  try { return cleanChapter(props.html,draft.value,props.context) }
  catch { return }
})
const previewError = computed(()=>converterIssue.value || (!busy.value && !preview.value ? '处理后正文为空或过长，请检查规则' : ''))
const hits = computed(()=>preview.value?.counts.reduce((sum,n)=>sum+n,0) || 0)
const stats = computed(()=>preview.value?.stats)
const sample = computed(()=>{
  const tpl=document.createElement('template')
  tpl.innerHTML=previewMode.value==='before' ? props.html : preview.value?.html || ''
  for (const img of tpl.content.querySelectorAll('img')) img.replaceWith('〔图片〕')
  for (const link of tpl.content.querySelectorAll('a')) link.removeAttribute('href')
  return tpl.innerHTML
})
function resetEditor() {
  editing.value=-1
  find.value=replacement.value=''
  scope.value='book'
  error.value=notice.value=''
}
function addRule() {
  error.value=notice.value=''
  try {
    const rule=checkRule({scope:scope.value,key:props.context.keys[scope.value],find:find.value,
      replacement:replacement.value,enabled:ruleList.value[editing.value]?.enabled ?? true})
    if (ruleList.value.some((r,i)=>i!==editing.value && sameRule(r,rule))) throw Error('该范围已经有相同原文的规则，请编辑已有规则')
    if (editing.value<0 && ruleList.value.length>=MAX_RULES) throw Error('最多保存 100 条规则')
    if (editing.value<0) ruleList.value.push(rule)
    else ruleList.value.splice(editing.value,1,rule)
    resetEditor()
    notice.value='已加入预览，点击「应用」后保存'
  } catch (e) { error.value=(e as Error).message }
}
function edit(rule: CleanupRule,index: number) {
  scope.value=rule.scope
  find.value=rule.find
  replacement.value=rule.replacement
  editing.value=index
  error.value=notice.value=''
  dialog.value?.querySelector<HTMLInputElement>('#clean-find')?.focus()
}
function resetOptions() {
  draft.value={...defaults(),rules:ruleList.value.map(r=>({...r,enabled:false}))}
  resetEditor()
  notice.value='已还原排版并停用全部规则，应用后生效'
}
async function loadFile() {
  const input=file.value!
  const selected=input.files?.[0]
  input.value=''
  if (!selected) return
  importBusy.value=true
  error.value=notice.value=''
  try {
    if (selected.size>MAX_FILE) throw Error('请导入不超过 512 KB 的 JSON 文件')
    const incoming=importRules(await selected.text())
    const additions=incoming.filter(r=>!ruleList.value.some(old=>sameRule(old,r)))
    if (additions.length+ruleList.value.length>MAX_RULES) throw Error('合并后超过 100 条，请先精简规则')
    ruleList.value.push(...additions)
    notice.value='已导入 '+additions.length+' 条，跳过 '+(incoming.length-additions.length)+' 条重复规则。请预览后应用'
  } catch (e) { error.value=e instanceof SyntaxError ? '无效的 JSON 文件' : (e as Error).message }
  finally { importBusy.value=false }
}
function download() {
  const blob=new Blob([JSON.stringify({version:1,rules:ruleList.value})],{type:'application/json'})
  if (blob.size>MAX_FILE) { error.value='规则文件过大，请精简后导出'; return }
  const url=URL.createObjectURL(blob)
  const link=document.createElement('a')
  link.href=url
  link.download='moe-book-rules.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function commit() {
  if (pending.value) {
    tab.value='rules'
    error.value='请先添加规则或放弃当前编辑'
    return
  }
  try { props.apply(copyCleanup(draft.value)) }
  catch { error.value='本机未能保存，请检查可用空间或精简规则' }
}
onMounted(()=>dialog.value?.showModal())
onBeforeUnmount(()=>dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" aria-labelledby="clean-title" class="clean" @cancel.prevent="emit('close')">
    <div class="clean-frame">
      <header>
        <SlidersHorizontal class="size-4"/>
        <h2 id="clean-title" class="flex-1">正文净化与排版</h2>
        <button aria-label="关闭净化设置" @click="emit('close')"><X class="size-5"/></button>
      </header>
      <div class="tabs">
        <button v-for="[id,label] in tabs" :key="id" :aria-pressed="tab===id" @click="tab=id">{{ label }}</button>
      </div>
      <div :key="tab" class="clean-body">
        <template v-if="tab==='format'">
          <label v-for="[key,title,hint] in toggles" :key="key" class="option">
            <span>{{ title }}<small>{{ hint }}</small></span>
            <input v-model="draft[key]" type="checkbox" :aria-label="title"/>
          </label>
          <div class="option">
            <span>段首缩进</span>
            <div class="segments">
              <button v-for="n in ([0,1,2] as const)" :key="n" :aria-pressed="draft.indent===n" @click="draft.indent=n">{{ n ? n+' 字' : '无' }}</button>
            </div>
          </div>
          <label class="option">简繁转换
            <select v-model="draft.script" aria-label="简繁转换">
              <option value="keep">保留原字</option><option value="simple">转为简体</option><option value="traditional">转为繁体</option>
            </select>
          </label>
          <div class="flex items-center justify-between gap-3 mt-4">
            <small>排版对全部文字书籍生效，仅保存在本机。</small>
            <button class="link shrink-0" @click="resetOptions">还原并停用规则</button>
          </div>
        </template>
        <template v-else-if="tab==='rules'">
          <strong>{{ book }} · {{ source }}</strong>
          <small>先进行排版和简繁转换，再按列表顺序替换纯文字。选中正文可直接创建规则。</small>
          <div class="segments my-3">
            <button v-for="(name,key) in scopes" :key="key" :aria-pressed="scope===key"
              :disabled="key!=='global' && !context.keys[key]" @click="scope=key">{{ name }}</button>
          </div>
          <small class="mb-2">{{ scope==='book' ? '仅当前书籍版本，临时换源仍然生效' : scope==='source' ? '使用当前正文来源的所有作品' : '本机所有文字书籍' }}</small>
          <input id="clean-find" v-model="find" maxlength="512" placeholder="查找文字" aria-label="查找文字"/>
          <input v-model="replacement" class="mt-2" maxlength="1024" placeholder="替换为（留空即删除）" aria-label="替换为"/>
          <div class="actions mt-2 mb-4">
            <button v-if="pending" class="link" @click="resetEditor">放弃编辑</button>
            <button class="primary" @click="addRule">{{ editing<0 ? '添加规则' : '更新规则' }}</button>
          </div>
          <div class="actions">
            <strong class="flex-1">规则 {{ ruleList.length }} / {{ MAX_RULES }}</strong>
            <input ref="file" type="file" accept=".json,application/json" hidden @change="loadFile"/>
            <button class="link" :disabled="importBusy" @click="file?.click()"><Upload/>导入</button>
            <button class="link" :disabled="!ruleList.length" @click="download"><Download/>导出</button>
          </div>
          <small>导出包含本机所有规则及替换文字。导入保留已有规则。</small>
          <div v-for="(r,i) in ruleList" :key="i" class="rule">
            <div class="actions">
              <label class="flex items-center gap-2 flex-1">
                <input v-model="r.enabled" type="checkbox" :aria-label="'启用规则 '+(i+1)"/>
                {{ scopes[r.scope] }} · {{ !relevant(r) ? '不适用本章' : !r.enabled ? '已关闭' : (preview?.counts[active.indexOf(r)] || 0)+' 处' }}
              </label>
              <button v-if="relevant(r)" class="link" :disabled="pending" @click="edit(r,i)">编辑</button>
              <button class="link" :disabled="editing>=0" @click="ruleList.splice(i,1)">删除</button>
            </div>
            <p>{{ r.find }} → {{ r.replacement || '〔删除〕' }}</p>
          </div>
        </template>
        <template v-else>
          <div class="segments mb-3">
            <button :aria-pressed="previewMode==='before'" @click="previewMode='before'">原文</button>
            <button :aria-pressed="previewMode==='after'" @click="previewMode='after'">处理后</button>
          </div>
          <small v-if="stats">去标题 {{ stats.titles }} · 去重 {{ stats.duplicates }} · 合并 {{ stats.joins }} · 分段 {{ stats.splits }} · 替换 {{ hits }} 处</small>
          <div :key="previewMode" class="sample" :style="{ '--indent': (previewMode==='before' ? 2 : draft.indent)+'em' }" v-html="sample"></div>
        </template>
      </div>
      <footer>
        <p v-if="busy" role="status">正在加载本地简繁词典…</p>
        <p v-else-if="error || previewError" role="alert">{{ error || previewError }}</p>
        <p v-else-if="notice" role="status">{{ notice }}</p>
        <div class="actions">
          <small class="flex-1">本章替换 {{ hits }} 处</small>
          <button class="link" @click="emit('close')">取消</button>
          <button class="primary" :disabled="busy || importBusy || !!previewError" @click="commit">应用</button>
        </div>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
.clean {
  margin: auto; padding: 0; width: min(490px,94vw); max-height: none; border: 1px solid var(--b-line);
  border-radius: 18px; background: var(--b-panel); color: var(--b-ink);
  font-size: 14px; line-height: 1.55; box-shadow: 0 20px 64px #0003; overflow: hidden;
}
.clean::backdrop { background: #17130f73; }
.clean-frame { display: flex; flex-direction: column; max-height: 90vh; max-height: 90dvh; }
.clean-body { padding: 0 20px 16px; overflow-y: auto; overscroll-behavior: contain; overflow-wrap: anywhere; }
header, footer { flex: none; padding: 14px 20px; }
header, .option, .actions, .segments, .tabs, .link { display: flex; gap: 10px; align-items: center; }
header h2 { font-size: 17px; font-weight: 700; }
footer, .rule { border-top: 1px solid var(--b-line); }
footer p { margin-bottom: 6px; font-size: 13px; }
footer [role=alert] { color: var(--b-accent); font-weight: 600; }
.option { padding: 12px 0; justify-content: space-between; border-bottom: 1px solid var(--b-line); }
small { display: block; font-size: 12px; color: var(--b-muted); }
input[type=checkbox] { width: 19px; height: 19px; flex: none; accent-color: var(--b-accent); }
input:not([type]), select { border: 1px solid var(--b-line); border-radius: 8px; padding: 8px 10px; background: var(--b-page); color: inherit; }
input:not([type]) { width: 100%; }
.tabs { margin: 0 20px 12px; }
.tabs, .segments { gap: 3px; border-radius: 10px; padding: 3px; background: var(--rd-btn-bg); }
.tabs button, .segments button { flex: 1; min-width: 0; padding: 7px 10px; border-radius: 8px; white-space: nowrap; font-size: 13px; }
button[aria-pressed=true] { background: var(--b-panel); box-shadow: 0 1px 4px #0002; color: var(--b-accent); font-weight: bold; }
button:disabled { opacity: .5; cursor: not-allowed; }
.actions { justify-content: flex-end; }
.primary { color: var(--b-panel); background: var(--b-accent); padding: 8px 18px; border-radius: 9px; font-weight: bold; }
.link { gap: 4px; color: var(--b-accent); padding: 6px 3px; font-weight: 600; font-size: 13px; }
.link :deep(svg) { width: 14px; height: 14px; }
.rule { padding-top: 8px; margin-top: 10px; }
.rule p { font-size: 13px; white-space: pre-wrap; }
.sample { margin-top: 12px; max-height: 46dvh; overflow: auto; font-size: 16px; line-height: 1.85; }
.sample :deep(p) { text-indent: var(--indent); margin-bottom: .9em; }
</style>
