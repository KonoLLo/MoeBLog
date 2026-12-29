// Venera 书源兼容层。书源脚本在这里执行，拿不到浏览器 DOM，只能用下面注入的 API。
// 网络请求走本站的 /proxy/fetch 转发；HTML 解析用 linkedom（Worker 里没有 DOMParser）；
// 加密用 SubtleCrypto。
import { createSourceUI, answerPrompt, sourceSettings, invalidSetting } from './venera-options.js'
import { DOMParser } from '/vendor/linkedom-worker.js'
import { digestBytes, hmacBytes } from '/vendor/venera-digest-4.2.0.js'

// 内部请求先拿到原生 fetch，再封锁书源脚本对全局网络能力的直接访问。
// 合法书源的网络请求仍然通过注入的 fetch / createNetwork 走本站代理。
const rawFetch = self.fetch.bind(self)
// Public proxy/sign requests must never carry the browser's site session.
let remainingRequests = Infinity
let diagnosticFailure
const nativeFetch = async (input, init = {}) => {
  if (diagnosticFailure) throw diagnosticFailure
  if (remainingRequests <= 0) {
    diagnosticFailure = Error('诊断请求已达上限')
    throw diagnosticFailure
  }
  remainingRequests--
  const res = await rawFetch(input, { ...init, credentials: 'omit' })
  // 诊断用独立 Worker。被限流或拒绝后即便脚本吞掉异常也不再发起请求。
  if (remainingRequests !== Infinity && [401, 403, 429].includes(res.status)) {
    void res.body?.cancel().catch(() => {})
    diagnosticFailure = Error('HTTP ' + res.status)
    throw diagnosticFailure
  }
  return res
}
const respond = self.postMessage.bind(self)
// 仅宿主模块可创建固定地址的计算线程，漫画源仍看不到 Worker 构造函数。
const ComputeWorker = self.Worker
const computeUrl = new URL('venera-compute.js', self.location.href)
computeUrl.search = self.location.search
for (const name of [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts',
  'Worker', 'SharedWorker', 'caches', 'indexedDB',
  'WebTransport', 'RTCPeerConnection', 'BroadcastChannel', 'postMessage',
]) {
  // Defense in depth, not a separate untrusted-code VM. Hide inherited capabilities too.
  for (let owner = self; owner; owner = Object.getPrototypeOf(owner)) {
    if (owner !== self && !Object.prototype.hasOwnProperty.call(owner, name)) continue
    try { Object.defineProperty(owner, name, {value:undefined,writable:false,configurable:false}) } catch {}
  }
}

/* ---------------- 工具 ---------------- */
const enc = new TextEncoder()
const dec = new TextDecoder()

function toBuf(v) {
  if (v instanceof ArrayBuffer) return v
  if (ArrayBuffer.isView(v)) return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)
  // Byte buffers supplied by another realm are still bytes, not "[object ArrayBuffer]".
  if (Object.prototype.toString.call(v) === '[object ArrayBuffer]') return ArrayBuffer.prototype.slice.call(v, 0)
  return enc.encode(String(v)).buffer
}

function bufToB64(buf) {
  const b = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  return btoa(s)
}

function b64ToBuf(s) {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out.buffer
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort)
      resolve()
    }, Math.max(0, ms))
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
  })
}

/* ---------------- MD5（SubtleCrypto 不支持，自己实现） ---------------- */
function md5(buf) {
  const s = new Uint8Array(toBuf(buf))
  const K = new Int32Array(64)
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296)
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]

  const ml = s.length * 8
  const withPad = new Uint8Array(((s.length + 8) >> 6) * 64 + 64)
  withPad.set(s)
  withPad[s.length] = 0x80
  const dv = new DataView(withPad.buffer)
  dv.setUint32(withPad.length - 8, ml >>> 0, true)
  dv.setUint32(withPad.length - 4, Math.floor(ml / 4294967296), true)

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476
  const M = new Int32Array(16)

  for (let off = 0; off < withPad.length; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getInt32(off + i * 4, true)
    let A = a0, B = b0, C = c0, D = d0
    for (let i = 0; i < 64; i++) {
      let F, g
      if (i < 16) { F = (B & C) | (~B & D); g = i }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16 }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16 }
      else { F = C ^ (B | ~D); g = (7 * i) % 16 }
      F = (F + A + K[i] + M[g]) | 0
      const r = S[(i >> 4) * 4 + (i % 4)]
      A = D; D = C; C = B
      B = (B + ((F << r) | (F >>> (32 - r)))) | 0
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0
  }

  const out = new Uint8Array(16)
  const odv = new DataView(out.buffer)
  odv.setInt32(0, a0, true); odv.setInt32(4, b0, true); odv.setInt32(8, c0, true); odv.setInt32(12, d0, true)
  return out.buffer
}

/* ---------------- Convert ---------------- */
// Venera's host API is synchronous. Retain the previously accepted hyphen/case
// aliases, but reject unknown algorithms instead of silently computing SHA-256.
function hashName(hash) {
  switch (String(hash).toLowerCase()) {
    case 'md5': return 'md5'
    case 'sha1': case 'sha-1': return 'sha1'
    case 'sha256': case 'sha-256': return 'sha256'
    case 'sha512': case 'sha-512': return 'sha512'
    default: throw new Error('不支持的 HMAC 算法')
  }
}

const syncDigest = (hash, value) => new Uint8Array(digestBytes(hash, new Uint8Array(toBuf(value)))).buffer

/**
 * GBK 编码表。浏览器只有解码器没有编码器，
 * 所以把双字节区间全解一遍，反过来当「字符 → 字节」用。
 * 只在书源真要编码时建一次（约两万多条）。
 */
let gbkMap = null
function buildGbkMap() {
  const d = new TextDecoder('gbk')
  const m = new Map()
  const buf = new Uint8Array(2)
  for (let hi = 0x81; hi <= 0xfe; hi++) {
    for (let lo = 0x40; lo <= 0xfe; lo++) {
      if (lo === 0x7f) continue
      buf[0] = hi
      buf[1] = lo
      const ch = d.decode(buf)
      if (ch.length === 1 && ch !== '\ufffd' && !m.has(ch)) m.set(ch, (hi << 8) | lo)
    }
  }
  return m
}

/* ---------------- 同步 AES ----------------
   Venera-Next 的 Convert 全是同步调用，书源不会 await（recode-jm 的接口解密、
   漫蛙吧的图片解密都直接当同步用）。SubtleCrypto 只能异步，所以这里用纯 JS 实现。
   按它的约定：AES 不自动补齐或去除 padding。
   已用 FIPS-197 附录 C 的 AES-128/192/256 向量，以及 WebCrypto(CBC)、node cipher(CFB/OFB) 对拍验证。 */
const SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
])
const INV_SBOX = new Uint8Array(256)
for (let i = 0; i < 256; i++) INV_SBOX[SBOX[i]] = i

const xtime = (a) => ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff
function gfMul(a, b) {
  let r = 0
  let x = a
  let y = b
  while (y) {
    if (y & 1) r ^= x
    x = xtime(x)
    y >>= 1
  }
  return r & 0xff
}

function aesExpandKey(key) {
  const nk = key.length / 4
  const nr = nk + 6
  const w = new Uint8Array(16 * (nr + 1))
  w.set(key)
  let rcon = 1
  for (let i = nk; i < 4 * (nr + 1); i++) {
    const o = i * 4
    let t0 = w[o - 4]
    let t1 = w[o - 3]
    let t2 = w[o - 2]
    let t3 = w[o - 1]
    if (i % nk === 0) {
      const tmp = t0
      t0 = SBOX[t1] ^ rcon
      t1 = SBOX[t2]
      t2 = SBOX[t3]
      t3 = SBOX[tmp]
      rcon = xtime(rcon)
    } else if (nk > 6 && i % nk === 4) {
      t0 = SBOX[t0]
      t1 = SBOX[t1]
      t2 = SBOX[t2]
      t3 = SBOX[t3]
    }
    w[o] = w[o - nk * 4] ^ t0
    w[o + 1] = w[o - nk * 4 + 1] ^ t1
    w[o + 2] = w[o - nk * 4 + 2] ^ t2
    w[o + 3] = w[o - nk * 4 + 3] ^ t3
  }
  return { w, nr }
}

function aesEncryptBlock(w, nr, input, inOff, out, outOff) {
  const s = new Uint8Array(16)
  for (let i = 0; i < 16; i++) s[i] = input[inOff + i] ^ w[i]
  for (let r = 1; r < nr; r++) {
    for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]]
    // 行左移：第 1 行 1 格、第 2 行 2 格、第 3 行 3 格
    let t = s[5]
    s[5] = s[9]
    s[9] = s[13]
    s[13] = s[1]
    s[1] = t
    t = s[2]
    s[2] = s[10]
    s[10] = t
    t = s[6]
    s[6] = s[14]
    s[14] = t
    t = s[15]
    s[15] = s[11]
    s[11] = s[7]
    s[7] = s[3]
    s[3] = t
    for (let c = 0; c < 4; c++) {
      const i = c * 4
      const a0 = s[i]
      const a1 = s[i + 1]
      const a2 = s[i + 2]
      const a3 = s[i + 3]
      s[i] = gfMul(a0, 2) ^ gfMul(a1, 3) ^ a2 ^ a3
      s[i + 1] = a0 ^ gfMul(a1, 2) ^ gfMul(a2, 3) ^ a3
      s[i + 2] = a0 ^ a1 ^ gfMul(a2, 2) ^ gfMul(a3, 3)
      s[i + 3] = gfMul(a0, 3) ^ a1 ^ a2 ^ gfMul(a3, 2)
    }
    for (let i = 0; i < 16; i++) s[i] ^= w[r * 16 + i]
  }
  for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]]
  let t = s[5]
  s[5] = s[9]
  s[9] = s[13]
  s[13] = s[1]
  s[1] = t
  t = s[2]
  s[2] = s[10]
  s[10] = t
  t = s[6]
  s[6] = s[14]
  s[14] = t
  t = s[15]
  s[15] = s[11]
  s[11] = s[7]
  s[7] = s[3]
  s[3] = t
  for (let i = 0; i < 16; i++) s[i] ^= w[nr * 16 + i]
  out.set(s, outOff)
}

function aesDecryptBlock(w, nr, input, inOff, out, outOff) {
  const s = new Uint8Array(16)
  for (let i = 0; i < 16; i++) s[i] = input[inOff + i] ^ w[nr * 16 + i]
  for (let r = nr - 1; r >= 1; r--) {
    // 行右移：第 1 行 1 格、第 2 行 2 格、第 3 行 3 格
    let t = s[1]
    s[1] = s[13]
    s[13] = s[9]
    s[9] = s[5]
    s[5] = t
    t = s[2]
    s[2] = s[10]
    s[10] = t
    t = s[6]
    s[6] = s[14]
    s[14] = t
    t = s[3]
    s[3] = s[7]
    s[7] = s[11]
    s[11] = s[15]
    s[15] = t
    for (let i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]]
    for (let i = 0; i < 16; i++) s[i] ^= w[r * 16 + i]
    for (let c = 0; c < 4; c++) {
      const i = c * 4
      const a0 = s[i]
      const a1 = s[i + 1]
      const a2 = s[i + 2]
      const a3 = s[i + 3]
      s[i] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9)
      s[i + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13)
      s[i + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11)
      s[i + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14)
    }
  }
  let t = s[1]
  s[1] = s[13]
  s[13] = s[9]
  s[9] = s[5]
  s[5] = t
  t = s[2]
  s[2] = s[10]
  s[10] = t
  t = s[6]
  s[6] = s[14]
  s[14] = t
  t = s[3]
  s[3] = s[7]
  s[7] = s[11]
  s[11] = s[15]
  s[15] = t
  for (let i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]]
  for (let i = 0; i < 16; i++) s[i] ^= w[i]
  out.set(s, outOff)
}

const aesBytes = (v) => (v instanceof Uint8Array ? v : new Uint8Array(toBuf(v)))

function aesEcb(key, data, encrypt) {
  const { w, nr } = aesExpandKey(aesBytes(key))
  const src = aesBytes(data)
  const out = new Uint8Array(src.length)
  const n = Math.floor(src.length / 16)
  for (let i = 0; i < n; i++) {
    if (encrypt) aesEncryptBlock(w, nr, src, i * 16, out, i * 16)
    else aesDecryptBlock(w, nr, src, i * 16, out, i * 16)
  }
  return out.buffer
}

