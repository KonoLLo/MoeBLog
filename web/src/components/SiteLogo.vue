<script setup lang="ts">
import { computed } from 'vue'
import { SITE_DEFAULTS, assetDisplayUrl, useSiteConfig } from '@/lib/siteConfig'

const cfg = useSiteConfig()
const customLogo = computed(() => assetDisplayUrl(cfg.value.site_logo_url))
const logo = computed(() => customLogo.value || assetDisplayUrl(SITE_DEFAULTS.logo))

function useLocalLogo(event: Event) {
  const img = event.currentTarget as HTMLImageElement
  if (img.getAttribute('src') !== SITE_DEFAULTS.logo) img.src = SITE_DEFAULTS.logo
}
</script>

<template>
  <img
    :src="logo"
    alt=""
    class="shrink-0 object-contain"
    :class="{ 'rounded-[11px]': customLogo }"
    @error="useLocalLogo"
  />
</template>
