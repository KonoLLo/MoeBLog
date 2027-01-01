import { isPublicHost } from './validation/publicHost'

export const linkLimits = { name: 40, url: 500, description: 160, logo: 1000, note: 500 }
export const linkStatuses = ['pending', 'approved', 'rejected'] as const
export type LinkStatus = typeof linkStatuses[number]
export interface FriendLink {
  id: number
  name: string
  url: string
  description: string
  logo: string
}
export type LinkForm = Omit<FriendLink, 'id'> & { note: string }
export type LinkApplication = FriendLink & { note: string; status: LinkStatus; created_at: number }
export interface LinkPage<T> { items: T[]; hasNext: boolean }

export function linkAddress(value: string, logo = false): string {
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return ''
  try {
    const url = new URL(value)
    if (url.username || url.password || !isPublicHost(url.hostname)) return ''
    if (logo && url.protocol !== 'https:') return ''
    return url.href.length <= (logo ? linkLimits.logo : linkLimits.url) ? url.href : ''
  } catch { return '' }
}

export function linkFormError(form: LinkForm): string {
  if (!form.name.trim() || form.name.length > linkLimits.name) return '请填写网站名称，最多 40 个字'
  if (!linkAddress(form.url.trim())) return '请填写以 https:// 或 http:// 开头的公开网站地址'
  if (!form.description.trim() || form.description.length > linkLimits.description) return '请填写网站简介，最多 160 个字'
  if (form.logo.trim() && !linkAddress(form.logo.trim(), true)) return '请填写以 https:// 开头的公开 Logo 图片地址，或留空'
  if (form.note.length > linkLimits.note) return '申请说明最多 500 个字'
  return ''
}