function aesCbc(key, iv, data, encrypt) {
  const { w, nr } = aesExpandKey(aesBytes(key))
  const src = aesBytes(data)
  const v = aesBytes(iv).slice(0, 16)
  const out = new Uint8Array(src.length)
  const n = Math.floor(src.length / 16)
  const tmp = new Uint8Array(16)
  for (let i = 0; i < n; i++) {
    if (encrypt) {
      for (let j = 0; j < 16; j++) tmp[j] = src[i * 16 + j] ^ v[j]
      aesEncryptBlock(w, nr, tmp, 0, out, i * 16)
      v.set(out.subarray(i * 16, i * 16 + 16))
    } else {
      aesDecryptBlock(w, nr, src, i * 16, tmp, 0)
      for (let j = 0; j < 16; j++) out[i * 16 + j] = tmp[j] ^ v[j]
      v.set(src.subarray(i * 16, i * 16 + 16))
    }
  }
  return out.buffer
}

function aesCfb(key, iv, data, blockSize, encrypt) {
  const { w, nr } = aesExpandKey(aesBytes(key))
  const src = aesBytes(data)
  const v = aesBytes(iv).slice(0, 16)
  const out = new Uint8Array(src.length)
  const ks = new Uint8Array(16)
  const step = blockSize ?? 16
  if (!Number.isInteger(step) || step < 1 || step > 16) throw new RangeError('AES-CFB 分段长度应为 1 到 16 字节')
  for (let off = 0; off < src.length; off += step) {
    aesEncryptBlock(w, nr, v, 0, ks, 0)
    const end = Math.min(off + step, src.length)
    for (let j = off; j < end; j++) out[j] = src[j] ^ ks[j - off]
    // 保留反馈寄存器的后半部分，只追加本段密文。
    const size = end - off
    v.copyWithin(0, size)
    v.set((encrypt ? out : src).subarray(off, end), 16 - size)
  }
  return out.buffer
}

function aesOfb(key, iv, data) {
  const { w, nr } = aesExpandKey(aesBytes(key))
  const src = aesBytes(data)
  const v = aesBytes(iv).slice(0, 16)
  const out = new Uint8Array(src.length)
  const ks = new Uint8Array(16)
  for (let off = 0; off < src.length; off += 16) {
    aesEncryptBlock(w, nr, v, 0, ks, 0)
    v.set(ks)
    const end = Math.min(off + 16, src.length)
    for (let j = off; j < end; j++) out[j] = src[j] ^ ks[j - off]
  }
  return out.buffer
}

const Convert = {
  encodeUtf8: (s) => enc.encode(String(s)).buffer,
  decodeUtf8: (v) => dec.decode(toBuf(v)),
  // 不少老漫画站是 GBK。解码浏览器原生支持；编码靠上面那张反查表
  decodeGbk: (v) => new TextDecoder('gbk').decode(toBuf(v)),
  encodeGbk: (v) => {
    if (!gbkMap) gbkMap = buildGbkMap()
    const out = []
    for (const ch of String(v)) {
      const code = ch.charCodeAt(0) < 0x80 ? ch.charCodeAt(0) : gbkMap.get(ch)
      if (code === undefined) out.push(0x3f)
      else if (code < 0x100) out.push(code)
      else out.push(code >> 8, code & 0xff)
    }
    return new Uint8Array(out).buffer
  },
  encodeBase64: (v) => bufToB64(toBuf(v)),
  decodeBase64: (s) => b64ToBuf(String(s)),
  md5: (v) => md5(v),
  sha1: (v) => syncDigest('sha1', v),
  sha256: (v) => syncDigest('sha256', v),
  sha512: (v) => syncDigest('sha512', v),
  hmac(key, value, hash) {
    return new Uint8Array(hmacBytes(hashName(hash), new Uint8Array(toBuf(key)), new Uint8Array(toBuf(value)))).buffer
  },
  hmacString(key, value, hash) {
    return [...new Uint8Array(Convert.hmac(key, value, hash))].map((b) => b.toString(16).padStart(2, '0')).join('')
  },
  // AES 全同步（Venera-Next 语义）：书源直接当同步用，不 await
  encryptAesEcb: (bytes, key) => aesEcb(key, bytes, true),
  decryptAesEcb: (bytes, key) => aesEcb(key, bytes, false),
  encryptAesCbc: (bytes, key, iv) => aesCbc(key, iv, bytes, true),
  decryptAesCbc: (bytes, key, iv) => aesCbc(key, iv, bytes, false),
  encryptAesCfb: (bytes, key, iv, blockSize) => aesCfb(key, iv, bytes, blockSize, true),
  decryptAesCfb: (bytes, key, iv, blockSize) => aesCfb(key, iv, bytes, blockSize, false),
  // Venera-Next 的 OFB 不带 iv（第三参是 blockSize）；传了字节就当 iv，兼容老写法
  encryptAesOfb: (bytes, key, a) => aesOfb(key, typeof a === 'number' || a == null ? new Uint8Array(16) : a, bytes),
  decryptAesOfb: (bytes, key, a) => aesOfb(key, typeof a === 'number' || a == null ? new Uint8Array(16) : a, bytes),
  // RSA 仍是异步：纯 JS 大数运算不现实，目前没有书源用到
  async decryptRsa(value, key) {
    const k = await crypto.subtle.importKey('spki', toBuf(key), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt'])
    return crypto.subtle.decrypt({ name: 'RSA-OAEP' }, k, toBuf(value))
  },
  hexEncode: (v) => [...new Uint8Array(toBuf(v))].map((b) => b.toString(16).padStart(2, '0')).join(''),
}
Object.freeze(Convert)

/* ---------------- Html ---------------- */
class HtmlElement {
  constructor(el) {
    this.el = el
  }
  querySelector(sel) {
    const e = this.el.querySelector(sel)
    return e ? new HtmlElement(e) : null
  }
  querySelectorAll(sel) {
    return [...this.el.querySelectorAll(sel)].map((e) => new HtmlElement(e))
  }
  getElementById(id) {
    const e = this.el.querySelector('#' + id)
    return e ? new HtmlElement(e) : null
  }
  get text() {
    return this.el.textContent ?? ''
  }
  get attributes() {
    const o = {}
    for (const a of this.el.attributes) o[a.name] = a.value
    return o
  }
  get children() {
    return [...this.el.children].map((e) => new HtmlElement(e))
  }
  get nodes() {
    return [...this.el.childNodes].map((n) => new HtmlNode(n))
  }
  get parent() {
    return this.el.parentElement ? new HtmlElement(this.el.parentElement) : null
  }
  get innerHtml() {
    return this.el.innerHTML
  }
  // Actual Venera 1.6.3 init.js uses browser-style casing; retain old aliases.
  get innerHTML() {
    return this.el.innerHTML
  }
  get classNames() {
    return [...this.el.classList]
  }
  get id() {
    return this.el.id || null
  }
  get localName() {
    return this.el.localName
  }
  get previousSibling() {
    const e = this.el.previousElementSibling
    return e ? new HtmlElement(e) : null
  }
  get nextSibling() {
    const e = this.el.nextElementSibling
    return e ? new HtmlElement(e) : null
  }
  get previousElementSibling() {
    const e = this.el.previousElementSibling
    return e ? new HtmlElement(e) : null
  }
  get nextElementSibling() {
    const e = this.el.nextElementSibling
    return e ? new HtmlElement(e) : null
  }
}

class HtmlNode {
  constructor(n) {
    this.n = n
  }
  get type() {
    const t = this.n.nodeType
    return t === 3 ? 'text' : t === 1 ? 'element' : t === 8 ? 'comment' : t === 9 ? 'document' : 'unknown'
  }
  toElement() {
    return this.n.nodeType === 1 ? new HtmlElement(this.n) : null
  }
  get text() {
    return this.n.textContent ?? ''
  }
}

class HtmlDocument {
  constructor(html) {
    this.doc = new DOMParser().parseFromString(String(html), 'text/html')
  }
  querySelector(sel) {
    const e = this.doc.querySelector(sel)
    return e ? new HtmlElement(e) : null
  }
  querySelectorAll(sel) {
    return [...this.doc.querySelectorAll(sel)].map((e) => new HtmlElement(e))
  }
  getElementById(id) {
    const e = this.doc.getElementById(id)
    return e ? new HtmlElement(e) : null
  }
  dispose() {
    this.doc = null
  }
}

/* ---------------- Network：走本站转发 ---------------- */
const keyCache = new Map()
const keyPending = new Map()
const hostCooldownUntil = new Map()

async function waitHostCooldown(host, signal) {
  const until = hostCooldownUntil.get(host) || 0
  const wait = until - Date.now()
  if (wait > 0) await sleep(wait, signal)
}

function markHostThrottled(host, status, attempt) {
  if (!host) return
  if (status !== 403 && status !== 429 && status !== 503) return
  const base = status === 429 ? 1200 : 600
  const delay = Math.min(8000, base * Math.pow(2, attempt))
  const next = Date.now() + delay
  if (next > (hostCooldownUntil.get(host) || 0)) hostCooldownUntil.set(host, next)
}

async function fetchKey(url, referer, sourceKey) {
  let origin
  try {
    origin = new URL(url).origin
  } catch {
    throw new Error('地址无效')
  }
  const cacheKey = JSON.stringify([sourceKey || '', origin, referer || ''])
  const c = keyCache.get(cacheKey)
  if (c && c.exp > Date.now()) return c.key

  // 同一主机的并发首请求共用一次签名。一页几十张图会同时进来，
  // 各签各的会把 /api/comic/sign 的限流打满，结果整批图都拿不到密钥。
  let p = keyPending.get(cacheKey)
  if (!p) {
    p = (async () => {
      let lastError = null
      const attempts = remainingRequests === Infinity ? 3 : 1
      for (let attempt = 0; attempt < attempts; attempt++) {
        let r
        const signController = new AbortController()
        const signTimer = setTimeout(() => signController.abort(), 10000)
        try {
          r = await nativeFetch('/api/comic/sign', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ base: url, referer: referer || '', sourceKey: sourceKey || '' }),
            signal: signController.signal,
          })
        } catch (e) {
          lastError = e
          if (attempt + 1 < attempts) {
            await sleep(350 * (attempt + 1))
            continue
          }
          break
        } finally {
          clearTimeout(signTimer)
        }
        if (!r.ok) {
          lastError = new Error(`申请转发密钥失败（${r.status}）`)
          const retryable = r.status === 429 || r.status >= 500
          if (!retryable || attempt + 1 >= attempts) throw lastError
          const ra = Number(r.headers.get('retry-after') || '')
          await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(2500, ra * 1000) : 400 * (attempt + 1))
          continue
        }
        let d = null
        try {
          d = await r.json()
        } catch {
          d = null
        }
        if (!d || typeof d.key !== 'string' || !d.key) {
          lastError = new Error('申请转发密钥失败')
          if (attempt + 1 < attempts) {
            await sleep(400 * (attempt + 1))
            continue
          }
          break
        }
        const ttl = Number(d.ttl) > 0 ? Number(d.ttl) : 600
        if (keyCache.size >= 512) keyCache.delete(keyCache.keys().next().value)
        keyCache.set(cacheKey, { key: d.key, exp: Date.now() + Math.max(30, ttl - 60) * 1000 })
        return d.key
      }
      throw lastError || new Error('申请转发密钥失败')
    })().finally(() => keyPending.delete(cacheKey))
    keyPending.set(cacheKey, p)
  }
  return p
}

