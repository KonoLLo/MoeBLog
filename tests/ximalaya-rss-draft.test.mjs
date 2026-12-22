import assert from 'node:assert/strict'
import test from 'node:test'
import {registerHooks} from 'node:module'
const h=registerHooks({resolve(s,c,n){return c.parentURL?.endsWith('.ts')&&s.startsWith('.')&&!s.endsWith('.ts')?n(s+'.ts',c):n(s,c)}})
const {default:router,parseAppleCatalog,parseXimalayaRss,publicEnclosure}=await import('../src/modules/ximalayaRss.ts')
h.deregister()
const albumId='234567', appleId='765432'
const catalog=(overrides={})=>({kind:'podcast',wrapperType:'track',collectionId:Number(appleId),collectionName:'公开有声书',artistName:'创作者',collectionPrice:0,trackPrice:0,feedUrl:'https://www.ximalaya.com/album/'+albumId+'.xml',artworkUrl100:'https://apple.example.org/private.png',previewUrl:'https://apple.example.org/preview.mp3',...overrides})
const entry=parseAppleCatalog({results:[catalog()]})[0]
const mkEnclosure=(id,host='https://podcast.xmcdn.com')=>'https://jt.ximalaya.com//fixture_audio_abc.mp3.m4a?'+new URLSearchParams({channel:'rss',album_id:albumId,track_id:id,uid:'0',jt:host+'/storages/abcd/EF/00/file.mp3'})
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;')
const item=(id,extra={})=>`<item><title>${extra.title??'第'+id+'集'}</title><description><![CDATA[${extra.description??'公开章节'}]]></description><link>https://www.ximalaya.com/sound/${id}</link><guid>xmly_track_${id}</guid><itunes:block>${extra.block??'No'}</itunes:block><itunes:duration>12:33</itunes:duration><itunes:episodeType>${extra.type??'full'}</itunes:episodeType><enclosure url="${esc(extra.url??mkEnclosure(id))}" length="100000" type="audio/x-m4a"/></item>`
const feed=(items,block='No')=>`<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>公开有声书</title><link>https://www.ximalaya.com/album/${albumId}</link><itunes:author>创作者</itunes:author><itunes:block>${block}</itunes:block><itunes:image href="https://fdfs.xmcdn.com/cover.png"/>${items.join('')}</channel></rss>`
test('Apple 仅发现公开官方 RSS，拒绝付费/未知价格/任意 URL，不使用 Apple 试听或宣传图片',()=>{
 const rows=parseAppleCatalog({results:[catalog(),catalog({collectionId:123,collectionPrice:1}),catalog({collectionId:124,trackPrice:undefined}),catalog({collectionId:125,feedUrl:'https://evil.example.org/album/123.xml'}),catalog({collectionId:126,feedUrl:'https://www.ximalaya.com/album/123.xml?token=private'}),catalog({collectionId:127,collectionName:'VIP有声书'}),catalog({collectionId:128,feedUrl:'https://www.ximalaya.com.example.org/album/123.xml'})]})
 assert.equal(rows.length,1);assert.equal(rows[0].artwork,'')
 assert.equal(rows[0].appleUrl,'https://podcasts.apple.com/cn/podcast/id'+appleId)
 assert.equal(rows[0].providerUrl,'https://www.ximalaya.com/album/'+albumId)
 assert.doesNotMatch(JSON.stringify(rows),/preview|private.png/)
})
test('公开 RSS 仅允许完整非付费节目，音频严格原样保留但不解包官方跳转，拒绝 DTD / 封闭 / 任意跳转 / 超限',()=>{
 const f=feed([item('103'),item('102',{title:'VIP会员付费章节'}),item('101'),item('104',{block:'Yes'}),item('105',{type:'trailer'}),item('106',{description:'仅供试听'}),item('107',{url:mkEnclosure('107','https://evil.example.org')})])
 const r=parseXimalayaRss(f,entry)
 assert.deepEqual(r.musicList.map(x=>x.trackId),['101','103'])
 assert.equal(r.musicList[0].enclosure,mkEnclosure('101'))
 assert.equal(r.musicList[0].duration,753)
 assert.equal(r.musicList[0].providerUrl,'https://www.ximalaya.com/sound/101')
 assert.equal(publicEnclosure(mkEnclosure('101')+'&token=secret','audio/x-m4a','100',albumId,'101'),'')
 assert.equal(publicEnclosure(mkEnclosure('101'),'text/html','100',albumId,'101'),'')
 assert.equal(publicEnclosure(mkEnclosure('101'),'audio/x-m4a','100','000','101'),'')
 assert.throws(()=>parseXimalayaRss('<!DOCTYPE rss SYSTEM "https://evil.example.org">'+f,entry),/格式无效/)
 assert.throws(()=>parseXimalayaRss(feed([item('101')],'Yes'),entry),/未确认公开/)
 assert.throws(()=>parseXimalayaRss(feed([item('101')]).replace('</channel>','x'.repeat(130*1024)+'</channel>'),entry),/目录上限/)
 assert.throws(()=>parseXimalayaRss(feed(Array.from({length:81},(_,i)=>item(String(1000+i)))),entry),/数量超限/)
})
test('独立未挂载路由：官方搜索/目录与原 URL 直连交付，禁止任意请求，不读取任何音频，拒绝上游错误且不重试',async t=>{
 let calls=[]
 t.mock.method(globalThis,'fetch',async input=>{
  const u=new URL(input);calls.push(u.origin+u.pathname)
  if(u.origin==='https://itunes.apple.com'&&u.pathname==='/search')return Response.json({results:[catalog()]})
  if(u.origin==='https://www.ximalaya.com'&&u.pathname==='/album/'+albumId+'.xml')return new Response(feed([item('101')]),{headers:{'Content-Type':'application/xml'}})
  if(u.origin==='https://itunes.apple.com'&&u.pathname==='/lookup')return new Response('limited',{status:429})
  throw Error('Unexpected outbound')
 })
 const result=await router.request('/search?q=汉字')
 assert.equal(result.status,200)
 const rows=(await result.json()).data;assert.equal(rows.length,1);assert.equal(rows[0].feedUrl,undefined)
 const details=await router.request('/album/'+appleId);assert.equal(details.status,200,await details.clone().text())
 const data=await details.json()
 assert.equal(data.musicList[0].trackId,'101')
 assert.equal(data.musicList[0].enclosure,undefined)
 const media=await router.request('/media/'+appleId+'/101')
 assert.equal(media.status,200);assert.equal((await media.json()).url,mkEnclosure('101'))
 assert.equal(media.headers.get('Cache-Control'),'no-store')
 assert.equal((await router.request('/media/'+appleId+'/102')).status,404)
 assert.equal((await router.request('/album/invalid')).status,400)
 assert.equal((await router.request('/album/999')).status,429)
 assert.deepEqual(calls,['https://itunes.apple.com/search','https://www.ximalaya.com/album/'+albumId+'.xml','https://itunes.apple.com/lookup'])
})
