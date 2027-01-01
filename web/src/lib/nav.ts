import {
  Home,
  FileText,
  Film,
  Folder,
  Image,
  BookOpen,
  Headphones,
  BookText,
  Gamepad2,
  Tv,
  Link2,
  UsersRound,
  Sparkles,
  Activity,
} from 'lucide-vue-next'
import type { Component } from 'vue'
import { linkUrl } from '@/lib/siteConfig'

type NavGroup = 'main' | 'more'

export interface NavItem {
  to: string
  label: string
  icon: Component
  newTab?: boolean
}

export interface NavMenuEntry {
  label: string
  url: string
  group: NavGroup
  newTab: boolean
}

export const DEFAULT_NAV_MENU: NavMenuEntry[] = [
  { label: '首页', url: '/', group: 'main', newTab: false },
  { label: '视频', url: '/video/', group: 'main', newTab: false },
  { label: '小说', url: '/read/', group: 'main', newTab: false },
  { label: '漫画', url: '/comic/', group: 'main', newTab: false },
  { label: '网盘', url: '/drive/', group: 'more', newTab: false },
  { label: '相册', url: '/gallery/', group: 'more', newTab: false },
  { label: '文章', url: '/blog/', group: 'more', newTab: false },
  { label: '小游戏', url: '/play/', group: 'more', newTab: false },
  { label: '模拟器', url: '/gba/', group: 'more', newTab: false },
  { label: '监控', url: '/monitor/', group: 'more', newTab: false },
  { label: '友链', url: '/links/', group: 'more', newTab: false },
  { label: '关于', url: '/about/', group: 'more', newTab: false },
]

const ICONS: Record<string, Component> = {
  '/': Home,
  '/video/': Film,
  '/read/': BookText,
  '/comic/': BookOpen,
  '/listen/': Headphones,
  '/drive/': Folder,
  '/gallery/': Image,
  '/blog/': FileText,
  '/play/': Gamepad2,
  '/gba/': Tv,
  '/monitor/': Activity,
  '/links/': UsersRound,
  '/about/': Sparkles,
}

export function resolveNavIcon(url: string): Component {
  return Object.hasOwn(ICONS, url) ? ICONS[url] : Link2
}

/** 酒馆固定在顶部导航的 ✨ 图标，菜单配置里的旧酒馆项统一忽略 */
function isTavernEntry(url: string): boolean {
  return /^\/tavern(?:\/|[?#]|$)/.test(url)
}

export function parseNavEntries(raw?: string): NavMenuEntry[] {
  const fallback = () => DEFAULT_NAV_MENU.map((e) => ({ ...e }))
  if (!raw || !raw.trim()) return fallback()
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return fallback()
    const out: NavMenuEntry[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const label = String((item as Record<string, unknown>).label ?? '').trim().slice(0, 24)
      const url = linkUrl(String((item as Record<string, unknown>).url ?? ''))
      if (!label || !url || isTavernEntry(url) || /^\/music(?:\/|[?#]|$)/.test(url)) continue
      out.push({
        label,
        url,
        group: (item as Record<string, unknown>).group === 'more' ? 'more' : 'main',
        newTab: (item as Record<string, unknown>).newTab === true,
      })
      if (out.length >= 30) break
    }
    return out.length ? out : fallback()
  } catch {
    return fallback()
  }
}

export function parseNavMenu(raw?: string): { main: NavItem[]; more: NavItem[] } {
  const main: NavItem[] = []
  const more: NavItem[] = []
  for (const entry of parseNavEntries(raw)) {
    const item: NavItem = {
      to: entry.url,
      label: entry.label,
      icon: resolveNavIcon(entry.url),
      newTab: entry.newTab,
    }
    if (entry.group === 'more') more.push(item)
    else main.push(item)
  }
  return { main, more }
}
