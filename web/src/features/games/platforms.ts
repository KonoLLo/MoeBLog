import { listPublicAssets } from '@/lib/assets'
import details from './roms.json'

function platform(id: string, label: string, name: string, description: string, formats: string, core = id) {
  return {
    id, label, name, description, core, formats: formats.split(' '),
    cover: `/covers/consoles/${id}.webp`,
    bios: id === 'nds' || id === 'arcade',
    threaded: id === 'psp',
    pad: id !== 'psp' && id !== 'nds',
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
export const extension = (file: string) => file.split('.').pop()!.toLowerCase()
export const accepts = (system: Platform, ext: string) => system.formats.includes(ext) || ext === 'zip' || ext === '7z'
export const romPath = (name: string) => '/roms/' + name.split('/').map(encodeURIComponent).join('/')

const descriptions: Record<string, string> = details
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

export function readLibrary() {
  const files = listPublicAssets('roms')
  const paths = new Map(files.map(path => [path.toLowerCase(),path]))
  return files.flatMap(path => {
    const system = identify(path)
    if (!system) return []
    const file = path.split('/').pop()!
    const title = file.slice(0, file.lastIndexOf('.'))
    const base = path.slice(0, path.lastIndexOf('.')).toLowerCase()
    const cover = ['webp','jpg','png','jpeg','avif'].map(ext => paths.get(base + '.' + ext)).find(Boolean)
    // 两种街机包共用一个入口，旧 MAME 目录仍使用原核心。
    const core = /^mame\//i.test(path) ? 'mame' : system.core
    return [{ path, system, core, file, title, cover, desc: descriptions[path] || system.name + ' · ' + extension(file).toUpperCase() }]
  }).sort((a,b) => a.title.localeCompare(b.title,'zh-CN',{numeric:true}))
}
export type Game = ReturnType<typeof readLibrary>[number]