/** fetch 的 text() 永远按 UTF-8 解，不看响应头的 charset，源站是 GBK 就整页乱码 */
async function decodeText(res) {
  const buf = await res.arrayBuffer()
  const m = (res.headers.get('Content-Type') || '').match(/charset\s*=\s*["']?\s*([\w-]+)/i)
  try {
    return new TextDecoder(m ? m[1].toLowerCase() : 'utf-8').decode(buf)
  } catch {
    return new TextDecoder('utf-8').decode(buf)
  }
}

function cookieHostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function domainMatches(cookieDomain, host) {
  if (!cookieDomain || !host) return true
  const d = String(cookieDomain).replace(/^\./, '').toLowerCase()
  return host === d || host.endsWith('.' + d)
}

/**
 * 每个书源实例独立的网络上下文：签名带 sourceKey，Cookie 罐也只属于这个源。
 * 凭据注入在服务端代理完成，这里只传占位符。
 */
function createNetwork(sourceKey) {
  let context = null
  let contextTail = Promise.resolve()
  let queuedContexts = 0
  const cookies = new Map()

  // Source methods close over the same Network object. Queue only source-owned
  // callbacks, not the raw image transfers, so an await cannot inherit the next
  // call's Referer/AbortSignal. Other sources have independent queues and stores.
  async function runWithContext(referer, signal, fn) {
    if (queuedContexts >= 64) throw new Error('漫画源任务过多，请稍后重试')
    queuedContexts++
    const previous = contextTail
    let release
    contextTail = new Promise(resolve => { release = resolve })
    await previous
    try {
      signal?.throwIfAborted()
      context = { referer: referer || '', signal }
      return await fn()
    } finally {
      context = null
      queuedContexts--
      release()
    }
  }

  function allCookies(url) {
    const host = url ? cookieHostOf(url) : ''
    const out = []
    for (const c of cookies.values()) {
      if (domainMatches(c.domain, host)) out.push(c)
    }
    return out
  }

  function cookieHeader(url) {
    return allCookies(url)
      .map((c) => `${c.name}=${c.value}`)
      .join('; ')
  }

  function setCookies(url, list) {
    let target = url
    let items = list
    if (typeof url !== 'string') {
      items = url
      target = ''
    }
    const host = target ? cookieHostOf(target) : ''
    const arr = Array.isArray(items) ? items : items ? [items] : []
    for (const raw of arr) {
      if (!raw) continue
      if (typeof raw === 'string') {
        for (const part of raw.split(';')) {
          const seg = part.trim()
          const eq = seg.indexOf('=')
          if (eq <= 0) continue
          const name = seg.slice(0, eq).trim()
          if (!name) continue
          cookies.set(`${host}|${name}`, { name, value: seg.slice(eq + 1), domain: host, path: '/' })
        }
        continue
      }
      const name = String(raw.name ?? '').trim()
      if (!name) continue
      const domain = String(raw.domain || host || '').toLowerCase()
      cookies.set(`${domain}|${name}`, {
        name,
        value: String(raw.value ?? ''),
        domain,
        path: raw.path ? String(raw.path) : '/',
      })
    }
  }

  function getCookies(url) {
    return allCookies(url).map((c) => new Cookie({ ...c }))
  }

  function deleteCookies(url, name) {
    const host = url ? cookieHostOf(url) : ''
    if (name === undefined) {
      for (const c of allCookies(url)) cookies.delete(`${c.domain}|${c.name}`)
      return
    }
    for (const c of [...allCookies(url)]) {
      if (String(c.name) === String(name)) cookies.delete(`${c.domain}|${c.name}`)
    }
    if (!host) {
      for (const key of [...cookies.keys()]) {
        if (key.endsWith('|' + name)) cookies.delete(key)
      }
    }
  }

  async function netFetch(method, url, headers = {}, data, signalOverride, hasImageFallback = false, contextOverride) {
    const requestMethod = String(method).toUpperCase()
    // The existing proxy only authorizes GET/POST. Never silently turn a mutation into GET.
    if (requestMethod !== 'GET' && requestMethod !== 'POST') {
      throw new Error('漫画源网络仅支持 GET 和 POST，不支持请求方法：' + requestMethod)
    }
    if (requestMethod === 'GET' && data != null) throw new Error('GET 请求不支持请求正文')
    const requestContext = contextOverride ?? context
    // The parent cancellation must still win over a source-provided subrequest
    // signal. Older browsers lacking AbortSignal.any retain parent cancellation.
    const parentSignal = requestContext?.signal
    const signal = parentSignal && signalOverride && parentSignal !== signalOverride &&
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([parentSignal, signalOverride])
      : parentSignal || signalOverride || undefined
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    let host = ''
    try {
      host = new URL(url).host
    } catch {
      throw new Error('地址无效')
    }
    const rawReferer = headers?.Referer || headers?.referer || requestContext?.referer || ''
    // 拷贝漫画传的是应用标识，不是页面 URL，不能作为网页 Referer 申请转发。
    const referer = /^com\.copymanga\.app-[\d.]+$/.test(rawReferer) ? '' : rawReferer
    const isPost = requestMethod === 'POST'
    const body = isPost && data != null
      ? (typeof data === 'string' || data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? data : JSON.stringify(data))
      : undefined

    // 书源的签名头（x-auth-signature、api-key 之类）要原样带到源站，
    // 走 x-proxy-* 前缀传给代理，由代理白名单校验后还原。
    // 有些书源的头是异步算出来的（签名），值可能还是 Promise，得等出来再转字符串。
    const forward = {}
    let hasCookie = false
    for (const [k, v] of Object.entries(headers || {})) {
      if (/^cache-time$/i.test(k) && v === 'no') {
        forward['x-moe-nocache'] = '1'
        continue
      }
      if (/^referer$/i.test(k)) continue
      const value = String(await v)
      if (/^cookie$/i.test(k)) hasCookie = true
      forward[`x-proxy-${k.toLowerCase()}`] = value
    }
    if (!hasCookie) {
      const jar = cookieHeader(url)
      if (jar) forward['x-proxy-cookie'] = jar
    }

    // GET 请求遇到限流 / 临时网关错误时退避重试；重试带 no-cache 绕过边缘缓存。
    const maxAttempts = isPost || remainingRequests !== Infinity ? 1 : 3
    let lastError = null
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      await waitHostCooldown(host, signal)
      const key = await fetchKey(url, referer, sourceKey)
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const init = { method: requestMethod }
      if (signal) init.signal = signal
      if (body !== undefined) init.body = body
      if (Object.keys(forward).length || attempt > 0) {
        init.headers = { ...forward }
        if (attempt > 0) init.headers['x-moe-nocache'] = '1'
      }
      let res
      try {
        res = await nativeFetch(`/proxy/fetch?k=${encodeURIComponent(key)}&u=${encodeURIComponent(url)}`, init)
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') throw err
        lastError = err
        if (attempt + 1 < maxAttempts) {
          await sleep(350 * (attempt + 1), signal)
          continue
        }
        throw err
      }
      const status = res.status
      // 图片有自己的备用配置时，明确拒绝直接交还上层；限流仍按原策略退避。
      const deniedPage = status === 403 && /text\/html/i.test(res.headers.get('content-type') || '')
      const retryable = (status === 403 && !hasImageFallback && !deniedPage) || status === 408 || status === 425 || status === 429 || status >= 500
      if (retryable && attempt + 1 < maxAttempts) {
        try {
          await res.arrayBuffer()
        } catch {
          /* 丢弃失败响应体 */
        }
        markHostThrottled(host, status, attempt)
        const ra = Number(res.headers.get('retry-after') || '')
        const wait = Number.isFinite(ra) && ra > 0 ? Math.min(2500, ra * 1000) : 450 * (attempt + 1)
        await sleep(wait, signal)
        continue
      }
      const outHeaders = {}
      res.headers.forEach((v, k) => (outHeaders[k] = v))
      return { status, headers: outHeaders, res }
    }
    throw lastError || new Error('网络请求失败')
  }

  const network = {
    async fetchBytes(method, url, headers, data, signal, hasImageFallback = false) {
      const r = await netFetch(method, url, headers, data, signal, hasImageFallback)
      return { status: r.status, headers: r.headers, body: await r.res.arrayBuffer() }
    },
    async sendRequest(method, url, headers, data, signal) {
      const r = await netFetch(method, url, headers, data, signal)
      const body=await decodeText(r.res)
      if((r.status===403||r.status===503)&&/just a moment|cf-chl-|challenge-platform|attention required!.*cloudflare|challenge_required/i.test(body))
        throw new Error('源站要求浏览器验证，请切换漫画源')
      return { status: r.status, headers: r.headers, body }
    },
    async get(url, headers) {
      return network.sendRequest('GET', url, headers)
    },
    async post(url, headers, data) {
      return network.sendRequest('POST', url, headers, data)
    },
    async put(url, headers, data) {
      return network.sendRequest('PUT', url, headers, data)
    },
    async delete(url, headers) {
      return network.sendRequest('DELETE', url, headers)
    },
    async patch(url, headers, data) {
      return network.sendRequest('PATCH', url, headers, data)
    },
    setCookies,
    getCookies,
    deleteCookies,
  }

  return {
    network,
    runWithContext,
    // The bytes download is host-owned and explicitly bound to a request, so
    // multiple images can transfer concurrently without holding the source queue.
    async fetchImage(method, url, headers, data, signal, hasImageFallback, referer) {
      const r = await netFetch(method, url, headers, data, signal, hasImageFallback, {referer, signal})
      return { status: r.status, headers: r.headers, body: await r.res.arrayBuffer() }
    },
    cookieHeader,
  }
}

/* ---------------- 图片：ImageLoadingConfig ----------------
   Venera-Next 的图片不是裸 URL：书源用 onImageLoad / onThumbnailLoad 返回
   { url?, headers?, onResponse?(bytes), modifyImage?(脚本字符串), onLoadFailed?() }。
   modifyImage 在独立上下文里跑，只能用 Image API，拿不到源实例。 */
class VeneraImage {
  constructor(canvas) {
    this.canvas = canvas
  }
  get width() {
    return this.canvas.width
  }
  get height() {
    return this.canvas.height
  }
  static empty(width, height) {
    return new this(new OffscreenCanvas(width, height))
  }
  copyRange(x, y, width, height) {
    const result = this.constructor.empty(width, height)
    const c = result.canvas
    c.getContext('2d').drawImage(this.canvas, x, y, width, height, 0, 0, width, height)
    return result
  }
  copyAndRotate90() {
    const result = this.constructor.empty(this.height, this.width)
    const c = result.canvas
    const ctx = c.getContext('2d')
    ctx.translate(c.width, 0)
    ctx.rotate(Math.PI / 2)
    ctx.drawImage(this.canvas, 0, 0)
    return result
  }
  fillImageAt(x, y, other) {
    this.canvas.getContext('2d').drawImage(other.canvas, x, y)
    return this
  }
  fillImageRangeAt(x, y, other, srcX, srcY, srcWidth, srcHeight) {
    this.canvas.getContext('2d').drawImage(other.canvas, srcX, srcY, srcWidth, srcHeight, x, y, srcWidth, srcHeight)
    return this
  }
}

/** modifyImage 是一段脚本字符串，里面定义 modifyImage(image) 并返回新 Image */
async function runModifyImage(bytes, code) {
  // 每次处理单独跟踪切片，异步重排时不能释放其他图片的画布。
  const canvases = []
  class Image extends VeneraImage {
    constructor(canvas) {
      super(canvas)
      canvases.push(canvas)
    }
  }
  try {
    const fn = new Function('Image', `${code}\n;return typeof modifyImage === 'function' ? modifyImage : null`)(Image)
    if (typeof fn !== 'function') return bytes
    const bmp = await createImageBitmap(new Blob([bytes]))
    let original
    try {
      original = Image.empty(bmp.width, bmp.height)
      original.canvas.getContext('2d').drawImage(bmp, 0, 0)
    } finally {
      bmp.close?.()
    }
    const out = await fn(original)
    const output = (out ?? original).canvas
    const blob = await output.convertToBlob({ type: 'image/webp', quality: 0.92 })
    return blob.arrayBuffer()
  } finally {
    // 编码完成即释放大画布，不等待长条漫整话结束。
    for (const canvas of canvases) canvas.width = 0
  }
}

/** 这个源的图要不要走 Worker 管线：只有提供了 onImageLoad / onThumbnailLoad 的才要（加密、重组、强制请求头） */
// Only an explicit own boolean data field enables local text hints.
function sourceTagSuggestions(src) {
  try {
    const search = Object.getOwnPropertyDescriptor(src, 'search')?.value
    return !!search && typeof search === 'object' &&
      Object.getOwnPropertyDescriptor(search, 'enableTagsSuggestions')?.value === true
  } catch { return false }
}

function sourceImageModes(src) {
  return {
    image: typeof src.comic?.onImageLoad === 'function',
    thumb: typeof src.comic?.onThumbnailLoad === 'function',
  }
}

const MAX_IMAGE_ATTEMPTS = 8
const imageConfigFailures = new WeakSet()
function failedImageConfig() {
  const error = new Error('图片加载配置失败，请点击重试。')
  imageConfigFailures.add(error)
  return error
}

async function loadImageBytes(src, url, comicId, epId, isThumb, signal, noCache = false, referer = '') {
  const net = instanceMeta.get(src)?.net
  if (!net) throw new Error('书源网络未初始化')
  const runHook = fn => net.runWithContext(referer, signal, fn)
  const { cfg, baseHeaders, initialFallback } = await runHook(async () => {
    let cfg
    try {
      cfg = await (isThumb ? src.comic?.onThumbnailLoad?.(url) : src.comic?.onImageLoad?.(url, comicId, epId))
    } catch {
      signal?.throwIfAborted()
      // A known failing primary configuration is not permission to request
      // an unconfigured original URL. Do not expose the source error.
      throw failedImageConfig()
    }
    const baseHeaders = { ...(src.imageHeaders || {}), ...(cfg?.headers || {}) }
    if (noCache) baseHeaders['cache-time'] = 'no'

    // Some sources attach fallback only to onImageLoad; thumbnails may borrow it.
    let initialFallback = typeof cfg?.onLoadFailed === 'function' ? cfg.onLoadFailed.bind(cfg) : null
    if (isThumb && !initialFallback) {
      try {
        const full = await src.comic?.onImageLoad?.(url, comicId, String(epId ?? ''))
        if (typeof full?.onLoadFailed === 'function') initialFallback = full.onLoadFailed.bind(full)
      } catch (err) {
        signal?.throwIfAborted()
        if (err?.name === 'AbortError') throw err
      }
    }
    return { cfg, baseHeaders, initialFallback }
  })
  let onLoadFailed = initialFallback
  let target = cfg?.url || url
  let headers = baseHeaders
  let activeCfg = cfg
  let emptyRetries = 0
  // A source may return a stateful callback that yields several distinct backup URLs.
  const triedThumbs = new Set()
  const limit = MAX_IMAGE_ATTEMPTS
  for (let attempt = 0; attempt < limit; attempt++) {
    signal?.throwIfAborted()
    const method = String(activeCfg?.method || 'GET').toUpperCase()
    if (isThumb) {
      const key = JSON.stringify([method, target, headers])
      if (triedThumbs.has(key)) break
      triedThumbs.add(key)
    }
    if (method !== 'GET' && method !== 'POST') throw new Error('图片代理仅支持 GET 和 POST')
    let r, failure
    try {
      r = await net.fetchImage(method, target, headers, method === 'POST' ? activeCfg.data : undefined, signal, !!onLoadFailed, referer)
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError' || !onLoadFailed) throw err
      failure = err
    }
    signal?.throwIfAborted()
    const okStatus = r && r.status >= 200 && r.status < 300
    const badBody = okStatus && looksLikeImageErrorBody(r.body, r.headers?.['content-type'])
    if (okStatus && !badBody) {
      try {
        const bytes = await finishImage(r.body, isThumb ? { ...activeCfg, modifyImage: undefined } : activeCfg, runHook)
        signal?.throwIfAborted()
        if (bytes == null || bytes.byteLength === 0) throw new Error('图片处理结果为空')
        return bytes
      } catch (err) {
        if (!onLoadFailed || err?.name === 'AbortError') throw err
        failure = err
      }
    }
    signal?.throwIfAborted()
    if (attempt + 1 >= limit) break
    if (method === 'GET' && okStatus && badBody && !onLoadFailed && emptyRetries < 2 && !isThumb) {
      emptyRetries += 1
      await sleep(450 * emptyRetries, signal)
      continue
    }
    // 备用 CDN 可能不止一个（禁漫天堂前三个 jmapiproxy 域名都会被 Cloudflare 拦），
    // onLoadFailed 每次返回下一个候选地址，一直换到可用线路或返回空为止
    let retry = null
    try {
      retry = onLoadFailed ? await runHook(onLoadFailed) : null
    } catch (err) {
      signal?.throwIfAborted()
      if (err?.name === 'AbortError') throw err
      retry = null
    }
    if (!retry || typeof retry !== 'object' || !(retry.url || retry.headers || retry.method || retry.onResponse))
      throw failure || new Error(badBody ? '图片响应不是有效图片' : `图片请求失败（${r?.status}）`)
    target = retry.url || url
    headers = { ...baseHeaders, ...retry.headers }
    if (typeof retry.onLoadFailed === 'function') onLoadFailed = retry.onLoadFailed.bind(retry)
    // 切换线路时不把原 POST 请求体发送给新的地址。
    activeCfg = { ...activeCfg, ...retry, method: retry.method, data: retry.data }
    if (failure && okStatus && !retry.onResponse) activeCfg.onResponse = undefined
  }
  throw new Error('图片请求失败（备用线路都不可用）')
}

function looksLikeImageErrorBody(buf, contentType) {
  if (!buf || buf.byteLength < 8) return true
  const ct = String(contentType || '').toLowerCase()
  if (/^(?:text\/|application\/(?:json|problem\+json|xml|xhtml))/i.test(ct)) return true
  // 有些图床把错误页也标成图片。正常二进制不需要做文本解码。
  const first = new Uint8Array(buf, 0, 1)[0]
  if (first > 32 && first !== 60 && first !== 123 && first !== 239) return false
  const head = new TextDecoder('utf-8')
    .decode(new Uint8Array(buf, 0, Math.min(buf.byteLength, 256)))
    .trimStart()
    .toLowerCase()
  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('{"error') ||
    head.startsWith('{ "error')
  )
}

