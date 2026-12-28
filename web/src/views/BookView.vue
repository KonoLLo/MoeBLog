<script setup lang="ts">
import BookBrowse from '@/features/book/BookBrowse.vue'
import BookDetail from '@/features/book/BookDetail.vue'
import BookReader from '@/features/book/BookReader.vue'
import BookSwitchDialog from '@/features/book/BookSwitchDialog.vue'
import { useBookPage } from '@/features/book/useBookPage'

const { stage, browse, detail, reader, switcher } = useBookPage()
</script>

<template>
  <BookReader v-if="stage === 'reader'" :model="reader" />
  <BookDetail v-else-if="stage === 'detail'" :model="detail" />
  <BookBrowse v-else :model="browse" />
  <Teleport to="body">
    <BookSwitchDialog v-if="switcher.visible.value" :model="switcher" />
  </Teleport>
</template>
