// 保留整个目录，包括编码后的路径。不能让图床接口读、覆盖或删除维护对象。
export const BACKUP_ROOT = '__moeblog_backups__/'
export function isBackupPath(input: string) {
  let value = input
  for (let i=0; i<4; i++) {
    if (value.toLowerCase().includes(BACKUP_ROOT.slice(0,-1))) return true
    if (!value.includes('%')) return false
    try { value = decodeURIComponent(value) } catch { return true }
  }
  return true
}