async function finishImage(bytes, cfg, runHook) {
  let out = bytes
  if (typeof cfg?.onResponse === 'function') {
    out = await runHook(() => cfg.onResponse(out))
    // 不转移书源仍可能持有的缓冲区，子视图只复制有效范围。
    if (ArrayBuffer.isView(out)) out = new Uint8Array(out.buffer, out.byteOffset, out.byteLength).slice().buffer
    else if (out instanceof ArrayBuffer) out = out.slice(0)
    else if (Array.isArray(out)) out = Uint8Array.from(out).buffer
  }
  if (cfg?.modifyImage) out = await runModifyImage(out, cfg.modifyImage)
  return out
}

/* ---------------- 数据类型 ---------------- */
class Comic {
  constructor(o = {}) {
    Object.assign(this, { id: '', title: '', subtitle: '', cover: '', tags: [], description: '' }, o)
    this.subtitle = o.subtitle ?? o.subTitle ?? ''
    this.subTitle = this.subtitle
  }
}

class ComicDetails extends Comic {}

class ImageLoadingConfig {
  constructor(options = {}) { Object.assign(this, options) }
}

class Chapter {
  constructor(o = {}) {
    Object.assign(this, { title: '', url: '', id: '' }, o)
  }
}

class Cookie {
  constructor(o = {}) {
    Object.assign(this, { name: '', value: '', domain: '' }, o)
  }
}

/* ---------------- ComicSource 基类 ---------------- */

/**
 * 书源的设置和数据存储。Venera 里是同步读写，书源直接当同步值用，
 * 以实例内存为准，宿主仅为允许的公开偏好和计数持久化。
 * 每个书源实例单独一份，避免不同书源之间互相串数据。
 */
const stores = new WeakMap()

function storeOf(obj) {
  let s = stores.get(obj)
  if (!s) {
    s = { setting: new Map(), data: new Map() }
    stores.set(obj, s)
  }
  return s
}

class ComicSource {
  name = ''
  key = ''
  version = ''
  url = ''

  // 保留源脚本运行期的兼容状态；宿主不执行账号登录或注入凭据。
  get isLogged() {
    return storeOf(this).logged === true
  }
  set isLogged(value) {
    storeOf(this).logged = !!value
  }

  loadSetting(key, defaultValue) {
    const store = storeOf(this)
    if (store.setting.has(key)) return store.setting.get(key)
    if (defaultValue !== undefined) return defaultValue
    // 书源声明的默认值；也有书源运行时会直接把这个字段改成实际值
    const s = this.settings?.[key]
    if (s === undefined || s === null) return null
    return typeof s === 'object' ? (s.default ?? null) : s
  }
  saveSetting(key, value) {
    storeOf(this).setting.set(key, value)
  }
  translate(key) {
    return this.translation?.[APP.locale]?.[key] ?? this.translation?.[APP.locale.split('_')[0]]?.[key] ?? key
  }
  loadData(key) {
    return storeOf(this).data.get(key) ?? null
  }
  saveData(key, value) {
    if (typeof key !== 'string' || key === 'setting' || key.length > 100) return
    const store = storeOf(this)
    store.data.set(key, value)
    store.persist?.(key, value)
  }
  deleteData(key) {
    if (typeof key !== 'string' || key === 'setting') return
    const store = storeOf(this)
    store.data.delete(key)
    store.persist?.(key)
  }

  async init() {}
  async search() {
    return { comics: [], maxPage: 0 }
  }
  async loadComicDetails() {
    return null
  }
  async loadEpisodes() {
    return { episodes: [] }
  }
  async loadImages() {
    return { images: [] }
  }
  async explore() {
    return { comics: [], maxPage: 0 }
  }
  async loadCategory() {
    return { comics: [], maxPage: 0 }
  }
  async loadNext() {
    return { comics: [], next: null }
  }
  async loadRanking() {
    return { comics: [], maxPage: 0 }
  }
  async loadComments() {
    return { comments: [], maxPage: 0 }
  }
  async login() {}
  async getFavorites() {
    return { folders: {}, favorited: [] }
  }
  async addFavorite() {}
  async removeFavorite() {}
  async loadFavorites() {
    return { comics: [], maxPage: 0 }
  }
  get imageHeaders() {
    return {}
  }
}

/* ---------------- 书源加载与调用 ---------------- */
const sources = new Map()
const instanceMeta = new WeakMap()

/** 少数书源读 APP.version 判断能不能用多分组章节，版本给够就行 */
const COMPAT_VERSION = '1.6.0'
const APP = Object.freeze({ version: COMPAT_VERSION, locale: (navigator.language || 'zh-CN').replace(/-/g, '_') })

// Legacy MoeBLog sources may omit metadata. Enforce an explicitly declared minimum
// app version, without falsely claiming a newer complete Venera implementation.
function versionParts(value) {
  if (typeof value !== 'string' || !/^\d{1,9}(?:\.\d{1,9}){0,3}$/.test(value)) {
    throw new Error('漫画源 minAppVersion 格式无效')
  }
  return value.split('.').map(Number)
}

function validateSourceVersion(inst) {
  if (inst.minAppVersion == null || inst.minAppVersion === '') return
  // JM 1.9.5 使用 1.16 的可选工具菜单，但为不支持该菜单的宿主保留了阅读接口。
  // 不提高全局兼容版本，也不替其他版本或其他源放宽声明。
  if (inst.key === 'jm' && inst.version === '1.9.5' && inst.minAppVersion === '1.16.0'
      && typeof inst.comic?.loadInfo === 'function' && typeof inst.comic?.loadEp === 'function'
      && typeof inst.search?.load === 'function') return
  const required = versionParts(inst.minAppVersion)
  const current = versionParts(COMPAT_VERSION)
  for (let i = 0; i < Math.max(required.length, current.length); i++) {
    const diff = (required[i] || 0) - (current[i] || 0)
    if (diff > 0) throw new Error('漫画源需要 Venera ' + inst.minAppVersion + '，当前兼容版本为 ' + COMPAT_VERSION)
    if (diff < 0) break
  }
}

/**
 * 书源里直接调的全局 fetch。返回值要长得像 Response——
 * 有书源拿它 res.text() / res.json()，给个裸对象会直接抛错。
 */
function makeGlobalFetch(net) {
  return async function globalFetch(url, init) {
    const r = await net.network.fetchBytes(init?.method ?? 'GET', url, init?.headers, init?.body)
    const buf = r.body
    const text = () => new TextDecoder('utf-8').decode(buf)
    return {
      status: r.status,
      ok: r.status >= 200 && r.status < 300,
      statusText: '', // Original Venera fetch exposes an empty status text.
      headers: r.headers,
      text,
      json: async () => JSON.parse(await text()),
      arrayBuffer: async () => buf,
    }
  }
}

// 计算任务不与漫画源共享闭包。限制并发和时长，避免卡住全部书源。
let runningComputations = 0
const computations = []
function compute(code, ...args) {
  if (typeof code !== 'string' || !code.trim()) return Promise.reject(new Error('compute 需要函数字符串'))
  if (computations.length >= 16) return Promise.reject(new Error('计算任务过多'))
  return new Promise((resolve, reject) => {
    const start = () => {
      runningComputations++
      let worker, timer, done = false
      const finish = (err, value) => {
        if (done) return
        done = true
        clearTimeout(timer)
        worker?.terminate()
        runningComputations--
        if (err) reject(err)
        else resolve(value)
        computations.shift()?.()
      }
      try {
        if (!ComputeWorker) throw new Error('浏览器不支持独立计算线程')
        worker = new ComputeWorker(computeUrl, {type:'module'})
        worker.onmessage = ({data}) => data?.ok ? finish(null, data.value) : finish(new Error(data?.error || '计算失败'))
        worker.onerror = () => finish(new Error('计算线程异常'))
        timer = setTimeout(() => finish(new Error('计算超时')), 5000)
        worker.postMessage({code, args})
      } catch (err) { finish(err) }
    }
    if (runningComputations < 2) start()
    else computations.push(start)
  })
}

