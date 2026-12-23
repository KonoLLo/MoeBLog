const assert=require('node:assert/strict')
const {test,after,beforeEach}=require('node:test')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')

// No real browser audio or network is used. This exercises the actual
// player state machine with a deterministic, local audio fixture.
class FixtureAudio {
  duration=NaN;currentTime=0;paused=true;error=null;volume=.7;muted=false;src=''
  load(){this.currentTime=0;this.error=null}
  play(){this.paused=false;this.onplaying?.();return Promise.resolve()}
  pause(){this.paused=true;this.onpause?.()}
  removeAttribute(key){if(key==='src')this.src=''}
  getAttribute(key){return key==='src'?this.src:null}
}
globalThis.Audio=FixtureAudio
globalThis.window={clearTimeout,setTimeout}
if (typeof globalThis.navigator === 'undefined') globalThis.navigator={}
const originalFetch=globalThis.fetch
let blocked=0
function blockNetwork(){globalThis.fetch=async()=>{blocked++;throw Error('network disabled in player fixture')}}
blockNetwork()
const dir=mkdtempSync(join(tmpdir(),'moeblog-player-fixture-'))
after(()=>{globalThis.fetch=originalFetch;rmSync(dir,{recursive:true,force:true});assert.equal(blocked,0)})
const bundle=join(dir,'player.cjs')
require('esbuild').buildSync({entryPoints:[join(__dirname,'../web/src/music/player.ts')],bundle:true,platform:'node',format:'cjs',outfile:bundle,alias:{'@':join(__dirname,'../web/src')},logLevel:'silent'})
const player=require(bundle)
const song=(name,lrc='')=>({name,artist:'Offline fixture',url:'https://example.com/'+name+'.mp3',pic:'',lrc,duration:120})
beforeEach(()=>{player.stop();blockNetwork();player.audio.value.duration=120;player.audio.value.currentTime=0})

test('player play, pause, next and previous update selected song and state',()=>{
  player.list.value=[song('one'),song('two')]
  player.play(0)
  assert.equal(player.cur.value,0);assert.equal(player.playing.value,true)
  player.toggle();assert.equal(player.playing.value,false)
  player.next(false);assert.equal(player.cur.value,1);assert.equal(player.playing.value,true)
  player.prev();assert.equal(player.cur.value,0)
})
test('actual seek and volume controls reject non-finite values',()=>{
  player.setProgress(.5);assert.equal(player.audio.value.currentTime,60)
  player.audio.value.duration=Infinity
  player.setProgress(.5);assert.equal(player.audio.value.currentTime,60)
  player.setVol(.4);assert.equal(player.audio.value.volume,.4)
  player.setVol(NaN);assert.equal(player.audio.value.volume,.4)
})
test('stale cancelled lyric request cannot erase the replacement result',async()=>{
  player.list.value=[song('one','/fixture.lrc')]
  const current=player.current.value
  let rejectOld,resolveNew,calls=0
  globalThis.fetch=async()=>{calls++;return new Promise((resolve,reject)=>{if(calls===1)rejectOld=reject;else resolveNew=resolve})}
  const old=player.loadLrc(current,0)
  const recent=player.loadLrc(current,0)
  resolveNew(new Response('[00:02] 新歌词'))
  await recent
  rejectOld(Error('old request was cancelled'))
  await old
  assert.deepEqual(player.lrc.value,[{time:2,text:'新歌词'}])
})
