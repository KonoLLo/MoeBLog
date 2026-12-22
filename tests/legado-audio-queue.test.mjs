import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
const hook = registerHooks({ resolve(s,c,n) { return c.parentURL?.endsWith('.ts') && s.startsWith('.') && !/\.(?:ts|js)$/.test(s) ? n(s+'.ts',c) : n(s,c) } })
const { prepareLegadoAudioQueue, resolveLegadoAudioEntry, clearLegadoAudioQueue, isLegadoAudioSong, LEGADO_QUEUE_LIMIT, legadoAlbumIdentity, legadoChapterIdentity } = await import('../web/src/music/legadoAudioQueue.ts')
const { saveAudiobookProgress, readChapterPosition, readAlbumProgress } = await import('../web/src/music/progress.ts')
hook.deregister()

const book = { sourceId: 4, albumUrl: 'data:private-opaque-album', title:'测试公开有声书', sourceName:'合法测试源', artist: '示例', chapters: [
  {name:'第1回',url:'data:opaque-chapter-one'}, {name:'第2回',url:'data:opaque-chapter-two'}
] }

test('Legado 有声书只建队列元数据，点击/切集才解析单个音频；原始地址不写入音乐记录', async () => {
  const calls = []
  const loader = async ch => {calls.push(ch.url); return {kind:'audio',url:'https://audio.example.org/track.mp3',rawLrc:'[00:00.00]原创瞬时歌词'}}
  const q = await prepareLegadoAudioQueue(book,1,loader)
  assert.equal(q.index,1); assert.equal(q.rows.length,2); assert.equal(calls.length,0)
  assert.ok(q.rows.every(isLegadoAudioSong))
  assert.doesNotMatch(JSON.stringify(q.rows),/data:|private-opaque|opaque-chapter|原创瞬时歌词/)
  assert.deepEqual(await resolveLegadoAudioEntry(q.rows[1].entries[0]),{url:'https://audio.example.org/track.mp3',rawLrc:'[00:00.00]原创瞬时歌词'})
  assert.deepEqual(calls,['data:opaque-chapter-two'])
  const again = await prepareLegadoAudioQueue(book,0,loader)
  assert.equal(again.rows[1].entries[0].item.id,q.rows[1].entries[0].item.id)
  const memory=new Map(), storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)}
  assert.equal(saveAudiobookProgress(q.rows[1],42,{storage}),true)
  assert.equal(readChapterPosition(again.rows[1],storage),42)
  const {source,albumId}=await legadoAlbumIdentity(book.sourceId,book.albumUrl)
  const progress=readAlbumProgress(albumId,storage,source)
  assert.equal(progress.index,1)
  assert.equal(progress.chapterId,await legadoChapterIdentity(albumId,book.chapters[1]))
  assert.doesNotMatch(JSON.stringify([...memory]),/opaque-chapter|private-opaque|原创瞬时歌词/)
  clearLegadoAudioQueue()
  await assert.rejects(resolveLegadoAudioEntry(q.rows[0].entries[0]),/重新打开/)
})

test('Legado 播放队列有界并对非法媒体、跨源条目和取消失败关闭', async () => {
  const many={...book,chapters:Array.from({length:LEGADO_QUEUE_LIMIT+2},(_,i)=>({name:'第'+(i+1)+'回',url:'data:fixture-'+i}))}
  let q=await prepareLegadoAudioQueue(many,LEGADO_QUEUE_LIMIT,async()=>({kind:'audio',url:'http://example.org/file.mp3'}))
  assert.equal(q.low,LEGADO_QUEUE_LIMIT); assert.equal(q.rows.length,2); assert.equal(q.index,0)
  await assert.rejects(resolveLegadoAudioEntry(q.rows[0].entries[0]),/不(?:受)?支持/)
  await assert.rejects(resolveLegadoAudioEntry({...q.rows[0].entries[0],source:'legado-book:5'}),/重新打开/)
  for(const url of ['https://127.0.0.1/file.mp3','https://example.org/drm/file.mp3','https://example.org/file.m4s','javascript:alert(1)']) {
    q=await prepareLegadoAudioQueue(book,0,async()=>({kind:'audio',url}))
    await assert.rejects(resolveLegadoAudioEntry(q.rows[0].entries[0]),/不(?:受)?支持/)
  }
  const controller=new AbortController(); controller.abort()
  await assert.rejects(prepareLegadoAudioQueue(book,0,async()=>({kind:'audio',url:'https://example.org/test.mp3'}),controller.signal),{name:'AbortError'})
  await assert.rejects(resolveLegadoAudioEntry(q.rows[0].entries[0],controller.signal),{name:'AbortError'})
  clearLegadoAudioQueue()
})
