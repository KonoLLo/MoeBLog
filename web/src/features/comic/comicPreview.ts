import { publicImageUrl } from '@/features/book/source/legadoAddress.ts'
import { throwIfAborted } from '@/lib/abort.ts'
import { MAX_PUBLIC_IMAGE_BYTES } from '@/features/reader/publicBookImage.ts'

export const MAX_PREVIEW_ITEMS = 144
export const PREVIEW_PAGE_SIZE = 12
export const PREVIEW_LOW_PAGE_SIZE = 6
export const MAX_PREVIEW_SIDE = 8192
export const MAX_PREVIEW_PIXELS = 8_000_000
export const LOW_PREVIEW_PIXELS = 4_000_000
const MAX_OUTPUT_SIDE = 320
const MAX_COORD_LENGTH = 12

export interface PixelRange { start: number; end: number }
export interface PreviewEntry {
  url: string
  index: number
  x?: PixelRange
  y?: PixelRange
}

function parseRange(value: string): PixelRange | null {
  const parts = value.split('-')
  if (parts.length !== 2 || parts.some(p => p.length > MAX_COORD_LENGTH || !/^\d+(?:\.\d+)?$/.test(p))) return null
  const [start, end] = parts.map(Number)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > MAX_PREVIEW_SIDE) return null
  return { start, end }
}

function publicPreviewUrl(address: string): string | null {
  const url = publicImageUrl(address.startsWith('//') ? 'https:' + address : address)
  if (!url) return null
  try {
    return /\.(?:png|jpe?g|webp)$/i.test(decodeURIComponent(new URL(url).pathname)) ? url : null
  } catch {
    return null
  }
}

/** Only a terminal crop suffix is an inert local instruction, not part of the network URL. */
export function parsePreviewEntry(
  raw: unknown,
  index: number,
  resolveAddress = publicPreviewUrl,
): PreviewEntry | null {
  if (typeof raw !== 'string' || !raw || raw.length > 4200 || /[\x00-\x20\x7f\\]/.test(raw)) return null
  let address = raw
  const crop: Pick<PreviewEntry,'x'|'y'> = {}
  const at = raw.lastIndexOf('@')
  if (at >= 0 && /^[xy]=/.test(raw.slice(at + 1))) {
    address = raw.slice(0, at)
    // A second apparent crop suffix is ambiguous, never send it as a URL.
    if (/@[xy]=/.test(address)) return null
    const parts = raw.slice(at + 1).split('&')
    if (parts.length > 2) return null
    for (const part of parts) {
      const match = /^([xy])=(.+)$/.exec(part)
      if (!match) return null
      const axis = match[1] as 'x'|'y'
      const range = parseRange(match[2])
      if (crop[axis] || !range) return null
      crop[axis] = range
    }
  }
  const url = resolveAddress(address)
  return url ? { url, index, ...crop } : null
}

export function previewEntries(raw: unknown, resolveAddress = publicPreviewUrl): {
  entries: PreviewEntry[]; skipped: number; truncated: boolean
} {
  if (!Array.isArray(raw)) return { entries: [], skipped: 0, truncated: false }
  const entries: PreviewEntry[] = []
  const limit = Math.min(raw.length, MAX_PREVIEW_ITEMS)
  let skipped = 0
  for (let i = 0; i < limit; i++) {
    const entry = parsePreviewEntry(raw[i], i, resolveAddress)
    if (entry) entries.push(entry)
    else skipped++
  }
  return { entries, skipped, truncated: raw.length > limit }
}

interface Size { width: number; height: number }

function fourcc(bytes: Uint8Array, at: number, text: string) {
  if (at < 0 || at + text.length > bytes.length) return false
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false
  return true
}

/** Preflight static PNG/JPEG/WebP dimensions before creating decoded pixels.
 * Reject animation, ambiguous frame sizes, and unknown raster variants rather
 * than rely on a successful full-size decode. The 8 MiB byte guard is upstream. */
