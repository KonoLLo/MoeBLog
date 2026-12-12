<script setup lang="ts">
import { Sparkles } from 'lucide-vue-next'
import { useSiteConfig } from '@/lib/siteConfig'

const cfg = useSiteConfig()
</script>

<template>
  <footer class="mt-16 border-t border-line/70">
    <div class="page flex flex-col items-center justify-between gap-4 py-9 text-[13px] text-faint sm:flex-row">
      <div class="flex items-center gap-2.5">
        <span class="grid size-6 place-items-center rounded-[8px] bg-gradient-to-br from-primary to-accent text-on-primary">
          <Sparkles class="size-3.5" />
        </span>
        <span class="font-bold text-dim">{{ cfg.site_name || 'MoeBLog' }}</span>
        <template v-if="cfg.site_slogan">
          <span>·</span>
          <span>{{ cfg.site_slogan }}</span>
        </template>
      </div>

      <nav class="flex items-center gap-5">
        <RouterLink to="/about/" class="transition-colors hover:text-primary">关于</RouterLink>
        <RouterLink to="/links/" class="transition-colors hover:text-primary">友链</RouterLink>
        <a
          href="https://github.com/KonoLLo/moehub"
          target="_blank"
          rel="noopener noreferrer"
          class="transition-colors hover:text-primary"
        >
          GitHub
        </a>
      </nav>
    </div>
  </footer>
</template>
