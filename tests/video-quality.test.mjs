import test from 'node:test'
import assert from 'node:assert/strict'
import { matchEpisode, targetBuffer, probeStream } from '../web/src/lib/videoQuality.ts'
test('换源按集标识匹配，避免预告、特别篇和重复集误播',()=>{
 const list=['预告','EP003','第1集','特别篇'].map(name=>({name}))
 assert.equal(matchEpisode(list,'第 03 集'),1)
 assert.equal(matchEpisode(list,'第2集'),-1)
 assert.equal(matchEpisode(list,'特别篇'),3)
 assert.equal(matchEpisode([...list,{name:'1'}],'01'),-1)
 assert.equal(targetBuffer(0,2,0),60)
 assert.equal(targetBuffer(120,0,0),120)
})
test('M3U8 直测只读取一个首段',async t=>{
 const urls=[]
 t.mock.method(globalThis,'fetch',async (url,init)=>{
  urls.push(url)
  const data=url.endsWith('m3u8')?'#EXTM3U\n#EXTINF:1\na.ts\nb.ts':'data'
  if(url.endsWith('ts'))assert.equal(init.headers.Range,'bytes=0-131071')
  const res=new Response(data)
  Object.defineProperty(res,'url',{value:url})
  return res
 })
 await probeStream('https://example.org/a.m3u8',new AbortController().signal)
 assert.deepEqual(urls,['https://example.org/a.m3u8','https://example.org/a.ts'])
})
