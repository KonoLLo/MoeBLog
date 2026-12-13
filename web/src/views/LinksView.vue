<script setup lang="ts">
import { ArrowUpRight, Link2 } from 'lucide-vue-next'
import { toast } from '@/lib/toast'

const LINKS = [
  { name: '友站甲', desc: '写技术博客的朋友', url: '' },
  { name: '友站乙', desc: '专注前端与设计', url: '' },
  { name: '友站丙', desc: '独立游戏开发', url: '' },
  { name: '友站丁', desc: '摄影与旅行', url: '' },
  { name: '友站戊', desc: '二次元插画', url: '' },
  { name: '友站己', desc: '运维笔记', url: '' },
]

function open(url: string) {
  if (url) window.open(url, '_blank', 'noopener')
  else toast('演示友链，还没有填真实地址')
}

function hostOf(url: string): string {
  if (!url) return '演示条目，还没有填地址'
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
</script>

<template>
  <div class="space-y-5">
    <section class="card p-6">
      <h1 class="text-[21px] font-extrabold">友链</h1>
      <p class="mt-1 text-[13.5px] text-dim">互相串门的地方。想交换链接可以在关于页找到联系方式。</p>
    </section>

    <div class="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <button v-for="l in LINKS" :key="l.name" class="lcard group" @click="open(l.url)">
        <span class="avatar">{{ l.name.slice(0, 1) }}</span>
        <span class="min-w-0 flex-1 text-left">
          <b class="flex items-center gap-1 text-[15.5px] font-extrabold">
            {{ l.name }}
            <ArrowUpRight class="size-3.5 opacity-0 transition-all duration-200 group-hover:translate-x-0.5 group-hover:opacity-60" />
          </b>
          <span class="mt-0.5 block truncate text-[13px] text-faint">{{ l.desc }}</span>
          <span class="mt-0.5 block truncate text-[12px] text-faint">{{ hostOf(l.url) }}</span>
        </span>
        <Link2 class="size-4 shrink-0 text-faint transition-colors group-hover:text-primary" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.lcard {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 18px;
  border-radius: var(--r-l);
  border: 1px solid var(--line);
  background: color-mix(in oklch, var(--surface) 86%, transparent);
  box-shadow: var(--sh-1);
  transition: transform 0.28s var(--ease-out), box-shadow 0.28s var(--ease-out), border-color 0.2s ease;
}
.lcard:hover {
  transform: translateY(-2px);
  border-color: var(--primary-line);
  box-shadow: var(--sh-2);
}

.avatar {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  flex: none;
  border-radius: 14px;
  background: linear-gradient(135deg, var(--primary), var(--accent));
  color: var(--on-primary);
  font-size: 18px;
  font-weight: 800;
}
</style>
