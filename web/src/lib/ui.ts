import { reactive } from 'vue'

/** 全局浮层开关。导航栏和页面都能触发，浮层组件自己监听 */
export const ui = reactive({
  pref: false,
  ai: false,
  search: false,
})
