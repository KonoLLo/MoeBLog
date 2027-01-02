import { registerRomAssets } from '@/lib/assets'
import type { Remote } from './moeRom'
import details from './roms.json'
import romAliases from './romAliases.json'

declare const __ROM_FILES__: readonly string[]
const files = __ROM_FILES__
registerRomAssets(files)

function platform(id: string, label: string, name: string, description: string, formats: string, core = id) {
  return {
    id, label, name, description, core, formats: formats.split(' '),
    cover: `consoles/${id}.webp`,
    bios: id === 'nds' || id === 'arcade',
    threaded: id === 'psp',
  }
}

// 顺序与选单的两行一致。id 对应 public/roms 下的目录。
export const platforms = [
  platform('fc', 'FC', '红白机', '插上卡带，重玩红白机', 'nes unif unf fds', 'nes'),
  platform('sfc', 'SFC', '超级任天堂', '打开超任，踏上像素冒险', 'sfc smc fig bs', 'snes'),
  platform('gba', 'GBA', 'Game Boy Advance', '彩屏掌机，装进口袋', 'gba agb bin'),
  platform('psp', 'PSP', 'PlayStation Portable', '宽屏竞速，漂移过弯', 'iso cso pbp elf'),
  platform('nds', 'NDS', 'Nintendo DS', '拿起触笔，双屏解谜', 'nds dsi'),
  platform('arcade', '街机', 'FinalBurn Neo', '投币开局，摇杆搓招', 'zip 7z'),
]
export type Platform = typeof platforms[number]
// 保留平台别名，让 EmulatorJS 继续读取同一平台下已保存的控制和核心设置。
export function gameCore(system: Platform, file: string) {
  if (system.id === 'arcade') {
    // 这两套旧版街机包的文件与 FBNeo 不匹配。
    if (/^1941\.zip$/i.test(file)) return 'mame'
    if (/^dino\.zip$/i.test(file)) return 'fbalpha2012_cps1'
  }
  return system.core
}
export const extension = (file: string) => file.split('.').pop()!.toLowerCase()
export const accepts = (system: Platform, ext: string) => system.formats.includes(ext) || ext === 'zip' || ext === '7z'
export const romPath = (name: string) => '/roms/' + name.split('/').map(encodeURIComponent).join('/')

const descriptions: Record<string, string> = details
const sharedTitles: Record<string, string> = romAliases
const aliases: Record<string, string> = { nes:'fc', snes:'sfc', mame:'arcade', fbneo:'arcade', 街机:'arcade' }
function identify(path: string) {
  const ext = extension(path)
  const folder = path.includes('/') ? path.split('/')[0].toLowerCase() : ''
  const system = platforms.find(p => p.id === (aliases[folder] || folder))
  if (system) return accepts(system, ext) ? system : undefined
  if (folder) return
  // 老版根目录的压缩包和 BIN 仍按 GBA 处理。光盘等有歧义的格式请放平台目录。
  if (['zip','bin'].includes(ext)) return platforms.find(p => p.id === 'gba')
  const matches = platforms.filter(p => p.formats.includes(ext))
  return matches.length === 1 ? matches[0] : undefined
}

const editionLabels: Record<string, string> = {
  简:'简体', 繁:'繁体', JP:'日版', US:'美版', UE:'欧美版', CN:'国版', JU:'日美版', JUE:'日美欧版',
  ACT:'动作', RPG:'角色扮演', STG:'射击', SLG:'策略', PUZ:'益智', TAB:'桌游',
  SPG:'体育', FTG:'格斗', RAC:'竞速', AVG:'冒险', ARPG:'动作角色扮演',
}

// 中文合集用括号标注版本和汉化组。保留完整文件名用于下载和存档。
function editionInfo(stem: string) {
  const title = stem.split(/[（(【\[]/, 1)[0].trim()
  if (!title || title === stem) return { title:stem, edition:'' }
  const tags = stem.slice(title.length).split(/[（()）【】\[\]]/).map(tag => tag.trim())
    .filter(tag => tag && !/^(?:[\d.]+\s*Mb|ETC)$/i.test(tag))
    .map(tag => Object.hasOwn(editionLabels, tag) ? editionLabels[tag] : tag)
  return { title, edition:[...new Set(tags)].join(' · ') }
}

export function readLibrary() {
  const paths = new Map(files.map(path => [path.toLowerCase(),path]))
  const collator = new Intl.Collator('zh-CN', { numeric:true })
  const coverFor = (key: string) => ['webp','jpg','png','jpeg','avif']
    .map(ext => paths.get(key.toLowerCase() + '.' + ext)).find(Boolean)
  return files.flatMap(path => {
    const system = identify(path)
    if (!system) return []
    const file = path.split('/').pop()!
    const stem = file.slice(0, file.lastIndexOf('.'))
    const { title, edition } = extension(file) === 'zip' && ['fc','sfc','gba'].includes(system.id)
      ? editionInfo(stem) : { title:stem, edition:'' }
    // 特定版本可单独指定作品，其次按平台和译名共用封面与简介。
    const base = path.slice(0, -file.length) + title
    const shared = sharedTitles[path] || sharedTitles[base] || base
    const cover = coverFor(path.slice(0, path.lastIndexOf('.'))) || coverFor(shared) || (base !== shared ? coverFor(base) : undefined)
    const desc = descriptions[path] || descriptions[shared] || descriptions[base] || (edition ? '' : system.name + ' · ' + extension(file).toUpperCase())
    // 两种街机包共用一个入口，旧 MAME 目录仍使用原核心。
    const core = /^mame\//i.test(path) ? 'mame' : gameCore(system, file)
    return [{ path, system, core, file, title, edition, cover, desc }]
  }).sort((a,b) => collator.compare(a.title,b.title) || collator.compare(a.file,b.file))
}
export type Game = ReturnType<typeof readLibrary>[number] & { remote?: Remote }
