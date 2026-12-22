// Browser-only synchronous digest adapter. CryptoJS 4.2.0 is already pinned in
// package-lock.json. No network, secrets, private protocol, decryption, or new dependency.
// Rebuild: node scripts/build-venera-digest.mjs
import core from 'crypto-js/core.js'
import sha1 from 'crypto-js/sha1.js'
import sha256 from 'crypto-js/sha256.js'
import sha512 from 'crypto-js/sha512.js'
import hmacMd5 from 'crypto-js/hmac-md5.js'
import hmacSha1 from 'crypto-js/hmac-sha1.js'
import hmacSha256 from 'crypto-js/hmac-sha256.js'
import hmacSha512 from 'crypto-js/hmac-sha512.js'

const digests = new Map([['sha1', sha1], ['sha256', sha256], ['sha512', sha512]])
const hmacs = new Map([['md5', hmacMd5], ['sha1', hmacSha1], ['sha256', hmacSha256], ['sha512', hmacSha512]])

function toWords(bytes) {
  const words = []
  for (let i = 0; i < bytes.length; i++) words[i >>> 2] |= bytes[i] << (24 - 8 * (i % 4))
  return core.lib.WordArray.create(words, bytes.length)
}

function fromWords(value) {
  const result = new Uint8Array(value.sigBytes)
  for (let i = 0; i < result.length; i++) result[i] = (value.words[i >>> 2] >>> (24 - 8 * (i % 4))) & 255
  return result
}

export function digestBytes(hash, bytes) {
  const digest = digests.get(hash)
  if (!digest) throw new Error('不支持的摘要算法')
  return fromWords(digest(toWords(bytes)))
}

export function hmacBytes(hash, key, bytes) {
  const hmac = hmacs.get(hash)
  if (!hmac) throw new Error('不支持的 HMAC 算法')
  return fromWords(hmac(toWords(bytes), toWords(key)))
}
