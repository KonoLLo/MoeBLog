import { NextChapter } from '@/lib/mediaTasks'
import { onBeforeUnmount, ref, watch, watchEffect } from 'vue'
import { immersive } from '@/lib/immersive'
import { RequestScope } from '@/lib/abort'
import { TTL } from '@/lib/sessionCache'

export type Stage = 'home' | 'browse' | 'section' | 'detail' | 'reader' | 'results'

// 每个路由实例独立持有页面状态和请求。离开阅读器时取消正文和预取，卸载时清理全部任务。
export function useBookNavigation() {
  const stage = ref<Stage>('home')

  const err = ref('')

  const showSet = ref(false)
  const showToc = ref(false)
  const switching = ref(false)
  const cleaning = ref(false)
  const annotating = ref(false)
  const chromeVisible = ref(true)

  const bootScope = new RequestScope()
  const pickScope = new RequestScope()
  const categoryScope = new RequestScope()
  const searchScope = new RequestScope()
  const detailScope = new RequestScope()
  const readerScope = new RequestScope()
  // 小说预取的是正文，按正文缓存期限移交，避免慢源超过一分钟就被取消重拉。
  const prefetchScope = new NextChapter<string>(TTL.content)

  // 正文页收起站点导航和头图，换全屏阅读；退出阅读态就恢复
  watch(stage, (s) => {
    immersive.value = s === 'reader'
    if (s !== 'reader') {
      readerScope.abort()
      prefetchScope.abort()
      showSet.value = false
      showToc.value = false
      cleaning.value = false
      annotating.value = false
      chromeVisible.value = true
    }
  })

  onBeforeUnmount(() => {
    bootScope.abort()
    pickScope.abort()
    categoryScope.abort()
    searchScope.abort()
    detailScope.abort()
    readerScope.abort()
    prefetchScope.abort()
    immersive.value = false
    document.body.style.removeProperty('--reader-bg')
    document.body.style.removeProperty('--reader-scheme')
    document.documentElement.style.overflow = ''
  })

  /**
   * 设置面板打开时收起滚动条。
   * 滚动条轨道是浏览器画在页面内容之上的，遮罩再宽也盖不到它，只能让它先别出现。
   */
  watchEffect(() => {
    const lock = switching.value || (stage.value === 'reader' && (showSet.value || showToc.value || cleaning.value || annotating.value))
    document.documentElement.style.overflow = lock ? 'hidden' : ''
  })

  function stopPageRequests() {
    categoryScope.abort()
    detailScope.abort()
    readerScope.abort()
    prefetchScope.abort()
  }

  return {
    stage, err, showSet, showToc, switching, cleaning, annotating, chromeVisible, bootScope, pickScope,
    categoryScope, searchScope, detailScope, readerScope, prefetchScope,
    stopPageRequests,
  }
}

export type BookNavigation = ReturnType<typeof useBookNavigation>