function rankingBoards(src) {
  const raw = src.categoryComics?.ranking
  return Array.isArray(raw) ? raw : raw ? [raw] : []
}

function cursorLoader(raw, preferNext = false) {
  const primary = preferNext ? raw?.loadNext : raw?.loadWithNext
  if (typeof primary === 'function') return primary
  return preferNext ? raw?.loadWithNext : raw?.loadNext
}

function readyBoard(board) {
  return Array.isArray(board?.options) && board.options.length > 0 &&
    (typeof board.load === 'function' || typeof cursorLoader(board) === 'function')
}

function appendCategory(src, p, cats, c, i, items) {
  if (typeof c === 'string') {
    if (p.itemType === 'search' || p.itemType === 'search_with_namespace') {
      const namespace=String(p.name??p.title??'')
      items.push({label:c,category:p.itemType==='search_with_namespace'&&namespace?namespace+':'+c:c,kind:'search',param:null})
      return
    }
    if (p.itemType && p.itemType !== 'category') return
    const params = typeof p.categoryParams === 'function' ? p.categoryParams(c) : p.categoryParams
    items.push({ label: c, category: c, param: p.groupParam ?? (Array.isArray(params) ? params[i] : params) ?? null })
  } else if (c?.target) {
    const target=c.target
    let page, a
    if(typeof target==='string'){
      const sep=target.indexOf(':')
      if(sep<0)return
      page=target.slice(0,sep)
      const value=target.slice(sep+1)
      if(page==='search')a={text:value}
      else if(page==='category'){
        const at=value.indexOf('@')
        a=at<0?{category:value}:{category:value.slice(0,at),param:value.slice(at+1)}
      }
    }else{
      page=target.page??target.action??'category'
      a=target.attributes??target
    }
    if(!a)return
    if(page==='search'){
      const keyword=a.text??a.keyword
      if(typeof keyword==='string'&&keyword.trim())items.push({label:String(c.label??keyword),category:keyword,kind:'search',param:null,options:Array.isArray(a.options)?a.options:[]})
    }else if(page==='category'){
      const category=a.category??a.keyword
      if(typeof category==='string'&&category.trim())items.push({label:String(c.label??category),category,param:a.param??null,
        ...(instanceMeta.get(src)?.publicCategoryPresets && !storeOf(src).logged ? staticCategoryPreset(p,cats,c,target,a) : {})})
    }
  }
}

async function categoryParts(src, signal) {
  const cat = src.category
  const parts = []
  let failure
  // Keep paths and declaration order, even if adjacent groups use the same label.
  // A broken loader should not hide its siblings or the ranking page.
  async function visit(p, parents, depth) {
    signal?.throwIfAborted()
    if (!p || depth > 12) return
    try {
      const path = [...parents, String(p.name ?? p.title ?? p.label ?? '')].filter(Boolean)
      const name = path.join(' / ')
      const cats = await (p.type === 'dynamic' && typeof p.loader === 'function'
        ? p.loader() : typeof p.categories === 'function' ? p.categories() : p.categories ?? p.children)
      signal?.throwIfAborted()
      let items = []
      function flush() {
        if (!items.length) return
        if (p.type === 'random' && Number.isInteger(p.randomNumber) && p.randomNumber > 0 && p.randomNumber < items.length) {
          for (let i = 0; i < p.randomNumber; i++) {
            const j = i + Math.floor(Math.random() * (items.length - i))
            ;[items[i], items[j]] = [items[j], items[i]]
          }
          items.length = p.randomNumber
        }
        parts.push({ name, items })
        items = []
      }
      if (Array.isArray(cats)) {
        for (const [i, c] of cats.entries()) {
          if (c && typeof c === 'object' && !c.target && (c.parts || c.categories || c.children || c.loader)) {
            flush()
            await visit(c, path, depth + 1)
          } else {
            try { appendCategory(src, p, cats, c, i, items) }
            catch (err) { failure ??= failureKind(err) }
          }
        }
      }
      flush()
      if (Array.isArray(p.parts)) for (const child of p.parts) await visit(child, path, depth + 1)
    } catch (err) {
      signal?.throwIfAborted()
      if (err?.name === 'AbortError') throw err
      failure ??= failureKind(err)
    }
  }
  if (Array.isArray(cat?.parts)) for (const part of cat.parts) await visit(part, [], 0)
  if (cat?.enableRankingPage !== false) {
    rankingBoards(src).forEach((rank, board) => {
      if (!readyBoard(rank)) return
      const name = String(rank.title ?? rank.name ?? '排行榜')
      const items = rank.options.map(raw => {
        const { value, label } = parseChoice(raw)
        return { kind: 'ranking', board, label, category: name, param: value }
      })
      parts.push({ name, items })
    })
  }
  return { title: String(cat?.title ?? ''), parts, failure }
}

function supportsSearch(inst) {
  const search = inst.search
  return (typeof search === 'function' && search !== ComicSource.prototype.search) ||
    typeof search?.load === 'function' || typeof search?.loadNext === 'function' || typeof search?.loadWithNext === 'function'
}

function sourceCapabilities(inst) {
  const legacy = method => typeof inst[method] === 'function' && inst[method] !== ComicSource.prototype[method]
  const boards = rankingBoards(inst)
  const modern = typeof inst.comic?.loadInfo === 'function'
  const search = inst.search
  const unsupportedSettings = Object.values(inst.settings ?? {}).some(item =>
    !['switch','select','input','callback'].includes(item?.type))
  return {
    search: supportsSearch(inst),
    account: !!inst.account || legacy('login'),
    favorites: !!inst.favorites || legacy('getFavorites'),
    comments: typeof inst.comic?.loadComments === 'function' || typeof inst.comic?.loadChapterComments === 'function' || legacy('loadComments'),
    category: !!inst.category?.parts?.length,
    ranking: boards.length > 0 && inst.category?.enableRankingPage !== false,
    rankingReady: boards.some(readyBoard),
    explore: Array.isArray(inst.explore) && inst.explore.length > 0,
    detail: modern || legacy('loadComicDetails'),
    chapters: modern || legacy('loadEpisodes') || legacy('loadComicDetails'),
    images: typeof inst.comic?.loadEp === 'function' || legacy('loadImages'),
    thumbnails: typeof inst.comic?.loadThumbnails === 'function',
    unsupportedSettings,
    declaredSearch: search !== ComicSource.prototype.search,
    newer: inst.key === 'jm' && inst.version === '1.9.5' && inst.minAppVersion === '1.16.0',
  }
}

function failureKind(error) {
  const message = String(error?.message ?? error)
  if (message === '诊断请求已达上限') return 'limit'
  if (/\b429\b|限流|请求受限/.test(message)) return 'limited'
  if (/\b40[13]\b|需要登录|浏览器验证|拒绝访问/.test(message)) return 'denied'
  if (/\b5\d\d\b|源站服务异常/.test(message)) return 'upstream'
  if (/无效图片|不是有效图片|图片处理结果为空/.test(message)) return 'decode'
  if (/minAppVersion|需要 Venera/.test(message)) return 'version'
  if (/没有实现|未适配|不支持|is not a function|没有 load|not defined|未实现/.test(message)) return 'unsupported'
  if (/网络|请求失败|HTTP|status code|转发|浏览器验证|fetch|network|超时|timeout|限流|断开/i.test(message)) return 'network'
  return 'script'
}

function loadSource(key, script, mode) {
  const m = script.match(/class\s+([A-Za-z_$][\w$]*)\s+extends\s+ComicSource/)
  if (!m) throw new Error('脚本里没找到继承 ComicSource 的类')

  const net = createNetwork(key)
  const dialogs = createSourceUI(respond)
  const factory = new Function(
    'ComicSource', 'Comic', 'ComicDetails', 'Chapter', 'Cookie',
    'Network', 'HtmlDocument', 'HtmlElement', 'Convert', 'UI',
    'createUuid', 'randomInt', 'randomDouble', 'console', 'fetch', 'APP', 'ImageLoadingConfig', 'compute',
    `${script}\n;return ${m[1]}`,
  )

  // 后台不将书源的调试输出或上游响应写入开发者控制台。
  const quiet = () => {}
  const logger = mode ? { log:quiet, debug:quiet, info:quiet, warn:quiet, error:quiet, trace:quiet } : console
  const Ctor = factory(
    ComicSource, Comic, ComicDetails, Chapter, Cookie,
    net.network, HtmlDocument, HtmlElement, { ...Convert }, { ...dialogs.ui },
    createUuid, randomInt, randomDouble, logger, makeGlobalFetch(net), { ...APP }, ImageLoadingConfig, compute,
  )

  const inst = new Ctor()
  if (inst.key == null || inst.key === '') inst.key = key
  if (typeof inst.key !== 'string' || !inst.key.trim()) throw new Error('漫画源标识无效')
  validateSourceVersion(inst)
  instanceMeta.set(inst, { net, key, dialogs })
  return inst
}

function createUuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}
const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min
const randomDouble = (min, max) => Math.random() * (max - min) + min

/** 书源的 explore 返回值有三种写法，统一成 { comics } 或 { parts } */
// 游标只存在当前 Worker 内存中，不持久化请求令牌。
const cursorPages = new Map()
const cursorNextDescriptor = Object.getOwnPropertyDescriptor, cursorHasOwn = Object.hasOwn
// Native Venera uses String? next. Preserve opaque strings exactly; malformed
// fields stop the chain without losing valid results or invoking a converter.
function cursorNext(result) {
  if (result == null || typeof result !== 'object') return null
  const descriptor = cursorNextDescriptor(result, 'next')
  if (!descriptor || !cursorHasOwn(descriptor, 'value')) return null
  const value = descriptor.value
  return typeof value === 'string' && value.length > 0 && value.length <= 8192 ? value : null
}
async function cursorPage(key, page, load, signal) {
  if (!Number.isSafeInteger(page) || page < 1) throw Error('页码无效')
  let state=cursorPages.get(key)
  if (!state || page===1) {
    if(cursorPages.size>=64) cursorPages.delete(cursorPages.keys().next().value)
    state={pages:new Map([[1,null]]),endPage:null}
    cursorPages.set(key,state)
  }
  const {pages}=state
  if (state.endPage != null && page > state.endPage) return {comics:[],maxPage:state.endPage}
  let start=page
  while(start>1 && !pages.has(start) && page-start<2) start--
  if(!pages.has(start)) throw Error('分页已过期，请返回第一页')
  for(let i=start;i<=page;i++){
    signal?.throwIfAborted()
    const token=pages.get(i)
    if(i>1 && token==null) return {comics:[],maxPage:i-1}
    const result=await load(token)
    signal?.throwIfAborted()
    const next=cursorNext(result)
    // A cursor may cycle through several tokens, not merely repeat the adjacent one.
    const more=next!==null && ![...pages].some(([n,t])=>n<=i && t===next)
    const nextToken=more?next:null
    // Reloading an earlier page can change its cursor. Do not reuse subsequent
    // page tokens from the superseded chain.
    if(!pages.has(i+1) || pages.get(i+1)!==nextToken){
      for(const n of pages.keys()) if(n>i+1) pages.delete(n)
      state.endPage=null
    }
    pages.set(i+1,nextToken)
    if(!more)state.endPage=i
    if(pages.size>100)pages.delete(pages.keys().next().value)
    if(i===page)return {comics:comicPage(result)?.comics??[],maxPage:more?state.endPage:i}
  }
}

// Old method sources return a bare array or a page with a list field.
// A bare array does not declare a next page.
function comicPage(out) {
  if (Array.isArray(out)) return { comics:out, maxPage:1 }
  if (out == null || Array.isArray(out.comics) || Array.isArray(out.parts)) return out ?? null
  if (Array.isArray(out.list)) return { comics:out.list, maxPage:out.maxPage ?? out.totalPages ?? 1 }
  return out
}

