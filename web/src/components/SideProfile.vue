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
      <div class="name flex items-center justify-center gap-1.5">
        <b>{{ cfg.profile_name || 'KLein' }}</b>
        <span class="grid size-[18px] place-items-center rounded-full bg-primary-soft text-primary-deep" title="在线">
          <Moon class="size-3" />
        </span>
      </div>
      <p v-if="cfg.profile_bio" class="bio">{{ cfg.profile_bio }}</p>

      <div v-if="socials.length" class="mt-4 flex flex-wrap justify-center gap-2.5">
        <a
          v-for="s in socials"
          :key="s.key"
          :href="s.href"
          target="_blank"
          rel="noopener noreferrer"
          class="ico"
          :title="s.title"
        >
          <component :is="s.icon" class="size-[18px]" />
        </a>
      </div>
    </section>

    <Hitokoto />
    <MusicCard />
  </div>
</template>

<style scoped>
.profile {
  padding: 22px 18px 24px;
  text-align: center;
}

/* 头像居中留边，不铺满整行；白描边 + 柔影把它从卡片底色里提出来 */
.avatar {
  width: 132px;
  height: 132px;
  margin: 0 auto;
  border-radius: 26px;
  border: 4px solid var(--surface);
  box-shadow:
    0 0 0 1px color-mix(in oklch, var(--primary) 22%, transparent),
    0 6px 18px -6px color-mix(in oklch, var(--primary) 40%, transparent);
  object-fit: cover;
}

.name {
  margin-top: 12px;
  font-size: 18px;
  font-weight: 800;
  letter-spacing: 0.2px;
}

.bio {
  margin-top: 4px;
  font-size: 13px;
  color: var(--faint);
}

/* 社交图标：主色浅底方块，悬浮变实心 */
.ico {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 14px;
  background: var(--primary-soft);
  color: var(--primary-deep);
  transition:
    transform var(--dur) var(--ease-out),
    background var(--dur) var(--ease-out),
    color var(--dur) var(--ease-out);
}
.ico:hover {
  transform: translateY(-2px);
  background: var(--primary);
  color: var(--on-primary);
}
</style>
