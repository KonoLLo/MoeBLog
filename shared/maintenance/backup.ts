export const BACKUP_MODULES = [
  { id: 'blog', label: '文章与评论', description: '含草稿、AI 摘要和待审核评论，恢复时重建全文索引。' },
  { id: 'config', label: '站点配置', description: '含外观、自定义代码、AI、网盘和图床配置及凭据。保留当前管理员、签名密钥与维护开关。' },
  { id: 'sources', label: '内容源与订阅', description: '含书源、漫画源、视频源、订阅及回滚记录、代理规则、Emby 和 TMDB 授权。' },
  { id: 'progress', label: '书架与进度', description: '管理员的书架、收藏、阅读及观看进度。' },
  { id: 'images', label: '图片与相册', description: '原图、缩略图的索引和相册关联。图片文件需另行备份。' },
  { id: 'anime', label: '追番记录', description: '番剧、观看集数、评分和备注。' },
  { id: 'links', label: '友链申请', description: '含已公开的友链、待审核和已拒绝的申请及申请说明。' },
] as const

export type BackupModule = typeof BACKUP_MODULES[number]['id']

export function backupModules(input: unknown): BackupModule[] {
  if (!Array.isArray(input) || !input.length) throw new Error('请至少选择一个备份模块')
  const selected = BACKUP_MODULES.map(m => m.id).filter(id => input.includes(id))
  if (selected.length !== input.length) throw new Error('备份模块无效或重复')
  return selected
}