function normalizeExplore(out) {
  if (!out) return null
  // 有的直接返回 parts 数组
  if (Array.isArray(out?.data)) return {
    parts:out.data.flatMap(x=>Array.isArray(x)?[{comics:x}]:Array.isArray(x?.comics)?[x]:x?.id!=null?[{comics:[x]}]:[]).filter(x=>x.comics.some(Boolean)),
    maxPage:out.maxPage,
  }
  if (Array.isArray(out)) return out[0]?.id!=null ? {comics:out,maxPage:1} : { parts: out,maxPage:1 }
  if (Array.isArray(out.comics) || Array.isArray(out.parts)) return out
  // singlePageWithMultiPart 返回 { 分区名: [漫画] }
  const entries = Object.entries(out).filter(([, v]) => Array.isArray(v))
  if (entries.length) return { maxPage: 1, parts: entries.map(([title, comics]) => ({ title, comics })) }
  return out
}

/**
 * 新版书源把详情和章节都放在 comic.loadInfo 里，章节是 { 章节id: 标题 }，
 * 有分组的会再套一层 { 分组名: { 章节id: 标题 } }。
 */
// Keep dictionary inspection on native, captured operations (not source
// objects' getters/iterators or conversion methods). This is not a separate
// malicious-script sandbox: JS Proxy traps remain a shared-runtime limitation.
const chapterKeys = Object.keys, chapterNames = Object.getOwnPropertyNames, chapterDescriptor = Object.getOwnPropertyDescriptor
const chapterProto = Object.getPrototypeOf, chapterOwn = Object.hasOwn
const chapterMapEntries = Map.prototype.entries, chapterMapNext = Object.getPrototypeOf(new Map().entries()).next
const chapterApply = Reflect.apply, chapterFinite = Number.isFinite
// Old Venera singlePageWithMultiPart returns a map of named comic arrays.
// Support a genuine JS Map as well as the pre-existing object route. Only
// own scalar data is projected to the original Comic list metadata.
function legacyExploreMap(value) {
  let iterator
  try { iterator=chapterApply(chapterMapEntries,value,[]) } catch { return null }
  const invalid=()=>{throw Error('书源返回的单页探索分区格式无效或超限')}
  const parts=[]
  let totalRows=0, totalChars=0
  const text=(v,max)=>{
    if(typeof v!=='string'||v.length>max||(totalChars+=v.length)>4*1024*1024)invalid()
    return v
  }
  const own=(o,k)=>{
    const d=chapterDescriptor(o,k)
    if(d&&!chapterOwn(d,'value'))invalid()
    return d?.value
  }
  function arrayData(input,max){
    if(!Array.isArray(input))invalid()
    const length=own(input,'length')
    if(!Number.isSafeInteger(length)||length<0||length>max)invalid()
    const rows=[]
    for(let i=0;i<length;i++){
      const d=chapterDescriptor(input,i)
      if(!d||!chapterOwn(d,'value'))invalid()
      rows.push(d.value)
    }
    return rows
  }
  function comicData(row){
    if(!row || typeof row!=='object'||Array.isArray(row))invalid()
    const id=text(own(row,'id'),8192), title=text(own(row,'title'),4096)
    if(!id.trim())invalid()
    const comic={id,title}
    for(const [k,max] of [['cover',8192],['subtitle',4096],['subTitle',4096],['description',32768],['language',128]]){
      const v=own(row,k)
      if(v!=null)comic[k]=text(v,max)
    }
    const tags=own(row,'tags')
    if(tags!=null)comic.tags=arrayData(tags,256).map(t=>text(t,1024))
    const pages=own(row,'maxPage')
    if(pages!=null){
      if(!Number.isSafeInteger(pages)||pages<0)invalid()
      comic.maxPage=pages
    }
    const stars=own(row,'stars')
    if(stars!=null){
      if(!chapterFinite(stars)||stars<0||stars>5)invalid()
      comic.stars=stars
    }
    return comic
  }
  for(;;){
    const item=chapterApply(chapterMapNext,iterator,[])
    if(item.done)return {parts,maxPage:1}
    if(parts.length>=128)invalid()
    const [key,value]=item.value
    const title=text(key,512)
    if(!title.trim())invalid()
    const rows=arrayData(value,2048)
    if((totalRows+=rows.length)>8192)invalid()
    parts.push({title,comics:rows.map(comicData)})
  }
}
function chaptersToEpisodes(chapters) {
  if (chapters == null) return []
  if (Array.isArray(chapters)) {
    const episodes = []
    const invalid = () => { throw new Error('书源返回的有序目录格式无效或章节重复') }
    function append(rows, group) {
      if (!Array.isArray(rows) || episodes.length + rows.length > 100000) invalid()
      const ids = new Set()
      for (const row of rows) {
        if (typeof row?.id !== 'string' || !row.id.trim() || row.id.length > 8192 ||
            typeof row.title !== 'string' || row.title.length > 65536 ||
            'chapters' in row || ids.has(row.id)) invalid()
        ids.add(row.id)
        episodes.push(group ? { id: row.id, title: row.title, group } : { id: row.id, title: row.title })
      }
    }
    if (Array.isArray(chapters[0]?.chapters)) {
      if (chapters.length > 10000) invalid()
      const groups = new Set()
      for (const part of chapters) {
        if (typeof part?.title !== 'string' || !part.title.trim() || part.title.length > 65536 ||
            groups.has(part.title) || 'id' in part) invalid()
        groups.add(part.title)
        append(part.chapters, part.title)
      }
    } else append(chapters)
    return episodes
  }
  // Venera's flat ComicChapters.fromJson converts primitive values to
  // titles (e.g. 0, 2.5, false). Never call a returned object's toString or
  // read an accessored dictionary entry. Maps remain a supported extension.
  const invalid = () => { throw new Error('书源返回的章节字典格式无效') }
  const isTitle = value => typeof value === 'string' ||
    typeof value === 'number' && chapterFinite(value) || typeof value === 'boolean'
  function titleOf(value) {
    if (!isTitle(value)) invalid()
    const title = typeof value === 'string' ? value : `${value}`
    if (title.length > 65536) invalid()
    return title
  }
  function entriesOf(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
    // The intrinsic Map iterator avoids invoking a source-owned entries
    // method and supports cross-realm Map instances in the test harness.
    let map
    try { map = chapterApply(chapterMapEntries, value, []) } catch { /* plain dictionary */ }
    if (map) {
      const entries = []
      for (;;) {
        const item = chapterApply(chapterMapNext, map, [])
        if (item.done) return entries
        if (entries.length >= 100000) invalid()
        entries.push(item.value)
      }
    }
    const proto = chapterProto(value)
    if (proto !== null && chapterProto(proto) !== null) invalid()
    const keys = chapterKeys(value)
    if (keys.length > 100000) invalid()
    return keys.map(key => {
      const descriptor = chapterDescriptor(value, key)
      if (!descriptor || !chapterOwn(descriptor, 'value')) invalid()
      return [key, descriptor.value]
    })
  }
  const out = []
  function append(id, title, group) {
    if (typeof id !== 'string' || !id.trim() || id.length > 8192 || out.length >= 100000) invalid()
    out.push(group === undefined ? {id,title:titleOf(title)} : {id,title:titleOf(title),group})
  }
  for (const [key, value] of entriesOf(chapters)) {
    if (isTitle(value)) append(key,value)
    else {
      if (typeof key !== 'string' || !key.trim() || key.length > 65536) invalid()
      for (const [id, title] of entriesOf(value)) append(id,title,key)
    }
  }
  return out
}

/** 详情要请求一次网页，详情和章节又是分开调的，缓存一下免得请求两遍 */
const infoCache = new Map()
const infoPending = new Map()

/**
 * optionList 的选项写成「值-显示名」，* 开头表示默认选中。
 * load 收到的是值本身（空值写成 -显示名），不是整串。
 * showWhen / notShowWhen 按当前分类过滤——Venera 传的是过滤后的紧凑数组，
 * 不适用的项直接不出现，位置对不上的话书源会拼错参数。
 */
// Static, own, bounded modern category target presets only. Ordinary source
// eligibility comes from the caller's already available public metadata.
// No dynamic loader/tag/explore path is added; a shared JS Worker cannot
// guarantee isolation of adversarial Proxy traps (existing runtime limit).
function staticCategoryPreset(part, cats, item, target, attrs) {
  try {
    const own = (object,key) => chapterDescriptor(object,key)?.value
    const type = own(part,'type')
    if ((type !== 'fixed' && type !== 'random') || own(part,'categories') !== cats ||
        own(item,'target') !== target || !target || typeof target !== 'object' ||
        own(target,'page') !== 'category' || own(target,'attributes') !== attrs ||
        !attrs || typeof attrs !== 'object' || Array.isArray(attrs)) return {}
    const d = chapterDescriptor(attrs,'options')
    if (!d) return {}
    const invalid = {categoryPreset:{invalid:true}}
    const validText = value => typeof value === 'string' && value.length <= 256 &&
      !/[\u0000-\u001f\u007f/\\%]/u.test(value) && !/(?:https?|ftp|file|data|javascript|blob|mailto|ws|wss):/i.test(value)
    const category = own(attrs,'category'), param = own(attrs,'param'), paramDescriptor=chapterDescriptor(attrs,'param')
    if (!chapterKeys(target).every(k=>k==='page'||k==='attributes') ||
        !chapterKeys(attrs).every(k=>k==='category'||k==='param'||k==='options') ||
        !validText(category) || !category.trim() || category.startsWith('__') ||
        (paramDescriptor && !chapterOwn(paramDescriptor,'value')) ||
        (param != null && !validText(param)) || !chapterOwn(d,'value')) return invalid
    if (d.value == null) return {}
    if (!Array.isArray(d.value)) return invalid
    const length = own(d.value,'length')
    if (!Number.isSafeInteger(length) || length < 0 || length > 32) return invalid
    if (!length) return {}
    const values = []
    let size=0
    for (let n=0;n<length;n++) {
      const option = own(d.value,n)
      if (!validText(option) || (size+=option.length)>4096) return invalid
      values.push(option)
    }
    return {categoryPreset:{values}}
  } catch { return {} }
}

// A deliberately narrow, static public subset of Venera search.optionList.
// Both the value and displayed label must identify the same neutral choice.
// No arbitrary source option labels, numeric IDs, accessors or callbacks.
const publicSearchLanguage = [
  ['all','all languages','全部','全部语言','全部語言','不限'],
  ['en','english','英语','英語','英文'],
  ['zh','chinese','中文','汉语','漢語'],
  ['ja','japanese','日语','日語','日文'],
  ['ko','korean','韩语','韓語','韩文','韓文'],
  ['fr','french','法语','法語'], ['de','german','德语','德語'],
  ['es','spanish','西班牙语','西班牙語'], ['pt','portuguese','葡萄牙语','葡萄牙語'],
]
const publicSearchOrder = [
  ['new','newest','latest','最新'], ['old','oldest','最旧','最舊','最早'],
  ['popular','popularity','人气','人氣','热门','熱門'],
  ['relevance','相关度','相關度'], ['title','name','名称','名稱','标题','標題'],
]
// Older catalogs use short sort codes, or an empty field for "all".
// Only admit known literal value-label pairs in their own select group.
const publicSearchCodes = new Map([
  ['排序', ['mr-最新','mv-總排行','mv-总排行','mv_m-月排行','mv_w-周排行','mv_w-週排行',
    'mv_t-日排行','mp-最多圖片','mp-最多图片','tf-最多喜欢','tf-最多喜歡']],
  ['范围', ['all-全部','originals-正式連載','originals-正式连载','canvas-CANVAS']],
  ['搜索选项', ['-全部','name-名称','name-名稱','author-作者','local-汉化组','local-漢化組']],
])
function staticPublicSearchOptions(src) {
  try {
    if (!instanceMeta.get(src)?.publicCategoryPresets || storeOf(src).logged) return undefined
    const own = (o,k) => chapterDescriptor(o,k)?.value
    const dataArray = (array,max) => {
      if (!Array.isArray(array)) throw Error('not array')
      const n=own(array,'length')
      if (!Number.isSafeInteger(n) || n<0 || n>max) throw Error('length')
      const values=[]
      for(let i=0;i<n;i++) {
        const d=chapterDescriptor(array,i)
        if(!d || !chapterOwn(d,'value')) throw Error('missing data')
        values.push(d.value)
      }
      return values
    }
    const search=own(src,'search')
    if (!search || typeof search!=='object') return undefined
    const list=dataArray(own(search,'optionList'),4)
    if (!list.length) return undefined
    return list.map(group=>{
      if(!group || typeof group!=='object' || chapterProto(group)!==Object.prototype ||
         !chapterNames(group).every(k=>['label','type','options','default'].includes(k)&&chapterOwn(chapterDescriptor(group,k),'value'))) throw Error('group')
      const label=own(group,'label'), kind=own(group,'type')??'select'
      if(typeof label!=='string' || label.length>32 || !['select','multi-select','dropdown'].includes(kind)) throw Error('label')
      const l=label.toLowerCase()
      const table=['language','lang','语言','語言','语种','語種'].includes(l)?publicSearchLanguage:
        ['sort','order','排序','顺序','順序','sort by','order by'].includes(l)?publicSearchOrder:null
      const codes=kind==='select'?publicSearchCodes.get(label):undefined
      if(!table&&!codes) throw Error('unknown group')
      const raw=dataArray(own(group,'options'),16), choices=[], stars=[]
      if(!raw.length) throw Error('empty group')
      for(const r of raw) {
        if(typeof r!=='string'||!r.length||r.length>64) throw Error('choice')
        const {value,label:text}=parseChoice(r)
        if(choices.some(c=>c.value===value)||(!codes?.includes(r.replace(/^\*/,''))&&
          !table?.some(aliases=>aliases.includes(value.toLowerCase())&&aliases.includes(text.toLowerCase())))) throw Error('unknown choice')
        choices.push({value,label:text})
        if(r.startsWith('*')) stars.push(value)
      }
      const declared=v=>typeof v==='string'&&choices.some(c=>c.value===v)
      const def=own(group,'default')
      let value
      if(kind==='multi-select') {
        let selected=def??stars
        if(typeof selected==='string') {
          try{selected=JSON.parse(selected)}catch{selected=[selected]}
        }
        selected=dataArray(selected,16)
        if(!selected.every(declared)||new Set(selected).size!==selected.length) throw Error('default')
        value=JSON.stringify(selected)
      } else {
        if(stars.length>1) throw Error('default')
        value=def??stars[0]??(kind==='dropdown'?null:choices[0].value)
        if(!(value===null&&kind==='dropdown')&&!declared(value)) throw Error('default')
      }
      return {label,type:kind,choices,value}
    })
  } catch { return undefined }
}

