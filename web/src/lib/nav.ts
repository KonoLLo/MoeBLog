import {
  Home,
  FileText,
  Film,
  Folder,
  Image,
  BookOpen,
  BookText,
  Gamepad2,
  Martini,
  Tv,
  Link2,
  Sparkles,
  Activity,
} from 'lucide-vue-next'
import type { Component } from 'vue'

export interface NavItem {
  to: string
  label: string
  icon: Component
}

export const NAV: NavItem[] = [
  { to: '/', label: '首页', icon: Home },
  { to: '/drive/', label: '网盘', icon: Folder },
  { to: '/gallery/', label: '相册', icon: Image },
  { to: '/video/', label: '视频', icon: Film },
  { to: '/read/', label: '小说', icon: BookText },
  { to: '/comic/', label: '漫画', icon: BookOpen },
]

export const MORE: NavItem[] = [
  { to: '/tavern/', label: '酒馆', icon: Martini },
  { to: '/blog/', label: '文章', icon: FileText },
  { to: '/play/', label: '小游戏', icon: Gamepad2 },
  { to: '/gba/', label: '模拟器', icon: Tv },
  { to: '/monitor/', label: '监控', icon: Activity },
  { to: '/links/', label: '友链', icon: Link2 },
  { to: '/about/', label: '关于', icon: Sparkles },
]
