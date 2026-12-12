import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import { applyPrefs } from './lib/prefs'
import './styles/main.css'

// 挂载前先落主题和色相，避免首屏闪一下默认配色
applyPrefs()

createApp(App).use(router).mount('#app')