// Original Venera translates explore tabs and category-filter labels, not
// underlying targets/values. Only known ordinary credential-free sources
// with own static string dictionaries may supply display-only translations.
function staticCatalogLabel(src, text) {
  if (typeof text !== 'string' || !text || text.length > 512) return text
  try {
    if (!instanceMeta.get(src)?.publicCategoryPresets || storeOf(src).logged) return text
    const record = v => v !== null && typeof v === 'object' &&
      (chapterProto(v) === Object.prototype || chapterProto(v) === null)
    const own = (v,k) => chapterDescriptor(v,k)
    const translation = own(src,'translation')
    if (!translation || !chapterOwn(translation,'value') || !record(translation.value)) return text
    const dict = translation.value
    const locale = APP.locale
    const region = own(dict,locale)
    // An existing regional dictionary is authoritative; do not look up its
    // missing keys in another dictionary. Only absent region falls back.
    const selected = region ?? own(dict,locale.split('_')[0])
    if (!selected || !chapterOwn(selected,'value') || !record(selected.value)) return text
    const leaf = own(selected.value,text)
    if (!leaf || !chapterOwn(leaf,'value')) return text
    const label=leaf.value
    return typeof label === 'string' && label.length <= 512 && label.trim() &&
      !/[\u0000-\u001f\u007f]/.test(label) ? label : text
  } catch { return text }
}
function staticCatalogFilters(src, filters) {
  return filters.map(f=>({...f,label:staticCatalogLabel(src,f.label),
    choices:f.choices.map(c=>({...c,label:staticCatalogLabel(src,c.label)}))}))
}

function parseChoice(raw) {
  const text = String(raw).replace(/^\*/, '')
  const i = text.indexOf('-')
  return { value: i < 0 ? text : text.slice(0, i), label: i < 0 ? text : text.slice(i + 1) }
}

function optionGroups(list, category) {
  return (Array.isArray(list) ? list : []).filter(o => o && (category == null ||
    ((!Array.isArray(o.showWhen) || o.showWhen.includes(category)) &&
     (!Array.isArray(o.notShowWhen) || !o.notShowWhen.includes(category))))).map(o => {
    const raw = Array.isArray(o.options) ? o.options : []
    const choices = raw.map(parseChoice)
    const stars = []
    const ascending = new Set()
    if (category != null) choices.forEach(({value, label}, i) => {
      if (/正序|升序/.test(label) && !String(raw[i]).startsWith('*')) ascending.add(value)
    })
    for (const [index, option] of raw.entries()) {
      if (!String(option).startsWith('*')) continue
      const choice = choices[index]
      // 旧分类用 *field 表示倒序，field 表示正序。只有成对出现才是排序符号。
      if (ascending.has(choice.value) && /倒序|降序/.test(choice.label)) {
        choice.value = '-' + choice.value
      } else stars.push(choice.value)
    }
    let value = o.default != null ? String(o.default) : stars[0] ?? choices[0]?.value ?? ''
    if (category == null && o.type === 'multi-select') {
      let selected = o.default ?? stars
      if (typeof selected === 'string') {
        try { selected = JSON.parse(selected) } catch { selected = [selected] }
      }
      value = JSON.stringify(Array.isArray(selected) ? selected : [String(selected)])
    } else if (category == null && o.type === 'dropdown' && o.default == null && !stars.length) {
      value = null
    }
    return { label: String(o.label ?? ''), choices, value, type: o.type ?? 'select' }
  })
}

function tagTarget(src, namespace, tag) {
  const hook = src.comic?.onClickTag
  const target = typeof hook === 'function' ? hook.call(src.comic, namespace, tag)
    : { page: 'search', attributes: { text: tag } }
  if (!target) return null
  const page = target.page ?? target.action
  const a = target.attributes ?? target
  const text = (page === 'category' ? a.category : a.text) ?? a.keyword
  if (typeof text !== 'string' || !text.trim()) return null
  if (page === 'category') return { label:tag, category:text, param:a.param ?? null }
  if (page !== 'search') return null
  return {label:tag, kind:'search', category:text, param:null, options:Array.isArray(a.options) ? a.options : []}
}

async function categoryOptions(raw, category, param) {
  const list = typeof raw?.optionLoader === 'function'
    ? await raw.optionLoader(category, param) : raw?.optionList
  return optionGroups(list, category)
}

async function loadInfo(src, sourceKey, comicId, referer, signal, fresh) {
  const ck = JSON.stringify([sourceKey,comicId,referer || ''])
  if (fresh) infoCache.delete(ck)
  const hit = infoCache.get(ck)
  if (hit && Date.now() - hit.at < 60_000) return hit.data

  const pending = infoPending.get(ck)
  if (pending) return pending

  // 新版书源是 comic.loadInfo，老版是 loadComicDetails
  const comic = src.comic
  const fn = comic?.loadInfo ?? src.loadComicDetails
  if (typeof fn !== 'function') throw new Error('书源没有实现详情')
  const task = (async () => {
    const data = await fn.call(comic?.loadInfo ? comic : src, comicId)
    if (!signal?.aborted && sources.get(sourceKey) === src) infoCache.set(ck, { at: Date.now(), data })
    return data
  })().finally(() => { if (infoPending.get(ck) === task) infoPending.delete(ck) })
  infoPending.set(ck, task)
  return task
}

const activeCalls = new Map()
let sourceLoadGeneration = 0

function postResult(...args) {
  respond(...args)
}

