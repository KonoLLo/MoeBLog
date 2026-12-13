import { ref } from 'vue'
import { api } from '@/lib/api'

export interface SiteConfig {
  site_name?: string
  site_slogan?: string
  profile_name?: string
  profile_bio?: string
  profile_url?: string
  avatar_url?: string
  social_github?: string
  social_bilibili?: string
  social_twitter?: string
  social_qq?: string
  social_email?: string
  /** 在线状态：'false' 才关，其余一律显示 */
  status_enable?: string
  status_current?: string
  status_text_online?: string
  status_text_energetic?: string
  status_text_emo?: string
  status_text_study?: string
  status_text_busy?: string
  status_text_dnd?: string
  status_text_sleep?: string
  status_text_away?: string
  hitokoto_api?: string
  hitokoto_fallback_text?: string
  hitokoto_fallback_source?: string
  /** 一行一个 model3.json 地址；留空用 load.js 内置的 Diana / Ava */
  live2d_model?: string
  live2d_enabled?: string
  /**
   * 后台自定义 HLS 去广告规则：一段 JS，约定定义 `function run(m3u8) { return 改后的字符串 }`。
   * 空串用内置规则；执行报错或返回值不像播放列表也退回内置规则。
   */
  ad_filter_code?: string
}

const config = ref<SiteConfig>({})
let pending: Promise<SiteConfig> | null = null

/** 需要「等配置到手再决定做什么」的调用方用这个；只读展示用 useSiteConfig */
export function loadSiteConfig(): Promise<SiteConfig> {
  if (!pending) {
    pending = api<SiteConfig>('/api/site-config')
      .then((d) => {
        config.value = d || {}
        return config.value
      })
      .catch(() => {
        // 失败就下次再试，不卡渲染
        pending = null
        return config.value
      })
  }
  return pending
}

/** 全站共用一份配置，谁先调用谁去拉 */
export function useSiteConfig() {
  loadSiteConfig()
  return config
}
