import { ref } from 'vue'

/**
 * 阅读态开关。漫画/小说翻正文时把它置 true，App 就收起顶部站点导航和头图，
 * 让正文占满视口；退出阅读（回章节/目录/首页）必须置回 false。
 */
export const immersive = ref(false)

// 游戏页需要占满视口，独立于阅读器的切换和退出。
export const gameActive = ref(false)