async function handleMessage(msg, callSignal) {
  const reply = (...args) => {
    if (callSignal?.aborted) return
    if (diagnosticFailure && msg.cmd === 'call') {
      postResult({ id: msg.id, ok: false, reason: failureKind(diagnosticFailure), error: '书源操作失败' })
    } else postResult(...args)
  }
  try {
    if (msg.cmd === 'load') {
      diagnosticFailure = undefined
      remainingRequests = msg.mode === 'diagnose'
        ? (Number.isInteger(msg.requestLimit) ? Math.max(0, Math.min(msg.requestLimit, 40)) : 40)
        : Infinity
      const generation = ++sourceLoadGeneration
      const clearSources = () => {
        sources.clear()
        cursorPages.clear()
        infoCache.clear()
        infoPending.clear()
      }
      clearSources()
      const canceled = () => {
        if (generation === sourceLoadGeneration) clearSources()
      }
      const checkGeneration = () => {
        if (generation !== sourceLoadGeneration) throw new Error('漫画源加载已被新配置替换')
        callSignal?.throwIfAborted()
      }
      const loaded = []
      const failed = []
      const configuredKeys = new Set()
      callSignal?.addEventListener('abort', canceled, { once: true })
      try {
        for (const s of msg.sources) {
          checkGeneration()
          try {
            if (typeof s.key !== 'string' || !s.key.trim()) throw new Error('漫画源配置标识无效')
            if (configuredKeys.has(s.key)) throw new Error('重复的漫画源配置标识：' + s.key)
            configuredKeys.add(s.key)
            const inst = loadSource(s.key, s.script, msg.mode)
            const key = inst.key
            if (sources.has(key)) throw new Error('重复的漫画源标识：' + key)
            const meta = instanceMeta.get(inst)
            const net = meta.net
            meta.publicCategoryPresets = s.publicCategoryPresets === true && s.hasToken === false && s.hasCookie === false
            const store = storeOf(inst)
            store.logged = false
            meta.mode = msg.mode
            if (s.runtime) {
              for (const [field, value] of Object.entries(s.runtime.items || {})) store.data.set(field, value)
              const updates = new Map()
              const publish = (field, value) => respond({ runtimeChange: {
                key:s.key, epoch:s.runtime.epoch, field,
                value:['boolean','number','string'].includes(typeof value) && (typeof value !== 'string' || value.length<=32) ? value : undefined,
              } })
              store.persist = (field, value) => {
                if (typeof field !== 'string' || field.length > 64 || generation !== sourceLoadGeneration || meta.mode === 'diagnose' || callSignal?.aborted) return
                if (sources.get(key) === inst) publish(field, value)
                else if (updates.has(field) || updates.size < 64) updates.set(field, value)
              }
              meta.commit = () => { updates.forEach((v,k)=>publish(k,v)); updates.clear() }
            }
            let settings = []
            // 旧源可能有同名 getter，读取设置失败不能让搜索和阅读入口消失。
            try { settings = sourceSettings(inst, s.settings, store) } catch {}
            if (msg.mode !== 'diagnose' || msg.requestLimit !== 0) {
              await net.runWithContext('', callSignal, async () => { if (inst.init) await inst.init() })
              if (diagnosticFailure) throw diagnosticFailure
            }
            checkGeneration()
            if (inst.key !== key) throw new Error('漫画源初始化时修改了标识')
            validateSourceVersion(inst)
            if (msg.mode === 'options') settings = sourceSettings(inst, {}, store)
            const publicSearchOptions = staticPublicSearchOptions(inst)
            const result = { ...(publicSearchOptions ? {publicSearchOptions} : {}), configuredKey: s.key, key, name: inst.name || s.name, version: inst.version || '', settings, ...(sourceTagSuggestions(inst) ? { tagSuggestions: true } : {}) }
            // 旧脚本的动态 getter 可能依赖初始化上下文，无法判定时保留原调用路径。
            try { result.canSearch = supportsSearch(inst) } catch {}
            if (msg.mode) {
              try {
                result.capabilities = sourceCapabilities(inst)
                result.capabilities.unsupportedSettings ||= settings.length < Object.keys(inst.settings || {}).length
              } catch { result.capabilities = null }
            }
            sources.set(key, inst)
            meta.commit?.()
            loaded.push(result)
            // 初始化成功后才公布首源；后台管理的普通 load 仍只收最终结果。
            if (msg.progress && loaded.length === 1) {
              reply({ id: msg.id, progress: result })
            }
          } catch (err) {
            checkGeneration()
            failed.push({ key: s.key, reason:failureKind(err), error: msg.mode ? '漫画源初始化失败' : String(err?.message ?? err) })
          }
        }
        checkGeneration()
        reply({ id: msg.id, ok: true, loaded, failed })
      } finally {
        callSignal?.removeEventListener('abort', canceled)
        if (callSignal?.aborted) canceled()
      }
      return
    }

    if (msg.cmd === 'call') {
      const src = sources.get(msg.sourceKey)
      if (!src) throw new Error('书源未加载：' + msg.sourceKey)

      // Venera 的书源里 explore 是数组属性（每项有 title、type 和 load），不是方法。
      // 这两个内部方法把它拆开调：先列分类，再按索引加载其中一页。
      if (msg.method === '__explorePages') {
        const list = Array.isArray(src.explore) ? src.explore : []
        reply({
          id: msg.id,
          ok: true,
          result: list.map((x, i) => {
            const title=String(x?.title ?? `分类 ${i + 1}`)
            const displayTitle=staticCatalogLabel(src,title)
            return {index:i,title,type:String(x?.type ?? 'page'),...(displayTitle!==title?{displayTitle}:{})}
          }),
        })
        return
      }

      if (msg.method === '__loadExplore') {
        const [index, page] = msg.args ?? []
        const item = Array.isArray(src.explore) ? src.explore[index] : null
        const next = typeof item?.load !== 'function' ? cursorLoader(item,true) : undefined
        if (!item || (typeof item.load !== 'function' && typeof next !== 'function')) throw new Error('这个分类没有 load 方法')
        const pageNumber = page ?? 1
        if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) throw Error('页码无效')
        const singlePage = item.type === 'multiPartPage' || item.type === 'singlePageWithMultiPart'
        // Both Venera single-page formats invoke load() without arguments and
        // must not reload the same feed on attempts to advance beyond page 1.
        if(singlePage){
          if(typeof item.load !== 'function') throw Error('单页探索没有 load 方法')
          const raw=pageNumber===1 ? await item.load() : null
          const result=pageNumber===1
            ? (item.type==='singlePageWithMultiPart'?legacyExploreMap(raw):null)??normalizeExplore(raw)
            : null
          reply({id:msg.id,ok:true,result:{...(result??{parts:[]}),maxPage:1}})
          return
        }
        const out = typeof item.load !== 'function'
          ? await cursorPage(JSON.stringify([msg.sourceKey,'explore',index,msg.referer || '']),pageNumber,t=>next.call(item,t),callSignal)
          : await item.load(item.type==='mixed'?pageNumber-1:pageNumber)
        reply({ id: msg.id, ok: true, result: normalizeExplore(out) })
        return
      }

      if (msg.method === '__validateSettings' || msg.method === '__runSetting') {
        const meta = instanceMeta.get(src)
        if (meta.mode !== 'options') throw Error('仅允许后台操作')
        const [values, key] = msg.args
        const store = storeOf(src)
        const fields = sourceSettings(src, values, store)
        const invalid = invalidSetting(src, fields)
        if (invalid || msg.method === '__validateSettings') {
          reply({ id:msg.id, ok:true, result:{ invalid } })
          return
        }
        const action = fields.find(field => field.key === key && field.type === 'callback')
        if (!action) throw Error('未实现此操作')
        const message = await meta.dialogs.run(msg.id, callSignal, () => src.settings[key].callback())
        reply({ id:msg.id, ok:true, result:{ message, settings:sourceSettings(src, {}, store) } })
        return
      }

      if (msg.method === '__loadThumbnails') {
        const [id, next] = msg.args
        if (typeof src.comic?.loadThumbnails !== 'function') throw Error('书源没有实现缩略图分页')
        const page = await src.comic.loadThumbnails(id, next ?? null)
        const token = page?.next
        if (!Array.isArray(page?.thumbnails)) throw Error('缩略图分页数据格式无效')
        const more = (typeof token === 'string' && token.length > 0 && token.length <= 8192) || Number.isSafeInteger(token)
        reply({ id:msg.id, ok:true, result:{ thumbnails:page.thumbnails.slice(0,144), truncated:page.thumbnails.length > 144, next:more ? token : null } })
        return
      }

      if (msg.method === 'loadComicDetails') {
        const [comicId] = msg.args ?? []
        const out = await loadInfo(src, msg.sourceKey, comicId, msg.referer, callSignal, msg.fresh)
        const result = out && typeof out === 'object'
          ? { ...out, hasThumbnailLoader: typeof src.comic?.loadThumbnails === 'function' } : out ?? null
        reply({ id: msg.id, ok: true, result })
        return
      }

      if (msg.method === 'loadEpisodes') {
        const [comicId] = msg.args ?? []
        // A detail refresh already invalidated the shared metadata. Reuse it for the paired directory.
        const info = await loadInfo(src, msg.sourceKey, comicId, msg.referer, callSignal)
        const episodes = src.comic?.loadInfo && info && typeof info === 'object' && info.chapters == null
          ? [{ id: comicId, title: '正文', single: true }]
          : chaptersToEpisodes(info?.chapters)
        const legacy=!episodes.length && !src.comic?.loadInfo && typeof src.loadEpisodes==='function'
          ? await src.loadEpisodes(comicId) : null
        const list=Array.isArray(legacy)?legacy:legacy?.episodes??episodes
        const incomplete=[legacy,info].some(row=>row && (row.incomplete===true || row.partial===true ||
          row.hasMore===true || row.chaptersComplete===false || !!row.nextChapterPage ||
          Number(row.chapterCount??row.totalChapters)>list.length))
        reply({id:msg.id,ok:true,result:{episodes:list,...(incomplete?{incomplete:true}:{})}})
        return
      }

      if (msg.method === 'loadImages') {
        // 新版书源是 comic.loadEp(comicId, epId)，老版是 loadImages
        const comic = src.comic
        const fn = comic?.loadEp ?? src.loadImages
        if (typeof fn !== 'function') throw new Error('书源没有实现图片加载')
        const out = await fn.apply(comic?.loadEp ? comic : src, msg.args ?? [])
        const rows = Array.isArray(out) ? out : out?.images ?? out?.pages ?? out?.urls
        const images = Array.isArray(rows) ? rows.map(row => {
          const value = typeof row === 'string' ? row : row?.url ?? row?.src ?? row?.imageUrl ?? row?.image
          if (typeof value !== 'string') return ''
          const url = value.trim()
          return url.startsWith('//') ? 'https:' + url : url
        }).filter(Boolean) : []
        reply({ id: msg.id, ok: true, result: {images} })
        return
      }

      if (msg.method === '__imagePipeline') {
        const src = sources.get(msg.sourceKey)
        if (!src) throw new Error('书源未加载：' + msg.sourceKey)
        reply({ id: msg.id, ok: true, result: sourceImageModes(src) })
        return
      }

      if (msg.method === '__loadImage') {
        const src = sources.get(msg.sourceKey)
        if (!src) throw new Error('书源未加载：' + msg.sourceKey)
        const [url, comicId, epId, isThumb, noCache] = msg.args ?? []
        const buffer = await loadImageBytes(src, url, comicId, epId, !!isThumb, callSignal, !!noCache, msg.referer)
        if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength) throw new Error('书源没有返回有效图片数据')
        if (!callSignal?.aborted) reply({ id: msg.id, ok: true, result: { buffer } }, [buffer])
        return
      }

      if (msg.method === '__categoryParts') {
        reply({ id: msg.id, ok: true, result: await categoryParts(src, callSignal) })
        return
      }

      if (msg.method === '__ranking') {
        const [option, page = 1, board = 0] = msg.args ?? []
        const ranking = rankingBoards(src)[board]
        if (!readyBoard(ranking) || src.category?.enableRankingPage === false) throw Error('此榜单不可用')
        const result = typeof ranking.load === 'function'
          ? await ranking.load(option, page)
          : await cursorPage(JSON.stringify([msg.sourceKey,'ranking',board,option,msg.referer || '']), page,
              token => cursorLoader(ranking).call(ranking, option, token), callSignal)
        reply({id:msg.id, ok:true, result:normalizeExplore(result)})
        return
      }

      if (msg.method === '__tagTarget') {
        const [namespace, tag] = msg.args ?? []
        reply({id:msg.id, ok:true, result:tagTarget(src, namespace, tag)})
        return
      }

      if (msg.method === '__searchOptions') {
        reply({id:msg.id, ok:true, result:optionGroups(src.search?.optionList)})
        return
      }

      if (msg.method === '__categoryOptions') {
        const [category, param] = msg.args ?? []
        const result = await categoryOptions(src.categoryComics, category, param)
        reply({id:msg.id, ok:true, result:staticCatalogFilters(src,result)})
        return
      }

      if (msg.method === '__categoryComics') {
        const [category, param, page, selected] = msg.args ?? []
        const raw = src.categoryComics ?? (src.loadCategory !== ComicSource.prototype.loadCategory ? src.loadCategory : null)
        const fn = typeof raw === 'function' ? raw : raw?.load
        const next = typeof fn !== 'function' ? cursorLoader(raw) : undefined
        if (typeof fn !== 'function' && typeof next !== 'function') throw new Error('书源没有实现分类加载')
        const filters = selected ?? (await categoryOptions(raw, category, param)).map(o => o.value)
        callSignal?.throwIfAborted()
        const out = typeof fn === 'function'
          ? await fn.call(typeof raw === 'function' ? src : raw, category, param, filters, page ?? 1)
          : await cursorPage(JSON.stringify([msg.sourceKey,'category',category,param,filters,msg.referer || '']), page ?? 1,
              token => next.call(raw, category, param, filters, token), callSignal)
        reply({ id: msg.id, ok: true, result: comicPage(out) })
        return
      }

      // 新版书源把 search 写成 { load } 对象，老版是方法，两种都认
      if (msg.method==='search') {
        const [keyword,options,page]=msg.args??[]
        const search=src.search
        let result
        if (typeof search==='function') {
          result=await search.apply(src,msg.args??[])
        } else {
          const filters=options?.length?options:optionGroups(search?.optionList).map(o => o.value)
          if(typeof search?.load==='function') result=await search.load(keyword,filters,page??1)
          else {
            const next=cursorLoader(search,true)
            if(typeof next!=='function')throw Error('书源没有实现搜索')
            result=await cursorPage(JSON.stringify([msg.sourceKey,'search',keyword,filters,msg.referer || '']),page??1,
              token=>next.call(search,keyword,filters,token),callSignal)
          }
        }
        reply({id:msg.id,ok:true,result:comicPage(result)})
        return
      }
      const raw = src[msg.method]
      const fn = typeof raw === 'function' ? raw : raw?.load
      if (typeof fn !== 'function') throw new Error('书源没有实现 ' + msg.method)

      const out = await fn.apply(src, msg.args ?? [])
      reply({ id: msg.id, ok: true, result: out ?? null })
      return
    }


    throw new Error('未知指令')
  } catch (err) {
    if (!callSignal?.aborted) {
      if (msg.method==='__loadImage' && imageConfigFailures.has(err)) {
        reply({id:msg.id,ok:false,error:'图片加载配置失败，请点击重试。',errorCode:'IMAGE_CONFIG_FAILED'})
      } else reply({ id: msg.id, ok: false, reason:failureKind(err), error: instanceMeta.get(sources.get(msg.sourceKey))?.mode ? '书源操作失败' : String(err?.message ?? err) })
    }
  }
}

self.onmessage = async (e) => {
  const msg = e.data || {}
  if (msg.cmd === 'answer') {
    answerPrompt(msg)
    return
  }
  if (msg.cmd === 'ping') {
    postResult({ id: msg.id, ok: true })
    return
  }
  if (msg.cmd === 'cancel') {
    const target = activeCalls.get(Number(msg.targetId))
    if (target) {
      target.controller.abort()
      activeCalls.delete(Number(msg.targetId))
    }
    return
  }
  const controller = new AbortController()
  const call = { id: msg.id, controller, cmd: msg.cmd }
  if (msg.id != null) activeCalls.set(msg.id, call)
  // Changing the enabled source snapshot cancels queued/running reader work.
  if (msg.cmd === 'load') {
    for (const other of activeCalls.values()) {
      if (other === call || (other.cmd !== 'call' && other.cmd !== 'load') || other.controller.signal.aborted) continue
      other.controller.abort()
      activeCalls.delete(other.id)
      postResult({id:other.id, ok:false, error:'漫画源加载已被新配置替换'})
    }
  }
  try {
    const inst = msg.cmd === 'call' ? sources.get(msg.sourceKey) : undefined
    const meta = inst ? instanceMeta.get(inst) : null
    if (meta && msg.method !== '__loadImage') {
      await meta.net.runWithContext(msg.referer, controller.signal, async () => {
        if (sources.get(msg.sourceKey) !== inst) throw new Error('漫画源加载已被新配置替换')
        await handleMessage(msg, controller.signal)
      })
    } else {
      await handleMessage(msg, controller.signal)
    }
  } catch (err) {
    if (!controller.signal.aborted) postResult({id:msg.id, ok:false, error:String(err?.message ?? err)})
  } finally {
    if (msg.id != null && activeCalls.get(msg.id) === call) activeCalls.delete(msg.id)
  }
}
