<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api, put, post, del } from '@/lib/api'
import { refreshSiteConfig } from '@/lib/siteConfig'
import { toast } from '@/lib/toast'
import { clearLxBundle, loadLxBundle, loadLxSources, lxListPath, resolveLxBundleTrack, type LxBundle, type LxSummary } from '@/music/lx/client'
import { enqueue } from '@/music/player'
import { lxCatalogRouteUrl } from '../../../../src/modules/lxCatalog'
const emit=defineEmits<{unauthorized:[]}>()
const autoplay=ref(false),playMode=ref('list'),volume=ref('0.7'),tracks=ref(''),saving=ref(false),settingsLoaded=ref(false)
const modes=[{v:'list',n:'列表循环'},{v:'one',n:'单曲循环'},{v:'random',n:'随机播放'}]
async function loadSettings(){try{const cfg=await api<Record<string,string>>('/api/site-config');autoplay.value=cfg.music_autoplay==='true';playMode.value=modes.some(m=>m.v===cfg.music_play_mode)?cfg.music_play_mode:'list';volume.value=cfg.music_volume||'0.7';tracks.value=cfg.music_tracks||'';settingsLoaded.value=true}catch(e){toast(e instanceof Error?e.message:'播放器设置加载失败','err')}}
async function saveSettings(){if(saving.value||!settingsLoaded.value)return;saving.value=true;try{const n=Number(volume.value);await put('/api/blog/admin/config',{values:{music_autoplay:String(autoplay.value),music_play_mode:playMode.value,music_volume:String(Number.isFinite(n)?Math.max(0,Math.min(1,n)):0.7),music_tracks:tracks.value}});await refreshSiteConfig();toast('已保存，刷新页面生效','ok')}catch(e){if((e as {status?:number})?.status===401)emit('unauthorized');else toast(e instanceof Error?e.message:'保存失败','err')}finally{saving.value=false}}

