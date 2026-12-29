<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowLeftRight, Check, X } from 'lucide-vue-next'
import { searchChapters } from '@/features/reader/chapterSearch'
import type { ComicSwitch } from './useComicSwitch'

const props = defineProps<{ model: ComicSwitch }>()
const { close, issue, busy, candidates, original, title, author, anchor, batch, search, selected,
  inspect, edition, targetAuthor, chosen, match, target, recent, position, apply, sourceName } = props.model
const dialog = ref<HTMLDialogElement>()
const filter = ref('')
const limit = ref(40)
const rows = computed(() => edition.value?.list.map((ep, i) => ({
  i, name: [ep.group, ep.title || '第 ' + (i+1) + ' 话'].filter(Boolean).join(' · '),
})) ?? [])
const options = computed(() => {
  if (filter.value.trim()) return searchChapters(rows.value, filter.value)
  const index = match.value?.index ?? -1
  return index < 1 ? rows.value : [rows.value[index], ...rows.value.filter(row => row.i !== index)]
})
watch(edition, () => { filter.value = '' })
watch([filter, edition], () => { limit.value = 40 })
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" aria-labelledby="comic-switch" @keydown.stop @cancel.prevent="close" @click.self="close">
    <div class="frame">
      <header class="flex items-center gap-2">
        <ArrowLeftRight class="size-4 text-primary-deep" />
        <h2 id="comic-switch" class="font-bold text-base flex-1">智能换源</h2>
        <button class="ico" aria-label="关闭换源" @click="close"><X class="size-4" /></button>
      </header>
      <div class="body">
        <p class="font-semibold">{{ title }} <span class="text-dim font-normal">{{ author }}</span></p>
        <p class="text-dim">{{ [sourceName(original), anchor?.group, anchor?.title].filter(Boolean).join(' · ') }}</p>
        <div class="flex items-center justify-between my-2 gap-2">
          <h3 class="font-semibold">同名作品 · {{ candidates.length }}</h3>
          <button v-if="batch.length || busy==='search'" class="btn btn-sm btn-soft" :disabled="!!busy" @click="search">
            {{ busy==='search' ? '搜索中…' : '搜索其他普通源（'+batch.length+'）' }}
          </button>
        </div>
        <p v-if="!candidates.length && !busy" class="text-dim" role="status">
          {{ batch.length ? '已加载的结果中没有其他同名作品。' : '暂无其他可用来源。' }}
        </p>
        <div class="choices">
          <button v-for="item in candidates" :key="JSON.stringify([item.sourceKey,item.id])"
            :disabled="!!busy" :aria-pressed="selected===item" @click="inspect(item)">
            {{ sourceName(item.sourceKey) }}
            <span class="block text-xs text-dim">{{ item.subTitle || item.id }}</span>
          </button>
        </div>
        <p v-if="busy==='inspect'" role="status" class="text-dim mt-2">正在核对详情和目录…</p>
        <section v-if="edition" class="mt-3">
          <p class="font-semibold">{{ edition.info.title }} · {{ targetAuthor || edition.info.subTitle || '作者待核实' }}</p>
          <p class="text-dim">{{ match?.reason }}{{ edition.incomplete ? ' · 目录可能不完整' : '' }}</p>
          <input v-model="filter" class="inp w-full my-2" type="search" aria-label="筛选章节或分卷"
            placeholder="筛选章节或分卷" :disabled="!!busy" />
          <div class="chapters">
            <button v-for="row in options.slice(0,limit)" :key="row.i" :aria-pressed="chosen===row.i"
              :disabled="!!busy" @click="chosen=row.i; issue=''">
              <span class="flex-1">{{ row.name }}</span>
              <span v-if="match?.index===row.i" class="text-xs">建议</span>
              <Check v-if="chosen===row.i" class="size-4 shrink-0" />
            </button>
            <button v-if="options.length>limit" @click="limit+=80">显示更多章节</button>
            <p v-if="!options.length" class="text-dim">没有匹配的章节</p>
          </div>
        </section>
      </div>
      <footer>
        <p v-if="issue" role="alert" class="mb-2">{{ issue }}
          <button v-if="!edition && selected" class="text-primary-deep" @click="inspect(selected,true)">重试目录</button>
        </p>
        <template v-if="edition">
          <p class="font-semibold">{{ target ? '已选 · '+rows[chosen].name : '请手动选择目标章节' }}
            <span v-if="position!=null"> · 第 {{ Math.floor(position)+1 }} 页</span>
          </p>
          <p v-if="recent">目标源上次读到「{{ recent.ep }}」，确认阅读后会更新该记录。</p>
        </template>
        <p class="text-dim text-xs mb-2">保留原源书架和进度。目标章节有记录时从已存页码继续。</p>
        <div class="flex gap-2 justify-end">
          <button class="btn btn-soft" @click="close">取消</button>
          <button class="btn" :disabled="!target || !!busy" @click="apply">{{ busy==='apply' ? '验证章节中…' : '确认换源' }}</button>
        </div>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
dialog {
  margin: auto; width: min(540px, 94vw); max-height: none; padding: 0; border: 0;
  overflow: hidden; border-radius: 18px; background: var(--surface); color: var(--text);
  box-shadow: 0 16px 64px #0003; font-size: 13px; line-height: 1.55; overflow-wrap: anywhere;
}
dialog::backdrop { background: #15151d75; }
.frame { display: flex; flex-direction: column; max-height: 90dvh; }
header, footer { padding: 12px 18px; }
header { border-bottom: 1px solid var(--line); }
footer { border-top: 1px solid var(--line); max-height: 42dvh; overflow-y: auto; }
.body, .choices, .chapters { overflow-y: auto; overscroll-behavior: contain; }
.body { padding: 12px 18px; }
.choices { display: grid; gap: 6px; grid-template-columns: repeat(2,minmax(0,1fr)); max-height: 132px; }
.choices button { border: 1px solid var(--line); border-radius: 9px; text-align: left; padding: 8px 12px; }
.chapters { max-height: 164px; }
.chapters button { display: flex; width: 100%; align-items: center; gap: 10px; padding: 10px; text-align: left; border-radius: 8px; }
button[aria-pressed]:hover { background: var(--surface-2); }
button[aria-pressed=true] { background: var(--primary-soft); color: var(--primary-deep); border-color: var(--primary-line); font-weight: 600; }
button:disabled { opacity: .5; cursor: not-allowed; }
</style>
