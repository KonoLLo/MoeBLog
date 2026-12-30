import { getSecret } from './secret'
import type { Bindings } from './types'

const text = new TextEncoder()

// 分离不同用途的授权，绑定记录和关联数据。Emby 沿用原有派生参数及密文格式。
export async function credentialVault<T>(env: Bindings, purpose: 'Emby' | 'TMDB' | 'Maintenance', id: string, context: string) {
  const secret = await getSecret(env, env.DB, 'session')
  const base = await crypto.subtle.importKey('raw', text.encode(secret), 'HKDF', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: text.encode(id), info: text.encode('MoeBLog/' + purpose + '/v1'),
  }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const additionalData = text.encode(context)
  return {
    async seal(value: T) {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key,
        text.encode(JSON.stringify(value)))
      return btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)))
    },
    async open(value: string): Promise<T> {
      const data = Uint8Array.from(atob(value), c => c.charCodeAt(0))
      const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12), additionalData },
        key, data.subarray(12))
      return JSON.parse(new TextDecoder().decode(raw))
    },
  }
}
