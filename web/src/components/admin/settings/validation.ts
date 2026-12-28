import { linkUrl } from '@/lib/siteConfig'
import type { TabId } from './fields'
import type { NavMenuEntry } from '@/lib/nav'

function validateTavern(form: Record<string, string>): string {
  const raw = (form.tavern_url || '').trim()
  if (!raw) return ''
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '酒馆地址只支持 http(s) 链接'
    if (u.username || u.password) return '酒馆地址不能包含用户名或密码'
  } catch {
    return '酒馆地址格式不正确'
  }
  return ''
}

function validateOptionalHttp(form: Record<string, string>, key: 'image_proxy' | 'bangumi_api' | 'asset_cdn_base', label: string): string {
  const raw = (form[key] || '').trim()
  if (!raw) return ''
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return `${label}只支持 http(s) 链接`
  } catch {
    return `${label}格式不正确`
  }
  return ''
}

function validateNav(navItems: NavMenuEntry[]): string {
  let count = 0
  for (const item of navItems) {
    const label = item.label.trim()
    const url = item.url.trim()
    if (!label && !url) continue
    if (!label) return '导航菜单里有未填写名称的项'
    if (!url || !linkUrl(url)) return `导航链接不合法：${url || '（空）'}`
    count++
  }
  if (!count) return '导航菜单至少保留一项'
  if (count > 30) return '导航菜单最多 30 项'
  return ''
}

export function validateSettings(
  form: Record<string, string>,
  navItems: NavMenuEntry[],
): { tab: TabId; message: string } | undefined {
  const navError = validateNav(navItems)
  if (navError) return { tab: 'nav', message: navError }

  const integrationError = validateTavern(form)
    || validateOptionalHttp(form, 'image_proxy', '图片代理地址')
    || validateOptionalHttp(form, 'bangumi_api', 'Bangumi 接口地址')
    || validateOptionalHttp(form, 'asset_cdn_base', '资源 CDN 基址')
  if (integrationError) return { tab: 'integrations', message: integrationError }
}
