<script setup lang="ts">
import { computed } from 'vue'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'
import { CHAPTER_GROUP_WINDOW, chapterGroupOptions, type ChapterGroup } from '@/lib/comicChapterDirectory'
const props=defineProps<{groups:ChapterGroup[]; selected:number}>()
const emit=defineEmits<{'change':[group:number]}>()
const groupPages=computed(()=>Math.ceil(props.groups.length/CHAPTER_GROUP_WINDOW))
const groupPage=computed(()=>1+Math.floor(props.selected/CHAPTER_GROUP_WINDOW))
const options=computed(()=>chapterGroupOptions(props.groups,props.selected))
function pick(value:number|string){
  const group=Number(value)
  if(Number.isSafeInteger(group)&&group>=0&&group<props.groups.length)emit('change',group)
}
function pickPage(page:number){
  if(Number.isSafeInteger(page)&&page>=1&&page<=groupPages.value)pick((page-1)*CHAPTER_GROUP_WINDOW)
}
</script>

<template>
  <div v-if="groups.length>1" class="comic-chapter-groups flex flex-col gap-2 min-w-0">
    <SelectMenu :model-value="selected" :options="options" block sr-label="选择分卷" @update:model-value="pick"/>
    <div v-if="groupPages>1" class="chapter-group-pages">
      <span class="text-xs text-faint">分卷列表</span>
      <PageNav :page="groupPage" :pages="groupPages" jumpable @change="pickPage"/>
    </div>
  </div>
</template>

<style scoped>
.chapter-group-pages :deep(.pager){padding-top:4px}
</style>
