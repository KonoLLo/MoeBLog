import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

// 与 Worker 打包时相同，允许 src 中的无扩展名相对导入。
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && !specifier.endsWith('.ts')) {
      return next(specifier + '.ts', context)
    }
    return next(specifier, context)
  },
})
const { cached, invalidatePrefix } = await import('../src/lib/cache.ts')
const { siteBootstrap } = await import('../src/lib/bootstrap.ts')
const { ensureSchema } = await import('../src/lib/schema.ts')
const { default: blog } = await import('../src/modules/blog/index.ts')
hook.deregister()

test('公开配置安全嵌入，超限回退，只有首页提示预加载列表', () => {
  const payload = { site_name: '测试</script><script>alert(1)</script>', session_secret: 'private' }
  const html = siteBootstrap(payload, true)
  assert.equal(html.includes('private'), false)
  assert.match(html, /posts\?page=1/)
  assert.equal(html.match(/<\/script>/g)?.length, 1)
  assert.deepEqual(JSON.parse(html.match(/application\/json"[^>]*>(.*?)<\/script>/)[1]), { site_name: payload.site_name })
  assert.doesNotMatch(siteBootstrap(payload, false), /rel="preload"/)
  assert.equal(siteBootstrap({ site_name: '站'.repeat(9000) }, true), '')
})

test('同一实例并发启动只做一次 D1 探测，失败后可以重试', async () => {
  let calls = 0
  const db = {
    prepare: () => ({
      bind() { return this },
      async first() {
        if (++calls === 1) throw Error('temporary')
        return { ok: 1 }
      },
    }),
  }
  await assert.rejects(ensureSchema(db), /temporary/)
  await Promise.all(Array.from({ length: 12 }, () => ensureSchema(db)))
  assert.equal(calls, 2)
})

test('视频列表请求中断不会阻塞下一次请求，已完成的数据仍可复用', async () => {
  const interrupted = new Promise(() => {})
  const key = 'video-sites-interrupted'
  void cached({}, key, 600, () => interrupted)
  const result = await cached({}, key, 600, async () => [80])
  assert.deepEqual(result, [80])
  assert.deepEqual(await cached({}, key, 600, async () => assert.fail()), [80])
})

test('同一请求内同键并发冷读只消耗一次 KV 读取和一次回源', async () => {
  let gets = 0, loads = 0, puts = 0
  const env = { CACHE: { async get() { gets++ }, async put() { puts++ } } }
  const data = await Promise.all(Array.from({ length: 20 }, () =>
    cached(env, 'concurrent', 60, async () => ++loads),
  ))
  assert.deepEqual([gets, loads, puts], [1, 1, 1])
  assert.ok(data.every((n) => n === 1))
})

test('文章缓存共用版本，列表未同步时撤稿也能切换版本', async (t) => {
  const kv = new Map(), edge = new Map()
  const previous = globalThis.caches
  t.after(() => { globalThis.caches = previous })
  globalThis.caches = { default: {
    async match(req) { return edge.get(req.url)?.clone() },
    async put(req, res) { edge.set(req.url, res) },
  } }
  let published = true, revision = 'initial'
  const env = {
    CACHE: {
      async get(k) { return kv.get(k) },
      async put(k, v) { kv.set(k, JSON.parse(v)) },
      async list() { throw new Error('blog invalidation must not list KV keys') },
      async delete(k) { kv.delete(k) },
    },
    DB: {
      prepare: (sql) => ({
        first: async () => ({ value: revision }),
        bind: (slug) => ({
          first: async () => published ? { id: 1, slug, title: slug, content: 'test' } : null,
          run: async () => { if (sql.includes('_blog_revision')) revision = slug; return {} },
        }),
      }),
    },
  }
  const read = slug => blog.request('/posts/' + slug, {}, env, { waitUntil() {} })
  for (const slug of ['test-a', 'test-b', 'test-c']) assert.equal((await read(slug)).status, 200)
  assert.deepEqual([...kv.keys()], [])
  assert.equal(edge.size, 3)
  const rev = revision
  published = false
  await invalidatePrefix(env, 'blog-posts:v1:')
  assert.equal((await read('test-a')).status, 404)
  assert.notEqual(revision, rev)
  assert.equal(edge.size, 3)
})