// Authorized LX import and explicit test/approval.
const lxSources=ref<LxSummary[]>([])
const lxId=ref(''),lxName=ref(''),lxRoutes=ref(''),lxConsent=ref(false)
const lxScript=ref<File>(),lxCatalogFile=ref<File>()
const lxBusy=ref(false),lxMessage=ref(''),lxSelected=ref<LxBundle>(),lxTestTrack=ref(''),lxQuality=ref('standard')
const lxTested=ref(''),lxHeard=ref(false)
let lxRequest:AbortController|undefined
const lxKey=(row:LxSummary)=>`${row.id}:${row.scriptHash}:${row.catalogHash}`
const lxDynamic=computed(()=>lxSelected.value?.catalog.tracks.filter(t=>t.media.kind==='lx')||[])
function lxPick(event:Event,script:boolean){
  const input=event.target as HTMLInputElement
  const file=input.files?.[0]
  input.value=''
  if(script)lxScript.value=file;else lxCatalogFile.value=file
}
async function lxLoad(signal?:AbortSignal){
  try{lxSources.value=await loadLxSources(true,signal)}catch(e){if(!signal?.aborted){if((e as {status?:number})?.status===401)emit('unauthorized');else lxMessage.value=e instanceof Error?e.message:'LX 清单加载失败'}}
}
async function lxAction(run:(signal:AbortSignal)=>Promise<void>){
  if(lxBusy.value)return
  lxBusy.value=true;lxMessage.value=''
  const controller=new AbortController();lxRequest=controller
  try{await run(controller.signal)}catch(e){if(!controller.signal.aborted)lxMessage.value=e instanceof Error?e.message:'LX 操作失败'}finally{if(lxRequest===controller){lxBusy.value=false;lxRequest=undefined}}
}
function lxImport(){void lxAction(async signal=>{
  const script=lxScript.value,catalog=lxCatalogFile.value
  if(!lxConsent.value||!script||!catalog||script.size>192*1024||catalog.size>256*1024)throw Error('请选择合规的 JS 和 JSON 清单并确认授权')
  const approvedRoutes=lxRoutes.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  if(approvedRoutes.length>4||approvedRoutes.some(u=>lxCatalogRouteUrl(u)!==u||u.length>512))throw Error('仅支持最多4个已审核的完整公开 HTTPS GET 地址')
  await post(lxListPath(true),{id:lxId.value.trim(),name:lxName.value.trim(),script:await script.text(),catalog:await catalog.text(),approvedRoutes,confirm:true},{signal})
  lxMessage.value='已导入并保持停用，请选择曲目进行显式测试';lxConsent.value=false;lxScript.value=lxCatalogFile.value=undefined
  await lxLoad(signal)
})}
function lxChoose(row:LxSummary){void lxAction(async signal=>{
  lxSelected.value=undefined;lxTested.value='';lxHeard.value=false
  const bundle=await loadLxBundle(row,true,signal);lxSelected.value=bundle;lxTestTrack.value=bundle.catalog.tracks.find(t=>t.media.kind==='lx')?.id||''
})}
function lxTest(){void lxAction(async signal=>{
  lxTested.value='';lxHeard.value=false
  const bundle=lxSelected.value,track=lxDynamic.value.find(t=>t.id===lxTestTrack.value)
  if(!bundle||!track)throw Error('请选择一首有授权的 LX 曲目')
  const result=await resolveLxBundleTrack(bundle,track,lxQuality.value,signal)
  signal.throwIfAborted()
  if(new URL(result.url).origin===location.origin)throw Error('LX 音频需使用独立的公开 HTTPS 音频域名')
  // Explicit owner test plays through the ordinary single shared player; no new media element.
  enqueue([{name:track.name,artist:track.singer,url:result.url,pic:track.picUrl||'',lrc:result.rawLrc||'',anonymousMedia:true}],0)
  lxTested.value=lxKey(bundle.source);lxMessage.value='已通过 LX musicUrl 验证播放地址，请在播放器试听（浏览器可能需要再点播放）'
})}
function lxToggle(row:LxSummary){void lxAction(async signal=>{
  if(!row.enabled&&(lxTested.value!==lxKey(row)||!lxHeard.value))throw Error('请先测试该版本并确认实际听到音频')
  await put(`${lxListPath(true)}/${row.id}`,{enabled:!row.enabled,confirm:true,scriptHash:row.scriptHash,catalogHash:row.catalogHash},{signal})
  clearLxBundle();await lxLoad(signal);lxMessage.value=row.enabled?'已停用':'已启用';lxTested.value='';lxHeard.value=false
})}
function lxRemove(row:LxSummary){if(!window.confirm(`移除 LX 清单 ${row.name}？不会删除原音频文件。`))return;void lxAction(async signal=>{
  await del(`${lxListPath(true)}/${row.id}`,{signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({confirm:true,scriptHash:row.scriptHash,catalogHash:row.catalogHash})});clearLxBundle();if(lxSelected.value?.source.id===row.id)lxSelected.value=undefined;await lxLoad(signal)
})}

