<script setup lang="ts">
import PageHeading from '@/components/PageHeading.vue'
import { ArrowUpRight, Link2 } from 'lucide-vue-next'
import { publicAssetUrl } from '@/lib/assets'
import { toast } from '@/lib/toast'

/** 目前没有要挂的友链。列表和卡片样式留着，以后接后台只改这一处 */
const LINKS: { name: string; desc: string; url: string }[] = []

function open(url: string) {
  if (url) window.open(url, '_blank', 'noopener')
  else toast('这条友链还没有填地址')
}

function hostOf(url: string): string {
  if (!url) return '还没有填地址'
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
</script>

<template>
  <div class="paper-page space-y-5">
    <header class="paper-toolbar">
      <PageHeading section="links" />
      <RouterLink v-if="LINKS.length" to="/about/" class="btn btn-soft">联系我 <ArrowUpRight class="size-4" /></RouterLink>
    </header>

    <div v-if="LINKS.length" class="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <button v-for="l in LINKS" :key="l.name" class="lcard group" @click="open(l.url)">
        <span class="avatar">{{ l.name.slice(0, 1) }}</span>
        <span class="min-w-0 flex-1 text-left">
          <b class="flex items-center gap-1 text-[17px] font-bold break-all">
            {{ l.name }}
            <ArrowUpRight class="size-3.5 opacity-0 transition-all duration-200 group-hover:translate-x-0.5 group-hover:opacity-60" />
          </b>
          <span class="mt-1 block line-clamp-2 text-[14px] text-dim">{{ l.desc }}</span>
          <span class="mt-0.5 block truncate text-[12px] text-faint">{{ hostOf(l.url) }}</span>
        </span>
        <Link2 class="size-4 shrink-0 text-faint transition-colors group-hover:text-primary" />
      </button>
    </div>

    <div v-else class="card letter">
      <img :src="publicAssetUrl('/deco/book-kitten.webp')" alt="" width="156" height="104" />
      <h2>这里还没有友链</h2>
      <p>想交换链接？可以在关于页找到我。</p>
      <RouterLink to="/about/" class="btn btn-soft">关于我 <ArrowUpRight class="size-4" /></RouterLink>
    </div>
  </div>
</template>

<style scoped>
.letter {
  text-align:center; padding: clamp(34px,6vw,72px) 18px;
  background: linear-gradient(175deg, var(--surface) 72%, var(--primary-soft) 72.2%);
}
.letter img { margin: 0 auto 15px; }
.letter h2 { font-weight: 700; font-size: 22px; }
.letter p { margin: 8px 0 20px; color: var(--dim); font-size: 15px; }
.lcard {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 20px;
  border-radius: var(--radius-panel);
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--sh-card);
  transition: transform 0.28s var(--ease-out), box-shadow 0.28s var(--ease-out), border-color 0.2s ease;
}
.lcard:hover {
  transform: translateY(-2px);
  border-color: var(--primary-line);
  box-shadow: var(--sh-card-h);
}

.avatar {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  flex: none;
  border-radius: 14px;
  background: var(--primary-soft);
  border: 1px solid var(--primary-line);
  color: var(--primary-deep);
  transform: rotate(-4deg);
  font-size: 18px;
  font-weight: 800;
}
</style>