export function previewRasterSize(bytes: Uint8Array, mime: string): Size | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = bytes.length
  if (mime === 'image/png') {
    if (n < 33 || v.getUint32(0) !== 0x89504e47 || v.getUint32(4) !== 0x0d0a1a0a ||
        v.getUint32(8) !== 13 || !fourcc(bytes, 12, 'IHDR')) return null
    const size={width:v.getUint32(16),height:v.getUint32(20)}
    let data=false
    // Only one image header and no APNG frame declarations.
    for(let at=8;at+12<=n;){
      const length=v.getUint32(at),type=at+4,end=at+12+length
      if(end>n)return null
      if(at!==8&&fourcc(bytes,type,'IHDR'))return null
      if(fourcc(bytes,type,'acTL')||fourcc(bytes,type,'fcTL')||fourcc(bytes,type,'fdAT'))return null
      if(fourcc(bytes,type,'IDAT'))data=true
      if(fourcc(bytes,type,'IEND'))return data&&length===0&&end===n?size:null
      at=end
    }
    return null
  }
  if (mime === 'image/jpeg') {
    if (n < 4 || v.getUint16(0) !== 0xffd8) return null
    const sof = new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf])
    let size:Size|null=null,at=2,scan=false,sawScan=false
    // Skip segment data and scan stuffed entropy bytes; reject a second size
    // marker or DNL (height may otherwise be declared after the initial SOF).
    while(at<n){
      if(scan){
        while(at<n&&bytes[at]!==0xff)at++
        if(at+1>=n)return null
        const markerAt=at
        while(at<n&&bytes[at]===0xff)at++
        const marker=bytes[at]
        if(marker===0||marker>=0xd0&&marker<=0xd7){at++;continue}
        at=markerAt;scan=false
      }
      if(bytes[at++]!==0xff)return null
      while(at<n&&bytes[at]===0xff)at++
      if(at>=n)return null
      const marker=bytes[at++]
      if(marker===0xd9)return size&&sawScan&&at===n?size:null
      if(marker===0xd8||marker===0xdc||marker===0x00)return null
      if(marker===0x01||marker>=0xd0&&marker<=0xd7)continue
      if(at+2>n)return null
      const length=v.getUint16(at)
      if(length<2||at+length>n)return null
      if(sof.has(marker)){
        if(size||length<8)return null
        size={height:v.getUint16(at+3),width:v.getUint16(at+5)}
      }
      if(marker===0xda){
        if(!size)return null
        scan=true;sawScan=true
      }
      at+=length
    }
    return null
  }
  if (mime === 'image/webp') {
    if (n < 20 || !fourcc(bytes,0,'RIFF') || !fourcc(bytes,8,'WEBP')) return null
    const end=v.getUint32(4,true)+8
    if(end!==n||end<20)return null
    let canvas:Size|null=null,codec:Size|null=null,at=12
    while(at+8<=end){
      const length=v.getUint32(at+4,true),p=at+8
      if(p+length+(length&1)>end)return null
      if(fourcc(bytes,at,'ANIM')||fourcc(bytes,at,'ANMF'))return null
      if(fourcc(bytes,at,'VP8X')){
        if(canvas||codec||length!==10||bytes[p]&2)return null
        const dim=(i:number)=>1+bytes[i]+bytes[i+1]*256+bytes[i+2]*65536
        canvas={width:dim(p+4),height:dim(p+7)}
      }else if(fourcc(bytes,at,'VP8L')){
        if(codec||length<5||bytes[p]!==0x2f)return null
        const bits=v.getUint32(p+1,true)
        codec={width:1+(bits&0x3fff),height:1+((bits>>>14)&0x3fff)}
      }else if(fourcc(bytes,at,'VP8 ')){
        if(codec||length<10||bytes[p+3]!==0x9d||bytes[p+4]!==1||bytes[p+5]!==0x2a)return null
        codec={width:v.getUint16(p+6,true)&0x3fff,height:v.getUint16(p+8,true)&0x3fff}
      }
      at=p+length+(length&1)
    }
    if(at!==end||!codec||canvas&&(codec.width!==canvas.width||codec.height!==canvas.height))return null
    return codec
  }
  return null
}

export function allowedPreviewSize(size: Size | null, maxPixels = MAX_PREVIEW_PIXELS): boolean {
  return !!size && Number.isSafeInteger(size.width) && Number.isSafeInteger(size.height) &&
    size.width > 0 && size.height > 0 && size.width <= MAX_PREVIEW_SIDE &&
    size.height <= MAX_PREVIEW_SIDE && size.width * size.height <= Math.min(maxPixels, MAX_PREVIEW_PIXELS)
}

export function previewBounds(entry: PreviewEntry, size: Size) {
  const x = entry.x ?? { start: 0, end: size.width }
  const y = entry.y ?? { start: 0, end: size.height }
  if (!Number.isFinite(x.start) || !Number.isFinite(x.end) || !Number.isFinite(y.start) || !Number.isFinite(y.end) ||
      x.start < 0 || y.start < 0 || x.end <= x.start || y.end <= y.start || x.end > size.width || y.end > size.height) return null
  const width = x.end-x.start, height = y.end-y.start
  const scale = Math.min(1,MAX_OUTPUT_SIDE/Math.max(width,height))
  return { x:x.start, y:y.start, width, height, outWidth:Math.max(1,Math.round(width*scale)), outHeight:Math.max(1,Math.round(height*scale)) }
}

export async function decodePreview(blob: Blob, signal: AbortSignal, maxPixels = MAX_PREVIEW_PIXELS): Promise<ImageBitmap> {
  throwIfAborted(signal)
  if(!blob.size||blob.size>MAX_PUBLIC_IMAGE_BYTES)throw new Error('预览图片大小超限')
  const bytes = new Uint8Array(await blob.arrayBuffer())
  throwIfAborted(signal)
  const size = previewRasterSize(bytes, blob.type)
  if (!allowedPreviewSize(size, maxPixels)) throw new Error('不支持或过大的预览图片')
  const bitmap = await createImageBitmap(blob)
  try {
    throwIfAborted(signal)
    if (!allowedPreviewSize(bitmap, maxPixels)) throw new Error('预览图片尺寸超限')
    // Real decoded dimensions are authoritative for crop bounds; allow a
    // JPEG orientation swap but never an unanticipated larger image.
    if (!size || bitmap.width*bitmap.height !== size.width*size.height) throw new Error('预览图片尺寸不一致')
    return bitmap
  } catch (error) {
    bitmap.close()
    throw error
  }
}

export async function renderPreview(bitmap: ImageBitmap, entry: PreviewEntry, signal: AbortSignal): Promise<Blob> {
  throwIfAborted(signal)
  const bounds = previewBounds(entry, bitmap)
  if (!bounds) throw new Error('预览裁剪超出图片实际尺寸')
  const canvas = document.createElement('canvas')
  canvas.width = bounds.outWidth
  canvas.height = bounds.outHeight
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法显示预览')
    ctx.drawImage(bitmap,bounds.x,bounds.y,bounds.width,bounds.height,0,0,bounds.outWidth,bounds.outHeight)
    const result = await new Promise<Blob|null>(resolve => canvas.toBlob(resolve,'image/png'))
    throwIfAborted(signal)
    if (!result) throw new Error('无法显示预览')
    return result
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
