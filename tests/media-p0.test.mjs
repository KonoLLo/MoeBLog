import test from 'node:test'
import assert from 'node:assert/strict'
import { pairChapters, findChapter, loadChapter, readable } from '../web/src/lib/chapterChoice.ts'
import { sameEdition, titleKey, editionLabel } from '../web/src/lib/videoEdition.ts'

const chapter = (id, name = '第1章 山边小村') => ({ name, url: 'https://example.org/191/' + id + '.html' })
const [first] = pairChapters([chapter(176597), chapter(176598)])

test('相邻重复章保留备用地址，跨卷、无标题、不同目录均保留', () => {
  const second = '第2章 青牛镇'
  const list = pairChapters([chapter(1), chapter(2), chapter(3, second), chapter(4, second), chapter(5)])
  assert.equal(list.length, 3)
  assert.equal(list[1].alternate, chapter(4).url)
  assert.equal(findChapter(list, first.name), null)
  assert.equal(findChapter(list, first.name, chapter(5).url), list[2])
  assert.equal(findChapter(list, first.name, chapter(2).url), list[0])
  assert.equal(findChapter(list, second), list[1])
  assert.equal(pairChapters([chapter(1,'第1章'), chapter(2,'第1章')]).length, 2)
  assert.equal(pairChapters([chapter(1), { ...chapter(2), url: 'https://example.org/192/2.html' }]).length, 2)
})

test('首个地址无正文时才请求备用章，两个地址都空时不伪造正文', async () => {
  const calls = []
  const data = await loadChapter(first, async url => {
    calls.push(url)
    return url === first.url ? '<p>&nbsp; \u200b<br></p>' : '<p>正文</p>'
  })
  assert.deepEqual(calls, [first.url, first.alternate])
  assert.equal(data, '<p>正文</p>')
  let count = 0
  await loadChapter(first, async () => { count++; return data })
  assert.equal(count, 1)
  assert.equal(await loadChapter(first, async () => '<br/>'), '')
  assert.equal(readable('<img src="https://example.org/a.jpg">'), true)
})

test('读者离开时不再启动备用请求', async () => {
  const ctrl = new AbortController()
  let count = 0
  await assert.rejects(loadChapter(first, async () => {
    count++
    ctrl.abort()
    return ''
  }, ctrl.signal), { name: 'AbortError' })
  assert.equal(count, 1)
})

const show = {
  siteId: 80, vodId: '1', name: '西游记', year: '1986', language: '国语', actors: '六小龄童,马德华',
  episodes: Array.from({length:25}, (_, i) => ({name: String(i + 1)})),
}
test('搜索保留语言和季数，聚合清晰度标签', () => {
  assert.notEqual(titleKey('西游记粤语'), titleKey('西游记'))
  assert.notEqual(titleKey('西游记第一季'), titleKey('西游记第二季'))
  assert.equal(titleKey('西游记 高清版'), titleKey('西游记'))
})
test('演员、语言、年份、集数冲突或缺少年份时不能自动换线', () => {
  const other = { ...show, siteId: 76, actors: '马德华、六小龄童', language: '汉语普通话' }
  assert.equal(sameEdition(show,other), true)
  for (const change of [
    {name:'西游记粤语'}, {name:'西游记第二季'}, {year:'2012'}, {year:'1996–'},
    {actors:'费振翔'}, {actors:null}, {language:'粤语'}, {episodes: show.episodes.slice(1)}, {year:null},
  ]) assert.equal(sameEdition(show,{...other,...change}),false)
  assert.equal(sameEdition({...show,year:null},{...other,year:null}), false)
  assert.equal(sameEdition({...show,year:null},{...show,year:null}),true)
  assert.match(editionLabel(show),/1986.*国语.*六小龄童.*25 集/)
})

test('后台诊断按脚本标识调用漫画接口，同时保留配置编号', async () => {
  const { readFileSync } = await import('node:fs')
  const { runInNewContext } = await import('node:vm')
  const ts = await import('typescript')
  const script = readFileSync(new URL('../web/src/components/admin/SourceHealthPanel.vue', import.meta.url),'utf8')
    .split('<script setup lang="ts">')[1].split('</script>')[0]
  const {outputText} = ts.transpileModule(script + '\nexport { check, keyword, kind, deep, note }', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  const calls = []
  const ids = []
  const modules = {
    vue: { ref: value => ({value}), onBeforeUnmount() {} },
    '@/lib/mediaRuntime': {
      samples: () => [], problem: String, within: (signal,ms,run) => run(signal),
      measure: (kind,id,name,run) => { ids.push(id); return run() },
    },
    '@/lib/comicProbe': {
      probeCatalog: async key => {calls.push([key,'catalog']);return {id:'1',title:'样例'}},
      probeFirstImage: async (key,id,ep,url) => {
        calls.push([key,'decode'])
        assert.deepEqual([id,ep,url],['1','2','page'])
        return '直连'
      },
    },
    '@/lib/comicWorker': {
      loadSources: async ([row]) => ({loaded:[{key: row.key==='hjm'?'jm':'webtoons'}]}),
      callSource: async (key,method) => {
        calls.push([key,method])
        return {comics:[{id:'1'}], title:'样例', episodes:[{id:'2'}], images:['page']}
      },
    },
  }
  runInNewContext(outputText,{ exports, AbortController, require: name => modules[name] || {} })
  exports.keyword.value = '样例'
  exports.deep.value = true
  exports.kind.value = '漫画'
  for (const [id,source_key,key] of [[45,'generated','webtoons'],[44,'hjm','jm']]) {
    await exports.check({id,source_key,script:'fixture'})
    assert.equal(exports.note.value,'首图已解码（直连）')
    assert.deepEqual(calls.splice(0),['catalog','search','loadComicDetails','loadEpisodes','loadImages','decode'].map(m=>[key,m]))
    assert.deepEqual(ids.splice(0),Array(7).fill(id))
  }
})
