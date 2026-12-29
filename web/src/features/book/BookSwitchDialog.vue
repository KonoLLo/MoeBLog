<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowLeftRight, Check, Loader2, X } from 'lucide-vue-next'
import { isReadableChapter } from './chapterChoice'
import { chapterFilter, volumeNames } from './editionMatch'
import type { BookSwitch, SwitchRange } from './useBookSwitch'

const props = defineProps<{ model: BookSwitch }>()
const {
  close, open, anchor, originalName, work, range, selected, edition, candidates, searchIssue,
  issue, match, identity, loading, applying, searching, chosen, target, sourceName, eligible,
  bodyFailed, inspect, choose, apply,
} = props.model
const modes: { id: SwitchRange; name: string; hint: string }[] = [
  {id:'whole',name:'整本换源',hint:'整本使用新目录，已有书架条目和阅读进度随书迁移。'},
  {id:'rest',name:'从本章起',hint:'保留此前章节，从选中章节开始使用新来源。'},
  {id:'once',name:'仅本章',hint:'临时阅读选中章节，翻章后回到原目录。'},
]
const dialog = ref<HTMLDialogElement>()
const filter = ref('')
const limit = ref(40)
const volumes = computed(()=>volumeNames(edition.value?.list || []))
const labels = computed(()=>edition.value?.list.map((c,i)=>[volumes.value[i],c.name].filter(Boolean).join(' · ')) || [])
const filterChapters = computed(()=>chapterFilter(edition.value?.list || [],labels.value))
const options = computed(()=>{
  const list = edition.value?.list || []
  if (filter.value.trim()) return filterChapters.value(filter.value)
  const ranked = match.value?.ranked || []
  const other = list.flatMap((c,i)=>isReadableChapter(c) && !ranked.includes(i) ? [i] : [])
  return [...ranked,...other]
})
watch([filter,edition],()=>{ limit.value = 40 })
watch(edition,()=>{ filter.value = '' })
onMounted(()=>dialog.value?.showModal())
onBeforeUnmount(()=>dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" aria-labelledby="switch-title" class="edition-dialog" @cancel.prevent="close" @click.self="close">
    <div class="frame">
      <header class="flex items-center gap-2">
        <ArrowLeftRight class="size-4 text-primary-deep"/>
        <h2 id="switch-title" class="font-bold text-base flex-1">智能换源</h2>
        <button class="ico" aria-label="关闭换源" @click="close"><X class="size-4"/></button>
      </header>
      <div class="contents-scroll">
        <p class="font-semibold">{{ work.name }} <span class="text-dim font-normal">{{ work.author }}</span></p>
        <p class="text-faint mt-1">{{ originalName }} · {{ anchor?.name || '原目录不可用，请选择起始章节' }}</p>
        <div class="modes" aria-label="换源范围">
          <button v-for="m in modes" :key="m.id" :aria-pressed="range===m.id"
            :disabled="applying || (!anchor && m.id!=='whole')" @click="range=m.id">{{ m.name }}</button>
        </div>
        <p class="text-dim text-xs">{{ modes.find(m=>m.id===range)?.hint }}</p>
        <div class="flex items-center justify-between mt-4 mb-2">
          <h3 class="font-semibold">可用来源 <span class="text-faint">{{ candidates.length }}</span></h3>
          <span v-if="searching" role="status" class="text-faint">正在查找普通书源…</span>
          <button v-else class="text-primary-deep" :disabled="applying" @click="open()">重新查找</button>
        </div>
        <p v-if="searchIssue" class="text-faint mb-2">{{ searchIssue }}</p>
        <p v-if="!searching && !candidates.length" role="status">暂未找到其他同名作品，请稍后重试。</p>
        <div class="choices">
          <button v-for="item in candidates" :key="item.srcIndex+'-'+item.url" class="choice"
            :disabled="applying" :aria-pressed="selected===item" @click="inspect(item)">
            <span>{{ sourceName(item.srcIndex) }}</span>
            <span class="text-xs text-faint">{{ item.author || '作者待核实' }}</span>
          </button>
        </div>
        <p v-if="loading" role="status" class="mt-4 flex items-center gap-2"><Loader2 class="size-4 animate-spin"/>正在核对详情与目录…</p>
        <section v-if="edition" class="mt-4">
          <div class="font-semibold flex justify-between gap-2">
            <span>{{ sourceName(edition.item.srcIndex) }}</span>
            <span class="font-normal text-faint shrink-0">详情与目录 {{ edition.elapsed }} ms</span>
          </div>
          <p class="mt-1 text-dim">最新章节 · {{ edition.latest || '未知' }}</p>
          <p v-if="identity!=='exact'" class="text-dim">目标作者 · {{ edition.info?.author || edition.item.author || '未知' }}</p>
          <div class="evidence">
            <p>{{ identity==='exact' ? '书名、作者一致' : '书名一致，作者待核实' }}<template v-if="match"> · {{ match.reasons.join(' · ') }}</template></p>
            <p v-if="match && match.index>=0" class="mt-1">建议章节 · {{ labels[match.index] }}</p>
          </div>
          <p class="font-semibold mb-2">{{ chosen<0 ? '请手动选择目标章节' : '已选 · '+labels[chosen] }}</p>
          <input v-model="filter" type="search" class="inp w-full" placeholder="筛选目标章节或分卷" aria-label="筛选目标章节或分卷" :disabled="applying"/>
          <div class="chapter-list">
            <button v-for="i in options.slice(0,limit)" :key="i" :aria-pressed="chosen===i"
              :disabled="applying || !eligible(edition.list[i])" @click="choose(i)">
              <span class="text-faint tabular-nums">{{ i+1 }}</span>
              <span class="flex-1">{{ labels[i] }}{{ !eligible(edition.list[i]) ? '（类型不兼容）' : '' }}</span>
              <Check v-if="chosen===i" class="size-4 shrink-0"/>
            </button>
            <button v-if="options.length>limit" @click="limit+=80">显示更多章节</button>
            <p v-if="!options.length" class="py-3 text-faint">没有匹配的章节</p>
          </div>
        </section>
      </div>
      <footer>
        <p v-if="issue" role="alert" class="mb-2 text-dim">
          {{ issue }}
          <button v-if="!edition && selected" class="text-primary-deep ml-1" @click="inspect(selected,true)">重试目录</button>
        </p>
        <div class="flex gap-2 justify-end">
          <button class="btn btn-soft" @click="close">取消</button>
          <button class="btn" :disabled="!target || applying" @click="apply">
            {{ applying ? '验证正文中…' : bodyFailed ? '重试本章' : '确认换源' }}
          </button>
        </div>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
.edition-dialog {
  margin: auto; width: min(540px, 94vw); max-height: none; padding: 0; border: 0;
  overflow: hidden; border-radius: 18px; background: var(--surface); color: var(--text);
  box-shadow: 0 16px 64px #0003; font-size: 13px; line-height: 1.55; overflow-wrap: anywhere;
}
.edition-dialog::backdrop { background: #15151d75; }
.frame { display: flex; flex-direction: column; max-height: 90vh; max-height: 90dvh; }
header, footer { flex: none; padding: 12px 20px; }
header { border-bottom: 1px solid var(--line); }
footer { border-top: 1px solid var(--line); }
.contents-scroll, .choices, .chapter-list { overflow-y: auto; overscroll-behavior: contain; }
.contents-scroll { padding: 16px 20px; }
.modes, .choices { display: grid; gap: 6px; }
.modes { grid-template-columns: repeat(3,minmax(0,1fr)); margin: 14px 0 6px; }
.choices { grid-template-columns: repeat(2,minmax(0,1fr)); max-height: 140px; }
.modes button, .choice { border: 1px solid var(--line); border-radius: 9px; padding: 9px 3px; }
.choice { display: grid; text-align: left; padding: 8px 12px; }
.evidence { margin: 10px 0; padding: 10px 12px; background: var(--surface-2); border-radius: 9px; }
.chapter-list { margin-top: 6px; max-height: 164px; }
.chapter-list button { display: flex; width: 100%; align-items: center; gap: 10px; padding: 9px; text-align: left; border-radius: 8px; }
button[aria-pressed]:hover { background: var(--surface-2); }
button[aria-pressed=true] { background: var(--primary-soft); color: var(--primary-deep); border-color: var(--primary-line); font-weight: 600; }
button:disabled { opacity: .5; cursor: not-allowed; }
</style>
