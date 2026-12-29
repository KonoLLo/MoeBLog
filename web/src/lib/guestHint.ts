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
  invalidateGuestHint()
  try { localStorage.setItem(AUTH_CHANGED, String(Date.now())) } catch {}
}

if (hint) {
  // 从后台恢复或在另一标签登录后，旧文档不再代表当前会话。
  document.addEventListener('visibilitychange', invalidateGuestHint, { once: true })
  window.addEventListener('pagehide', invalidateGuestHint, { once: true })
  window.addEventListener('storage', event => {
    if (event.key === AUTH_CHANGED) invalidateGuestHint()
  })
}
