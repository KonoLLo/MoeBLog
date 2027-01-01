<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowUpDown, MoreHorizontal } from 'lucide-vue-next'
import { episodeLabel } from './videoQuality'

const props = defineProps<{
  episodes?: { name: string; title?: string }[]
  epIndex: number
  mode?: string
  modeLabel?: string
  hasMore?: boolean
  active: boolean
}>()
const emit = defineEmits<{ select: [index: number] }>()
const epsDesc = ref(false)
const epsMenu = defineModel<boolean>('menu', { default: false })
const epList = ref<HTMLElement>()
const curEp = computed(() => props.episodes?.[props.epIndex])
const epEntries = computed(() => {
  const list = (props.episodes || []).map((e, i) => ({ e, i }))
  return epsDesc.value ? list.reverse() : list
})

watch(() => props.active, active => { if (!active) epsDesc.value = false })
watch(() => [props.epIndex, props.active, epsDesc.value], () => {
  if (props.active) void locateCurrent(false)
}, { immediate: true })

async function locateCurrent(smooth: boolean) {
  epsMenu.value = false
  await nextTick()
  if (props.active) {
    epList.value?.querySelector('.ep.on')?.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'instant' })
  }
}

function choose(index: number) {
  epsMenu.value = false
  emit('select', index)
}
</script>

<template>
  <div>
    <div class="v-subbar">
      <span class="v-subinfo">
        <template v-if="episodes">
          {{ hasMore ? '已加载' : '共' }} {{ episodes.length }} 集<template v-if="curEp"> · 当前 {{ curEp.name }}</template>
        </template>
        <template v-else>选集</template>
        <span v-if="mode" class="v-mode" :class="mode">{{ modeLabel || (mode === 'direct' ? '直连' : '代理') }}</span>
      </span>
      <div class="v-subactions">
        <button
          class="v-ico"
          type="button"
          :aria-label="epsDesc ? '改为正序' : '改为倒序'"
          :title="epsDesc ? '当前倒序，点击改正序' : '当前正序，点击改倒序'"
          @click="epsDesc = !epsDesc"
        >
          <ArrowUpDown class="size-4" />
        </button>
        <div class="v-menu-wrap">
          <button
            class="v-ico"
            type="button"
            aria-label="更多选集操作"
            :aria-expanded="epsMenu"
            @click="epsMenu = !epsMenu"
          >
            <MoreHorizontal class="size-4" />
          </button>
          <div v-if="epsMenu" class="v-menu">
            <button type="button" :disabled="epIndex < 0" @click="locateCurrent(true)">定位当前集</button>
            <button type="button" :disabled="!episodes?.length" @click="choose(0)">从第一集播放</button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="!episodes" class="skel h-40"></div>
    <div v-else-if="!episodes.length" class="empty !py-8">没有播放地址</div>
    <div v-else ref="epList" v-oscroll class="v-eps">
      <button
        v-for="{ e, i } in epEntries"
        :key="i"
        class="ep"
        :class="{ on: i === epIndex }"
        :title="e.title || e.name"
        @click="choose(i)"
      >
        {{ episodeLabel(e.name, i) }}
      </button>
      <slot />
    </div>
  </div>
</template>
