<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { ArrowUp } from 'lucide-vue-next'

const show = ref(false)

function onScroll() {
  show.value = scrollY > 360
}

function toTop() {
  scrollTo({ top: 0, behavior: 'smooth' })
}

onMounted(() => addEventListener('scroll', onScroll, { passive: true }))
onBeforeUnmount(() => removeEventListener('scroll', onScroll))
</script>

<template>
  <Transition name="pop">
    <!-- 放右下角：看板娘在左下角 -->
    <button
      v-if="show"
      class="back-top fixed bottom-7 right-7 z-40 grid size-11 place-items-center rounded-[var(--r-s)] border border-line bg-surface/85 text-dim shadow-2 backdrop-blur-xl transition-all duration-200 hover:-translate-y-1 hover:border-primary-line hover:text-primary"
      title="回到顶部"
      @click="toTop"
    >
      <ArrowUp class="size-[18px]" />
    </button>
  </Transition>
</template>
