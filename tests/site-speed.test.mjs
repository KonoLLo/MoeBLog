import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {parseImageVariants, compactImageVariants, publicImageUrl} from '../src/lib/imageVariants.ts'
const file = name => readFileSync(new URL('../'+name, import.meta.url),'utf8')

test('explicit responsive variant mapping is bounded, sanitized, and retains valid original URLs', () => {
  const original = 'https://example.org/original.webp'
  const rows = { [original]: [
    {url:'/thumb-640.webp',width:640}, {url:'/thumb-320.webp',width:320},
    {url:'https://user:password@example.org/secret.webp',width:1200},
    {url:'/thumb-duplicate.webp',width:320},
  ] }
  assert.deepEqual(parseImageVariants(JSON.stringify(rows))[original], [
    {url:'/thumb-320.webp',width:320}, {url:'/thumb-640.webp',width:640},
  ])
  assert.equal(compactImageVariants('not JSON'),'')
  for(const invalid of ['//example.org/a','javascript:alert(1)','/a?token=secret','/a,evil','/a#secret','/a b','https://user:pass@example.org/a'])
    assert.equal(publicImageUrl(invalid),'')
  const many = Object.fromEntries(Array.from({length:30},(_,i)=>['/a'+i,[{url:'/b'+i,width:320}]]))
  assert.equal(Object.keys(parseImageVariants(JSON.stringify(many))).length,24)
  assert.equal(compactImageVariants(' '.repeat(8001)),'')
})

test('Venera Worker makes first initialized source usable before the next slow source finishes', async () => {
  const worker = file('public/workers/venera-worker.js').replace(/^import .*$/gm,'')
  const gate = Promise.withResolvers()
  const messages = []
  const scope = { TextDecoder, TextEncoder, URL, AbortController, setTimeout, clearTimeout,
    navigator:{language:'zh-CN'}, location:new URL('https://example.org/workers/venera-worker.js'),
    fetch:assert.fail, waitForSlow:()=>gate.promise, postMessage:value=>messages.push(structuredClone(value)) }
  scope.self = scope
  vm.runInNewContext(worker,scope)
  const sources = [
    {key:'broken',script:'invalid'},
    {key:'first',script:'class Good extends ComicSource {key="first"; name="First"; comic={loadInfo:id=>({title:id})}}'},
    {key:'slow',script:'class Slow extends ComicSource {key="slow"; name="Slow"; async init(){await waitForSlow()}}'},
  ]
  const all = scope.onmessage({data:{id:1,cmd:'load',progress:true,sources}})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(messages.length,1)
  assert.equal(messages[0].progress.key,'first')
  await scope.onmessage({data:{id:2,cmd:'call',sourceKey:'first',method:'loadComicDetails',args:['ready']}})
  assert.equal(messages.at(-1).result.title,'ready')
  gate.resolve()
  await all
  assert.deepEqual(messages.at(-1).loaded.map(s=>s.key),['first','slow'])
  assert.equal(messages.at(-1).failed[0].key,'broken')
})

test('tavern assets only prefetch on navigation intent, not on unrelated page mount', () => {
  const nav=file('web/src/components/NavBar.vue')
  assert.doesNotMatch(nav,/watch\(\[showTavern/)
  assert.match(nav,/if \(to === '\/tavern\/'\)/)
  assert.match(nav,/saveData/)
  assert.match(nav,/@pointerdown="preload\('\/tavern\/'\)"/)
  const transition=file('web/src/components/tavern/TavernPortalTransition.vue')
  assert.match(transition,/preloadAstralAssets\(true\)/)
  assert.match(transition,/800/)
})

test('source administration CSS is owned by the lazy admin route only', () => {
  assert.doesNotMatch(file('web/src/styles/main.css'), /@import\s+["']\.\/source-admin\.css["']/)
  assert.match(file('web/src/views/AdminView.vue'), /import\s+["']@\/styles\/source-admin\.css["']/)
  assert.match(file('web/src/router/index.ts'), /component:\s*\(\)\s*=>\s*import\(["']@\/views\/AdminView\.vue["']\)/)
  // Shared controls such as the public preference toggle must remain global.
  assert.match(file('web/src/styles/main.css'), /@import\s+["']\.\/admin\.css["']/)
})
