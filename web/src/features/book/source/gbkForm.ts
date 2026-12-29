import { fillUrl } from './request'

// TextEncoder 只支持 UTF-8。仅在旧表单首次出现非 ASCII 字符时建反查表。
let mapping: Map<string,string> | undefined
function buildMapping() {
  const decoder = new TextDecoder('gbk')
  const table = new Map<string,string>([['€','%80']])
  const bytes = new Uint8Array(2)
  for (let hi = 0x81; hi <= 0xfe; hi++) {
    bytes[0] = hi
    for (let lo = 0x40; lo <= 0xfe; lo++) {
      if (lo === 0x7f) continue
      bytes[1] = lo
      const char = decoder.decode(bytes)
      if (char.length === 1 && char !== '\ufffd' && !table.has(char)) {
        table.set(char, ('%' + hi.toString(16) + '%' + lo.toString(16)).toUpperCase())
      }
    }
  }
  return table
}

function gbkByte(char:string) {
  mapping ??= buildMapping()
  const bytes = mapping.get(char)
  if (!bytes) throw Error('搜索词含有该书源的 GBK 编码不支持的字符')
  return bytes
}

function encodeKey(key:string) {
  return Array.from(key, char => char.charCodeAt(0) < 128 ? encodeURIComponent(char) : gbkByte(char)).join('')
}

export function gbkFormBody(body:string, key:string, page:number, scripted:boolean) {
  // 有些脚本已将原始 key 拼成独立表单值。先整体编码以免 &、+ 等拆成新字段。
  if (scripted && key) {
    const start = body.indexOf('=' + key)
    const end = start + key.length + 1
    if (start >= 0 && (end === body.length || body[end] === '&')) {
      body = body.slice(0,start + 1) + encodeKey(key) + body.slice(end)
    }
  }
  return fillUrl(body,key,page,encodeKey).replace(/[^\x00-\x7f]/gu, gbkByte)
}
