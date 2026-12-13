<script setup lang="ts">
import { computed } from 'vue'
import { Github, Mail, MessageCircle, Tv, Twitter } from 'lucide-vue-next'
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
  <!-- 侧栏三个视觉层级：个人介绍 / 一言 / 音乐 -->
  <div class="flex flex-col gap-4">
    <section class="card profile">
      <Avatar class="avatar" :src="cfg.avatar_url" />

      <div class="name">
        <b>{{ cfg.profile_name || 'KLein' }}</b>
        <span class="online" title="在线"><i></i>在线</span>
      </div>
      <p v-if="cfg.profile_bio" class="bio">{{ cfg.profile_bio }}</p>

      <div v-if="socials.length" class="socials">
        <a
          v-for="s in socials"
          :key="s.key"
          :href="s.href"
          target="_blank"
          rel="noopener noreferrer"
          class="ico"
          :title="s.title"
        >
          <component :is="s.icon" class="size-[17px]" />
        </a>
      </div>
    </section>

    <Hitokoto />
    <MusicCard />
  </div>
</template>

<style scoped>
.profile {
  padding: 22px 18px 20px;
  text-align: center;
}

/* 头像 104px（设计案建议 96–120），圆形，外圈一圈主色细线 */
.avatar {
  width: 104px;
  height: 104px;
  margin: 0 auto;
  object-fit: cover;
}

.name {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 12px;
}
.name b {
  font-size: 17px;
  font-weight: 700;
}
.online {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--color-text-subtle);
}
.online i {
  width: 6px;
  height: 6px;
  border-radius: var(--r-full);
  background: var(--ok);
}

.bio {
  margin-top: 4px;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--color-text-muted);
}

.socials {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 14px;
}
.ico {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: var(--r-full);
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  transition:
    background var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out),
    transform var(--dur-fast) var(--ease);
}
.ico:hover {
  background: var(--color-primary-soft);
  color: var(--color-primary);
  transform: translateY(-2px);
}
.ico:active {
  transform: scale(0.94);
}
</style>
