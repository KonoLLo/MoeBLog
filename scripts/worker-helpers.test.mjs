import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const require=createRequire(import.meta.url)
const root=fileURLToPath(new URL('../',import.meta.url))
const dir=mkdtempSync(join(root,'.worker-test-'))
after(()=>rmSync(dir,{recursive:true,force:true}))
try {
  writeFileSync(join(dir,'package.json'),'{"type":"commonjs"}')
  execFileSync(process.execPath,[
  require.resolve('typescript/bin/tsc'),
  '--target','ES2022','--module','commonjs','--moduleResolution','node',
  '--lib','ES2022','--strict','--skipLibCheck','--esModuleInterop','--types','@cloudflare/workers-types',
  '--outDir',dir,'--rootDir',join(root,'src'),
  join(root,'src/modules/blog/post.ts'),join(root,'src/modules/blog/rss.ts'),
  join(root,'src/lib/cache.ts'),
],{stdio:'inherit',cwd:root})
} catch (error) {
  rmSync(dir,{recursive:true,force:true})
  throw error
}
const {firstImage,makeExcerpt,normalizeTags,segment,toMatchQuery,parseTags,makeSlug}=require(join(dir,'modules/blog/post.js'))
const {buildRssXml}=require(join(dir,'modules/blog/rss.js'))
const {cached,invalidate}=require(join(dir,'lib/cache.js'))

test('blog excerpts discard markup while retaining readable text',()=>{
  assert.equal(firstImage('开始 ![封面](/cover.webp)'),'/cover.webp')
  assert.equal(makeExcerpt('# 标题\n\n这是 **正文**。\n![图](/a.png)'),'标题 这是 正文。')
  assert.equal(makeExcerpt('123456',3),'123…')
})
test('tag lists and dates retain the project’s documented format',()=>{
  assert.deepEqual(normalizeTags(['  Vue  ','CF','Vue','','第三项']),['Vue','CF','第三项'])
  assert.deepEqual(parseTags('["Vue","CF"]'),['Vue','CF'])
  assert.deepEqual(parseTags('invalid'),[])
  assert.equal(makeSlug(new Date('2026-12-24T00:00:00Z'),'abcdef'),'20261224-abcdef')
})
test('Chinese partial search is tokenized consistently with stored content',()=>{
  assert.equal(segment('边缘函数'),'边 缘 函 数 ')
  assert.equal(toMatchQuery('边缘'),'"边" AND "缘"')
  assert.equal(toMatchQuery('Cloudflare Worker'),'"Cloudflare" AND "Worker"')
})
test('RSS contains correctly escaped titles, descriptions and deduplicated categories',()=>{
  const xml=buildRssXml({origin:'https://example.invalid',siteName:'Demo & Blog',siteSlogan:'Example',posts:[
    {slug:'测试',title:'A & B',excerpt:'内容 <示例>',content:'ignored',category:'教程',tags:'["教程","Cloudflare"]',created_at:1,updated_at:2},
  ]})
  assert.match(xml,/<title>Demo &amp; Blog<\/title>/)
  assert.match(xml,/<title>A &amp; B<\/title>/)
  assert.match(xml,/<description>内容 &lt;示例&gt;<\/description>/)
  assert.equal((xml.match(/<category>教程<\/category>/g)||[]).length,1)
  assert.match(xml,/<category>Cloudflare<\/category>/)
  assert.match(xml,/<guid isPermaLink="true">https:\/\/example\.invalid\/blog\/post\?slug=/)
})
test('Worker cache deduplicates reads within a fixture request and reloads after invalidation',async()=>{
  const kv=new Map();let calls=0
  const env={CACHE:{get:async k=>kv.has(k)?JSON.parse(kv.get(k)):null,put:async(k,v)=>{kv.set(k,v)},delete:async k=>{kv.delete(k)}}}
  const loader=async()=>++calls
  const key='test-worker-cache'
  assert.deepEqual(await Promise.all([cached(env,key,60,loader),cached(env,key,60,loader)]),[1,1])
  assert.equal(calls,1)
  await invalidate(env,key)
  assert.equal(await cached(env,key,60,loader),2)
})
test('Worker cache remains usable if optional cache writes fail',async()=>{
  const env={CACHE:{get:async()=>null,put:async()=>{throw Error('fixture write failure')}}}
  assert.equal(await cached(env,'test-cache-write-failure',60,async()=>42),42)
})
