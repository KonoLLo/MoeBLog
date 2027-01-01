<script setup lang="ts">
import { computed, ref } from 'vue'
import SiteLogo from './SiteLogo.vue'
import { assetDisplayUrl, useSiteConfig } from '@/lib/siteConfig'

defineProps<{ square?: boolean }>()
const cfg = useSiteConfig()
const avatar = computed(() => assetDisplayUrl(cfg.value.avatar_url))
const failed = ref('')
</script>

<template>
  <img
    v-if="avatar && avatar !== failed"
    :key="avatar"
    :src="avatar"
    :class="[square ? 'rounded-[14px]' : 'rounded-full', 'object-cover ring-2 ring-primary-line shadow-1']"
    alt=""
    loading="lazy"
    decoding="async"
    fetchpriority="low"
    referrerpolicy="no-referrer"
    @error="failed = avatar"
  />
  <SiteLogo v-else :class="square ? 'rounded-[14px]' : 'rounded-full'" />
</template>
