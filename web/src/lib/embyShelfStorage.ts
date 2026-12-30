export const EMBY_SHELF_KEY = 'moe.emby.shelf.v1'

export function clearEmbyShelfCache() {
  try { sessionStorage.removeItem(EMBY_SHELF_KEY) } catch { /* 禁用浏览器存储时仅使用当前视图。 */ }
}
