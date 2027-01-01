import { readListenConfig } from '../../../shared/media/listen'
import { linkFormError, linkStatuses } from '../../../shared/friendLinks'
import { backupModules, type BackupModule } from '../../../shared/maintenance/backup'
import { PUBLIC_SITE_CONFIG_KEYS } from '../../lib/site'
import { isBackupPath } from '../../lib/backupPath'
import { normalizeEmbyUrl } from '../../../shared/media/emby'
import { BackupError } from './archive'

// 固定列顺序是备份格式的一部分。新增数据库列时，必须明确决定是否随备份迁移。
// ? 后缀表示可空。配置按用途分别划入两个模块，禁止原样导出整个 site_config。
const configKeys = new Set<string>([
  ...PUBLIC_SITE_CONFIG_KEYS.filter(k => !['maintenance_enabled', 'book_default', 'comic_default'].includes(k)),
  'ai_limit_write', 'ai_limit_generate', 'ai_limit_comment', 'ai_limit_search', 'ai_daily_limit',
  'gemini_key', 'gemini_base', 'ai_model',
  'openlist_url', 'openlist_user', 'openlist_pass', 'openlist_token',
  'img_backend', 'img_webdav_url', 'img_webdav_user', 'img_webdav_pass', 'img_public_base', 'img_tg_token', 'img_tg_chat',
])
const configWhere = 'key IN (' + [...configKeys].map(k => "'" + k + "'").join(',') + ')'
const sourceWhere = "key IN ('book_default','comic_default','_listen_sources','_video_tmdb') OR (key GLOB 'comic_options:[1-9]*' AND substr(key,15) NOT GLOB '*[^0-9]*')"

function table(module: BackupModule, name: string, spec: string, where = '', target = name) {
  const words = spec.split(' ')
  const fields = words.map(word => word.replace(/\?$/, ''))
  const nullable = words.map(word => word.endsWith('?'))
  return { module, name, fields, nullable, where, target }
}

const tables = [
  table('blog', 'posts', 'id slug title content excerpt? category? tags? status pinned views ai_summary? ai_seo? ai_related? ai_generated_at? cover? created_at updated_at'),
  table('blog', 'comments', 'id post_id author content ai_verdict? approved created_at'),
  table('config', 'site_config', 'key value updated_at', configWhere),
  table('sources', 'book_sources', 'id name source_url rule_json enabled is_special sort_order? headers? created_at'),
  table('sources', 'comic_sources', 'id name source_key script enabled is_special image_mode sort_order? headers? created_at'),
  table('sources', 'video_sites', 'id name api_url protocol enabled is_special timeout_ms sort_order? created_at'),
  table('sources', 'source_subscriptions', 'id kind name url'),
  table('sources', 'video_subscriptions', 'id kind name url'),
  table('sources', 'video_subscription_sites', 'subscription_id site_key source_id'),
  table('sources', 'book_source_backups', 'source_id previous applied_hash updated_at'),
  table('sources', 'comic_source_backups', 'source_id previous applied_hash updated_at'),
  table('sources', 'video_source_backups', 'source_id previous applied updated_at'),
  table('sources', 'proxy_rules', 'id domain referer? origin? user_agent?'),
  table('sources', 'emby_servers', 'id name url credential? enabled is_default'),
  table('sources', 'source_config', 'key value updated_at', sourceWhere, 'site_config'),
  // generation 是并发令牌，恢复后在目标库递增，旧设备不能覆盖还原结果。
  table('progress', 'owner_media_progress', 'kind slot item_key payload updated_at'),
  table('images', 'images', 'id name backend remote_key url size mime? thumb_url? thumb_remote_key? created_at'),
  table('images', 'albums', 'id name image_id created_at'),
  table('anime', 'anime', 'id title cover? weekday watched_ep total_ep score? status note? created_at'),
  table('links', 'friend_links', 'id name url description logo note status created_at'),
]

export type BackupTable = typeof tables[number]
export function selectedTables(modules: BackupModule[]) {
  const selected = backupModules(modules)
  return tables.filter(t => selected.includes(t.module))
}
export function lookup(name: string) {
  const t = tables.find(t => t.name === name)
  if (!t) throw new Error('未知备份数据表')
  return t
}
export function backupModuleForTable(name: string) { return lookup(name).module }
export function backupTables(modules: BackupModule[]) {
  const names = new Set(selectedTables(modules).map(t => t.target))
  if (modules.includes('progress')) names.add('owner_media_progress_epoch')
  return [...names]
}

const flags = new Set(['pinned','approved','enabled','is_special','is_default'])
// audio 仅用于保留旧版记录。新听书记录独立存入 listen。
export const progressKinds = ['book','comic','video','audio','listen']
const numbers = new Set([
  'id','post_id','image_id','source_id','subscription_id','views','ai_generated_at','created_at','updated_at',
  'sort_order','timeout_ms','size','weekday','watched_ep','total_ep',
])

export function validateRows(t: BackupTable, rows: unknown[][]) {
  // 固定快照内的格式问题重试也不会改变，只提示表名，不泄露行内容。
  const fail = (): never => { throw new BackupError('备份数据格式错误，请检查数据表 ' + t.name) }
  if (!Array.isArray(rows) || rows.length > 128) fail()
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== t.fields.length) fail()
    t.fields.forEach((key, i) => {
      const v = row[i]
      if (v === null && t.nullable[i]) return
      if (flags.has(key)) {
        if (v !== 0 && v !== 1) fail()
      } else if (key === 'score') {
        if (!Number.isFinite(v)) fail()
      } else if (numbers.has(key) && !(key === 'id' && t.name === 'emby_servers')) {
        if (!Number.isSafeInteger(v) || ((key === 'id' || key.endsWith('_id')) && Number(v) <= 0)) fail()
      } else if (typeof v !== 'string') fail()
    })
    const [first, second, third, fourth] = row as string[]
    if (t.name === 'site_config' && !configKeys.has(first)) fail()
    if (t.name === 'source_config' && !/^(book_default|comic_default|_listen_sources|_video_tmdb|comic_options:[1-9]\d*)$/.test(first)) fail()
    if (t.name === 'source_config' && first === '_listen_sources') {
      try { readListenConfig(JSON.parse(second)) } catch { fail() }
    }
    if (t.name === 'posts' && row[7] !== 'published' && row[7] !== 'draft') fail()
    if (t.name === 'friend_links') {
      const [, name, url, description, logo, note, status] = row as string[]
      if (!linkStatuses.some(s => s === status) || linkFormError({ name, url, description, logo, note })) fail()
    }
    if (t.name === 'owner_media_progress') {
      if (!progressKinds.includes(first) || !['shelf','recent','position'].includes(second)) fail()
      let key: unknown, payload: unknown
      try { key = JSON.parse(third); payload = JSON.parse(fourth) } catch { fail() }
      if (!Array.isArray(key) || payload === null) fail()
    }
    if (t.name === 'emby_servers' && (!third || normalizeEmbyUrl(third) !== third)) fail()
    if (t.name === 'images') {
      if (!['r2','webdav','telegram'].includes(third) || (row[7] === null) !== (row[8] === null)) fail()
      for (const [key, url] of [[fourth, row[4]], [row[8], row[7]]] as const) {
        if (key === null) continue
        if (typeof key !== 'string' || !/^[\w.-]+(?:\/[\w.-]+)*$/.test(key) || key.includes('..')) fail()
        if (third === 'r2' && (isBackupPath(String(key)) || url !== '/api/img/r2/' + key)) fail()
      }
    }
  }
}
