<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Search, X } from 'lucide-vue-next'
import { ui } from '@/lib/ui'

const router = useRouter()
const q = ref('')
const inputEl = ref<HTMLInputElement>()

const QUICK = [
  { to: '/blog/', label: '文章', desc: '全部文章列表' },
  { to: '/music/', label: '音乐', desc: '歌曲、歌单、榜单与听书' },
  { to: '/video/', label: '视频', desc: '采集站聚合搜索' },
  { to: '/comic/', label: '漫画', desc: 'Venera 书源' },
  { to: '/read/', label: '小说', desc: '阅读书源' },
  { to: '/drive/', label: '网盘', desc: 'OpenList 目录' },
]

function submit() {
  const text = q.value.trim()
  ui.search = false
  router.push(text ? { path: '/blog/', query: { q: text } } : { path: '/blog/' })
}

watch(
  () => ui.search,
  async (open) => {
    if (!open) return
    q.value = ''
    await nextTick()
    inputEl.value?.focus()
  },
)
</script>

<template>
  <Transition name="pop">
    <div
      v-if="ui.search"
      class="fixed inset-0 z-[60] flex justify-center items-start px-4 bg-black/35 pt-[min(14dvh,96px)] backdrop-blur-[2px]"
      @click="ui.search = false"
    >
      <div class="w-full min-w-0 max-w-[620px] max-h-[76dvh] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface shadow-3" @click.stop>
        <form class="flex items-center gap-3 border-b border-line px-4" @submit.prevent="submit">
          <Search class="size-5 shrink-0 text-faint" />
          <input
            ref="inputEl"
            v-model="q"
            placeholder="搜索文章…"
            maxlength="60"
            class="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-faint"
          />
          <button type="button" class="ico shrink-0" title="关闭" @click="ui.search = false">
            <X class="size-4" />
          </button>
        </form>

        <div class="p-2">
          <div class="px-3 py-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-faint">快捷前往</div>
          <RouterLink
            v-for="item in QUICK"
            :key="item.to"
            :to="item.to"
            class="flex items-center justify-between rounded-md px-3 py-2.5 transition-colors hover:bg-primary-soft"
            @click="ui.search = false"
          >
            <span class="text-[14px] font-semibold">{{ item.label }}</span>
            <span class="text-[12.5px] text-faint">{{ item.desc }}</span>
          </RouterLink>
        </div>
      </div>
    </div>
  </Transition>
</template>
