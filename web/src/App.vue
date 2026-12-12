<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import NavBar from '@/components/NavBar.vue'
import HeroBanner from '@/components/HeroBanner.vue'
import SiteFooter from '@/components/SiteFooter.vue'
import ToastHost from '@/components/ToastHost.vue'
import ConfirmHost from '@/components/ConfirmHost.vue'
import BackTop from '@/components/BackTop.vue'
import AiPanel from '@/components/AiPanel.vue'
import SearchOverlay from '@/components/SearchOverlay.vue'
import SiteExtras from '@/components/SiteExtras.vue'
import SakuraPetals from '@/components/SakuraPetals.vue'
import { prefs } from '@/lib/prefs'
import { immersive } from '@/lib/immersive'

const route = useRoute()
const hero = computed(() => route.meta.hero ?? 'slim')
const chrome = computed(() => route.meta.chrome !== false)

/** 纯色背景不画头图 */
const showHero = computed(() => hero.value !== 'none' && prefs.wallpaper !== 'solid' && !immersive.value)

/** 只有横幅模式头图占文档流，内容从它下面开始；其余情况都要让开顶部导航 */
const padded = computed(() => hero.value === 'none' || prefs.wallpaper !== 'banner')
</script>

<template>
  <SakuraPetals />

  <HeroBanner v-if="showHero" :mode="hero" />

  <NavBar v-if="!immersive" />

  <main
    class="page relative z-10 min-h-[60vh]"
    :class="immersive ? 'pt-14 pb-10' : padded ? 'pt-22 pb-12' : 'pt-8 pb-12'"
  >
    <RouterView v-slot="{ Component }">
      <Transition name="page" mode="out-in">
        <component :is="Component" />
      </Transition>
    </RouterView>
  </main>

  <SiteFooter v-if="chrome && !immersive" />

  <BackTop />
  <AiPanel />
  <SearchOverlay />
  <ToastHost />
  <ConfirmHost />
  <SiteExtras />
</template>
