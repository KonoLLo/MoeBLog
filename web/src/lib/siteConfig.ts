import { ref } from 'vue'
import { api } from '@/lib/api'

export interface SiteConfig {
  site_name?: string
  site_slogan?: string
  profile_name?: string
  profile_bio?: string
  avatar_url?: string
  social_github?: string
  social_bilibili?: string
  social_twitter?: string
  social_qq?: string
  social_email?: string
}

const config = ref<SiteConfig>({})
let pending: Promise<void> | null = null

/** 全站共用一份配置，谁先调用谁去拉；失败就下次再试，不卡渲染 */
export function useSiteConfig() {
  if (!pending) {
    pending = api<SiteConfig>('/api/site-config')
      .then((d) => {
        config.value = d || {}
      })
      .catch(() => {
        pending = null
      })
  }
  return config
}
