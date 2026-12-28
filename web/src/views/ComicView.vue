<script setup lang="ts">
import ComicBrowse from '@/features/comic/ComicBrowse.vue'
import ComicDetail from '@/features/comic/ComicDetail.vue'
import ComicReader from '@/features/comic/ComicReader.vue'
import { useComicPage } from '@/features/comic/useComicPage'

const { stage, browse, detail, reader } = useComicPage()
</script>

<template>
  <ComicReader v-if="stage === 'reader'" :model="reader" />
  <ComicDetail v-else-if="stage === 'detail'" :model="detail" />
  <ComicBrowse v-else :model="browse" />
</template>
