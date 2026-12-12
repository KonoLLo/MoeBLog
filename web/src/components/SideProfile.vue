<script setup lang="ts">
import { Github, Mail, MessageCircle, Moon, Tv, Twitter } from 'lucide-vue-next'
import Avatar from '@/components/Avatar.vue'
import Hitokoto from '@/components/Hitokoto.vue'
import MusicCard from '@/components/MusicCard.vue'
import { toast } from '@/lib/toast'
</script>

<template>
  <div class="flex flex-col gap-5">
    <section class="card profile">
      <Avatar class="avatar" />
      <div class="mt-3 flex items-center justify-center gap-1.5">
        <b class="text-[17px] font-extrabold">KLein</b>
        <span class="grid size-4 place-items-center rounded-full bg-primary-soft text-primary-deep" title="在线">
          <Moon class="size-2.5" />
        </span>
      </div>
      <p class="mt-0.5 text-center text-[13px] text-faint">沉默是金</p>

      <div class="mt-4 flex justify-center gap-1.5">
        <button class="ico !size-9 bg-surface-2" title="QQ" @click="toast('演示：QQ')">
          <MessageCircle class="size-4" />
        </button>
        <button class="ico !size-9 bg-surface-2" title="bilibili" @click="toast('演示：bilibili')">
          <Tv class="size-4" />
        </button>
        <a
          href="https://github.com/KonoLLo"
          target="_blank"
          rel="noopener noreferrer"
          class="ico !size-9 bg-surface-2"
          title="GitHub"
        >
          <Github class="size-4" />
        </a>
        <button class="ico !size-9 bg-surface-2" title="Twitter" @click="toast('演示：Twitter')">
          <Twitter class="size-4" />
        </button>
        <button class="ico !size-9 bg-surface-2" title="邮箱" @click="toast('演示：邮箱')">
          <Mail class="size-4" />
        </button>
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
