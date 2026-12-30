export function mockBucket() {
  const objects = new Map()
  const bucket = {
    async put(key, value, options = {}) {
      if (options.onlyIf?.etagDoesNotMatch === '*' && objects.has(key)) return null
      const body = Buffer.from(value)
      const entry = { key, size: body.length, body, customMetadata: options.customMetadata,
        httpMetadata: options.httpMetadata, arrayBuffer: async () => Uint8Array.from(body).buffer }
      objects.set(key, entry)
      return entry
    },
    async get(key) { return objects.get(key) ?? null },
    async head(key) { return objects.get(key) ?? null },
    async delete(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key) },
    async list({ prefix, startAfter = '', limit, include }) {
      const keys = [...objects.keys()].filter(k => k.startsWith(prefix) && k > startAfter).sort()
      const entries = keys.slice(0, limit).map(key => ({
        key, customMetadata: include?.includes('customMetadata') ? objects.get(key).customMetadata : undefined,
      }))
      return { objects: entries, truncated: keys.length > entries.length }
    },
  }
  return { objects, bucket }
}
