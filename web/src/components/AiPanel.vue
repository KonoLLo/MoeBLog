<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { ArrowUpRight, Loader2, Send, Sparkles, X } from 'lucide-vue-next'
import { ui } from '@/lib/ui'
import { post } from '@/lib/api'

const q = ref('')
const loading = ref(false)
const err = ref('')
const answer = ref('')
const posts = ref<{ slug: string; title: string }[]>([])
const inputEl = ref<HTMLInputElement>()

async function ask() {
  const question = q.value.trim()
  if (!question || loading.value) return
  loading.value = true
  err.value = ''
  answer.value = ''
  posts.value = []
  try {
    const data = await post<{ answer: string; posts?: { slug: string; title: string }[] }>('/api/ai/ask', {
      question,
    })
    answer.value = data.answer || ''
    posts.value = data.posts || []
  } catch (e) {
    err.value = e instanceof Error ? e.message : '问失败了'
  } finally {
    loading.value = false
  }
}

function close() {
  ui.ai = false
}

watch(
  () => ui.ai,
  async (open) => {
    if (!open) return
    q.value = ''
    answer.value = ''
    posts.value = []
    err.value = ''
    await nextTick()
    inputEl.value?.focus()
  },
)
</script>

<template>
  <Transition name="pop">
    <div v-if="ui.ai" class="fixed inset-0 z-[60] grid place-items-center bg-black/35 p-4 backdrop-blur-[2px]" @click="close">
      <div
        class="w-full max-w-[560px] overflow-hidden rounded-xl border border-line bg-surface shadow-3"
        @click.stop
      >
        <div class="flex items-center gap-2.5 border-b border-line px-5 py-4">
          <span class="grid size-8 place-items-center rounded-[10px] bg-gradient-to-br from-primary to-accent text-on-primary">
            <Sparkles class="size-4" />
          </span>
          <div class="flex-1">
            <h3 class="text-[15px] font-extrabold">AI 帮我找</h3>
            <p class="text-[12px] text-faint">先全文检索召回，再让模型判断哪篇最相关</p>
          </div>
          <button class="ico" title="关闭" @click="close"><X class="size-4" /></button>
        </div>

        <div class="p-5">
          <form class="flex gap-2" @submit.prevent="ask">
            <input
              ref="inputEl"
              v-model="q"
              class="inp"
              placeholder="用一句话描述你想找的内容…"
              maxlength="120"
            />
            <button class="btn" type="submit" :disabled="loading || !q.trim()">
              <Loader2 v-if="loading" class="size-4 animate-spin" />
              <Send v-else class="size-4" />
              问一下
            </button>
          </form>

          <p class="mt-2.5 text-[12px] text-faint">
            比如「讲边缘计算的那篇」。每次消耗 1 次 AI 额度。
          </p>

          <div v-if="loading" class="mt-5 space-y-2">
            <div class="skel h-4 w-3/4"></div>
            <div class="skel h-4 w-1/2"></div>
          </div>

          <p v-else-if="err" class="mt-5 rounded-md bg-err/10 px-3.5 py-2.5 text-[13.5px] text-err">
            {{ err }}
          </p>

          <template v-else-if="answer">
            <div class="mt-5 rounded-lg bg-surface-2 p-4 text-[14px] leading-relaxed text-text">
              {{ answer }}
            </div>
            <div v-if="posts.length" class="mt-3 space-y-1.5">
              <RouterLink
                v-for="p in posts"
                :key="p.slug"
                :to="{ path: '/blog/post', query: { slug: p.slug } }"
                class="flex items-center justify-between gap-3 rounded-md border border-line px-3.5 py-2.5 text-[14px] font-semibold transition-all hover:border-primary-line hover:bg-primary-soft hover:text-primary-deep"
                @click="close"
              >
                <span class="truncate">{{ p.title }}</span>
                <ArrowUpRight class="size-4 shrink-0 opacity-60" />
              </RouterLink>
            </div>
          </template>
        </div>
      </div>
    </div>
  </Transition>
</template>
