import { clearEmbyShelfCache } from './embyShelfStorage'

// 只对本次未携带会话的 HTML 生效。没有提示时一律向服务端确认。
export const AUTH_CHANGED = 'moe.owner.auth-changed'
const hint = typeof document === 'undefined' ? null : document.querySelector('meta[name="moe-guest"]')

export function knownGuest(): boolean {
  return !!hint?.isConnected
}

export function invalidateGuestHint() {
  hint?.remove()
}

export function notifyOwnerAuthChanged() {
  clearEmbyShelfCache()
  invalidateGuestHint()
  // storage 事件只通知其他标签，当前页仍可能有跨路由的播放队列。
  window.dispatchEvent(new Event(AUTH_CHANGED))
  try { localStorage.setItem(AUTH_CHANGED, String(Date.now())) } catch {}
}

// 即使当前在文章页，也要响应其他标签页的退出登录或更换影库。
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === AUTH_CHANGED) invalidateGuestHint()
    if (event.key === AUTH_CHANGED || event.key === 'moe.emby.changed') clearEmbyShelfCache()
  })
}

if (hint) {
  clearEmbyShelfCache()
  // 从后台恢复或在另一标签登录后，旧文档不再代表当前会话。
  document.addEventListener('visibilitychange', invalidateGuestHint, { once: true })
  window.addEventListener('pagehide', invalidateGuestHint, { once: true })
}