onMounted(()=>{void loadSettings();void lxLoad()})
onBeforeUnmount(()=>lxRequest?.abort())
</script>
<template>
  <div class="adm-src space-y-4">
    <div class="src-head"><div class="src-head-copy"><h1 class="src-title">LX Music 音乐源</h1><p class="src-lead">导入、试听、启用自己的授权音乐清单。</p></div></div>
      <section class="card src-card space-y-3" aria-labelledby="lx-sources-title">
        <h2 id="lx-sources-title" class="h-sec">LX Music 自定义源</h2>
        <p class="text-sm text-dim">仅支持自行拥有或获授权公开的 HTTPS 音频，需配套 JSON 清单。只执行经审核的 musicUrl；不支持账号、令牌、设备签名、自动更新、HTTP 地址或服务端跨域代理。</p>
        <details class="space-y-3">
          <summary class="cursor-pointer font-semibold">导入 LX 脚本与清单</summary>
          <div class="grid gap-2 sm:grid-cols-2">
            <label>音源标识<input v-model="lxId" class="inp" maxlength="48" placeholder="英文小写、数字、短横线" /></label>
            <label>显示名称<input v-model="lxName" class="inp" maxlength="64" /></label>
            <label>本地 JS（≤192 KiB）<input type="file" accept=".js,text/javascript" @change="lxPick($event,true)" /><small v-if="lxScript">{{lxScript.name}}</small></label>
            <label>配套 JSON（≤256 KiB）<input type="file" accept=".json,application/json" @change="lxPick($event,false)" /><small v-if="lxCatalogFile">{{lxCatalogFile.name}}</small></label>
          </div>
          <label>已审核的完整 HTTPS GET 地址（每行一个，最多4个）<textarea v-model="lxRoutes" class="inp" rows="3" /></label>
          <p class="text-xs text-faint">清单格式：version:1，tracks / playlists；每首包含 id、name、singer、media。LX 曲目 media 为 kind:lx、provider、trackId、audioUrls（已授权的具体音频地址）；直连曲目 kind:direct、url。无需公网请求的脚本可不填写 GET 地址。</p>
          <label class="flex gap-2 text-sm"><input v-model="lxConsent" type="checkbox" />我已确认脚本与音频有公开使用授权、无账号或秘密，并审核请求地址。</label>
          <button class="btn" :disabled="lxBusy||!lxConsent||!lxScript||!lxCatalogFile" @click="lxImport">导入（默认停用）</button>
        </details>
        <div v-for="row in lxSources" :key="row.id" class="flex flex-wrap items-center gap-2 border-t border-line pt-2">
          <span class="min-w-0 flex-1 truncate">{{row.name}} · {{row.enabled?'已启用':'停用'}}</span>
          <button class="btn btn-sm btn-soft" :disabled="lxBusy" @click="lxChoose(row)">选择测试曲目</button>
          <button class="btn btn-sm" :disabled="lxBusy||(!row.enabled&&(lxTested!==lxKey(row)||!lxHeard))" @click="lxToggle(row)">{{row.enabled?'停用':'启用'}}</button>
          <button class="btn btn-sm btn-ghost" :disabled="lxBusy" @click="lxRemove(row)">移除</button>
        </div>
        <div v-if="lxSelected" class="space-y-2 border-t border-line pt-3">
          <p class="font-semibold">测试：{{lxSelected.source.name}}</p>
          <select v-model="lxTestTrack" class="inp" aria-label="LX 测试曲目" @change="lxTested='';lxHeard=false"><option v-for="track in lxDynamic" :key="track.id" :value="track.id">{{track.name}} · {{track.singer}}</option></select>
          <select v-model="lxQuality" class="inp" aria-label="LX 音质" @change="lxTested='';lxHeard=false"><option value="standard">128k</option><option value="high">320k</option><option value="super">flac</option></select>
          <button class="btn" :disabled="lxBusy||!lxTestTrack" @click="lxTest">测试并试听</button>
          <label v-if="lxTested===lxKey(lxSelected.source)" class="flex gap-2 text-sm"><input v-model="lxHeard" type="checkbox" />我已实际试听，此版本可启用</label>
        </div>
        <p v-if="lxMessage||lxBusy" class="text-sm text-dim" role="status">{{lxBusy?'处理中…':lxMessage}}</p>
      </section>
    <section class="card src-card space-y-3">
      <h2 class="h-sec">共享播放器设置</h2>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="field">播放模式<select v-model="playMode" class="inp"><option v-for="m in modes" :key="m.v" :value="m.v">{{m.n}}</option></select></label>
        <label class="field">默认音量<input v-model="volume" class="inp" type="number" min="0" max="1" step="0.05" /></label>
      </div>
      <label class="flex gap-2 text-sm"><input v-model="autoplay" type="checkbox" />自动播放</label>
      <label class="field">已有公开直连歌单（可选）<textarea v-model="tracks" class="inp" rows="5" placeholder="歌名|歌手|音频地址|封面|歌词" /></label>
      <p class="text-xs text-faint">保留已有合法直连音频，支持原 JSON 列表或每行一首；不再调用旧音乐歌单接口。</p>
      <button class="btn" :disabled="saving||!settingsLoaded" @click="saveSettings">保存播放器设置</button>
    </section>
  </div>
</template>
