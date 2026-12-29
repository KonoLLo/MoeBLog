/** 源站用错 Content-Type（如 application/octet-stream）时，按文件头还原真实图片类型 */
export function sniffImageMime(buf: ArrayBuffer): string | null {
  const b = new Uint8Array(buf, 0, Math.min(buf.byteLength, 64))
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to))
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (
    b.length >= 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) return 'image/png'
  if (b.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'image/gif'
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (b.length >= 12 && ascii(4, 8) === 'ftyp') {
    const boxSize = b[0] * 0x1000000 + (b[1] << 16) + (b[2] << 8) + b[3]
    const end = Math.min(b.length, boxSize >= 16 ? boxSize : b.length)
    const brands = [ascii(8, 12)]
    for (let off = 16; off + 4 <= end; off += 4) brands.push(ascii(off, off + 4))
    if (brands.some((brand) => /^(?:avif|avis)$/.test(brand))) return 'image/avif'
    if (brands.some((brand) => /^(?:heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(brand))) return 'image/heic'
  }
  return null
}
