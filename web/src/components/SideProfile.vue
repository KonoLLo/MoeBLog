<script setup lang="ts">
import { computed } from 'vue'
import { Github, Mail, MessageCircle, Moon, Tv, Twitter } from 'lucide-vue-next'
import Avatar from '@/components/Avatar.vue'
import Hitokoto from '@/components/Hitokoto.vue'
import MusicCard from '@/components/MusicCard.vue'
import { useSiteConfig } from '@/lib/siteConfig'

const cfg = useSiteConfig()

/** 后台配了地址才显示，没配的图标不占位 */
const socials = computed(() => {
  const c = cfg.value
  return [
    { key: 'qq', title: 'QQ', icon: MessageCircle, href: c.social_qq },
    { key: 'bilibili', title: 'bilibili', icon: Tv, href: c.social_bilibili },
    { key: 'github', title: 'GitHub', icon: Github, href: c.social_github },
    { key: 'twitter', title: 'Twitter', icon: Twitter, href: c.social_twitter },
    { key: 'email', title: '邮箱', icon: Mail, href: c.social_email },
  ].filter((s) => s.href)
})
</script>

<template>
  <div class="flex flex-col gap-5">
    <section class="card profile">
      <Avatar class="avatar" :src="cfg.avatar_url" />
      <div class="mt-3 flex items-center justify-center gap-1.5">
        <b class="text-[17px] font-extrabold">{{ cfg.profile_name || 'KLein' }}</b>
        <span class="grid size-4 place-items-center rounded-full bg-primary-soft text-primary-deep" title="在线">
          <Moon class="size-2.5" />
        </span>
      </div>
      <p v-if="cfg.profile_bio" class="mt-0.5 text-center text-[13px] text-faint">{{ cfg.profile_bio }}</p>

      <div v-if="socials.length" class="mt-4 flex justify-center gap-1.5">
        <a
          v-for="s in socials"
          :key="s.key"
          :href="s.href"
          target="_blank"
          rel="noopener noreferrer"
          class="ico !size-9 bg-surface-2"
          :title="s.title"
        >
          <component :is="s.icon" class="size-4" />
        </a>
      </div>
    </section>

    <Hitokoto />
    <MusicCard />
  </div>
</template>

<style scoped>
.profile {
  padding: 20px 18px 22px;
}
.avatar {
  width: 100%;
  aspect-ratio: 1;
  border-radius: var(--r-l);
}
</style>
