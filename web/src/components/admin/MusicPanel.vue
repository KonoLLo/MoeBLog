<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Upload, Trash2, Play, Music2, Save } from 'lucide-vue-next'
import SourceModal from './SourceModal.vue'
import { api, put, post, del } from '@/lib/api'
import { refreshSiteConfig } from '@/lib/siteConfig'
import { toast } from '@/lib/toast'
import { clearLxBundle, loadLxBundle, loadLxSources, lxListPath, resolveLxBundleTrack, type LxBundle, type LxSummary } from '@/music/lx/client'
import { enqueue } from '@/music/player'
import { lxCatalogRouteUrl } from '../../../../src/modules/lxCatalog'
const emit=defineEmits<{unauthorized:[]}>()
const autoplay=ref(false),playMode=ref('list'),volume=ref('0.7'),tracks=ref(''),saving=ref(false),settingsLoaded=ref(false)
const metingApi=ref(''),metingServer=ref('netease'),metingType=ref('playlist'),metingId=ref('')
const importOpen=ref(false)
const modes=[{v:'list',n:'列表循环'},{v:'one',n:'单曲循环'},{v:'random',n:'随机播放'}]
async function loadSettings(){try{const cfg=await api<Record<string,string>>('/api/site-config');autoplay.value=cfg.music_autoplay==='true';playMode.value=modes.some(m=>m.v===cfg.music_play_mode)?cfg.music_play_mode:'list';volume.value=cfg.music_volume||'0.7';tracks.value=cfg.music_tracks||'';metingApi.value=cfg.music_api||'';metingServer.value=cfg.music_server||'netease';metingType.value=cfg.music_type||'playlist';metingId.value=cfg.music_id||'';settingsLoaded.value=true}catch(e){toast(e instanceof Error?e.message:'播放器设置加载失败','err')}}
async function saveSettings(){if(saving.value||!settingsLoaded.value)return;saving.value=true;try{const n=Number(volume.value);await put('/api/blog/admin/config',{values:{music_autoplay:String(autoplay.value),music_play_mode:playMode.value,music_volume:String(Number.isFinite(n)?Math.max(0,Math.min(1,n)):0.7),music_tracks:tracks.value,music_api:metingApi.value.trim(),music_server:metingServer.value,music_type:metingType.value,music_id:metingId.value.trim()}});await refreshSiteConfig();toast('已保存，刷新页面生效','ok')}catch(e){if((e as {status?:number})?.status===401)emit('unauthorized');else toast(e instanceof Error?e.message:'保存失败','err')}finally{saving.value=false}}

// Authorized LX import and explicit test/approval.
const lxSources=ref<LxSummary[]>([])
const lxId=ref(''),lxName=ref(''),lxRoutes=ref(''),lxConsent=ref(false)
const lxScript=ref<File>(),lxCatalogFile=ref<File>()
const lxBusy=ref(false),lxMessage=ref(''),lxSelected=ref<LxBundle>(),lxTestTrack=ref(''),lxQuality=ref('standard')
const lxTested=ref(''),lxHeard=ref(false)
let lxRequest:AbortController|undefined
const lxKey=(row:LxSummary)=>`${row.id}:${row.scriptHash}:${row.catalogHash}`
const enabledCount=computed(()=>lxSources.value.filter(s=>s.enabled).length)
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
  lxMessage.value='已导入并保持停用，请选择曲目进行显式测试';lxConsent.value=false;lxScript.value=lxCatalogFile.value=undefined;importOpen.value=false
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
  <div class="adm-src">
    <div class="src-head">
      <div class="src-head-copy">
        <p class="src-eyebrow">Content Sources · 内容源</p>
        <h1 class="src-title">音乐源</h1>
        <p class="src-lead">管理 LX Music 音源与首页播放器。仅导入有公开播放授权的音频。</p>
        <div class="src-stats">
          <span class="src-stat"><b>{{ lxSources.length }}</b> 个音源</span>
          <span class="src-stat"><i class="src-dot ok"></i><b>{{ enabledCount }}</b> 个已启用</span>
        </div>
      </div>
      <div class="src-head-actions"><button type="button" class="btn src-primary" @click="importOpen=true"><Upload class="size-4" />导入源</button></div>
    </div>
    <section class="card src-card" aria-labelledby="lx-sources-title">
      <div class="src-card-head">
        <div class="src-card-title"><h2 id="lx-sources-title">LX Music 音源列表</h2><span class="src-card-meta">{{lxSources.length}} 个音源</span></div>
      </div>
      <div v-if="lxSources.length" class="src-scroll" role="region" aria-label="LX 音源列表" tabindex="0">
        <table class="tbl">
          <thead><tr><th>名称</th><th>状态</th><th>操作</th></tr></thead>
          <tbody><tr v-for="row in lxSources" :key="row.id">
            <td><span class="src-name"><strong>{{row.name}}</strong><span class="src-sub src-mono">{{row.id}}</span></span></td>
            <td><span class="src-pill" :class="row.enabled?'ok':'warn'">{{row.enabled?'已启用':'停用'}}</span></td>
            <td><div class="src-row-actions">
              <button type="button" class="src-btn accent" :disabled="lxBusy" @click="lxChoose(row)"><Play class="size-3.5"/>试听</button>
              <button type="button" class="src-btn" :disabled="lxBusy||(!row.enabled&&(lxTested!==lxKey(row)||!lxHeard))" @click="lxToggle(row)">{{row.enabled?'停用':'启用'}}</button>
              <button type="button" class="src-btn danger" :disabled="lxBusy" @click="lxRemove(row)"><Trash2 class="size-3.5"/>移除</button>
            </div></td>
          </tr></tbody>
        </table>
      </div>
      <div v-else class="p-8 text-center text-sm text-dim"><Music2 class="mx-auto mb-2 size-6 text-faint"/>暂无音源，点击上方导入源。</div>
      <div v-if="lxSelected" class="space-y-3 border-t border-line p-4 sm:p-5">
        <h3 class="font-semibold">试听 · {{lxSelected.source.name}}</h3>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="field">曲目<select v-model="lxTestTrack" class="inp" @change="lxTested='';lxHeard=false"><option v-for="track in lxDynamic" :key="track.id" :value="track.id">{{track.name}} · {{track.singer}}</option></select></label>
          <label class="field">音质<select v-model="lxQuality" class="inp" @change="lxTested='';lxHeard=false"><option value="standard">128k</option><option value="high">320k</option><option value="super">flac</option></select></label>
        </div>
        <button type="button" class="btn src-primary" :disabled="lxBusy||!lxTestTrack" @click="lxTest"><Play class="size-4"/>测试并试听</button>
        <label v-if="lxTested===lxKey(lxSelected.source)" class="flex min-h-11 items-center gap-2 text-sm"><input v-model="lxHeard" class="src-check" type="checkbox" />我已实际试听，此版本可启用</label>
      </div>
      <p v-if="lxMessage||lxBusy" class="border-t border-line px-5 py-3 text-sm text-dim" role="status">{{lxBusy?'处理中…':lxMessage}}</p>
    </section>
    <section class="card src-card">
      <div class="src-card-head"><div class="src-card-title"><h2>首页播放器</h2><span class="src-card-meta">直连 · Meting · LX</span></div><button type="button" class="btn src-primary" :disabled="saving||!settingsLoaded" @click="saveSettings"><Save class="size-4"/>保存设置</button></div>
      <div class="space-y-5 px-4 pb-5 sm:px-5">
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="field">播放模式<select v-model="playMode" class="inp"><option v-for="m in modes" :key="m.v" :value="m.v">{{m.n}}</option></select></label>
          <label class="field">默认音量<input v-model="volume" class="inp" type="number" min="0" max="1" step="0.05" /></label>
        </div>
        <label class="flex min-h-11 items-center gap-2 text-sm"><input v-model="autoplay" class="src-check" type="checkbox" />自动播放</label>
        <div class="space-y-3 border-t border-line pt-4">
          <div><h3 class="font-semibold">Meting 歌单</h3><p class="mt-1 text-sm text-dim">仅使用您配置的、允许公开使用并支持浏览器跨域访问的 HTTPS 接口，留空即关闭。</p></div>
          <label class="field">Meting API<input v-model="metingApi" class="inp" maxlength="1024" placeholder="https://example.com/api?server=:server&amp;type=:type&amp;id=:id" /></label>
          <div class="grid gap-3 sm:grid-cols-3">
            <label class="field">平台<select v-model="metingServer" class="inp"><option value="netease">网易云</option><option value="tencent">QQ 音乐</option><option value="kugou">酷狗</option><option value="xiami">虾米</option></select></label>
            <label class="field">类型<select v-model="metingType" class="inp"><option value="playlist">歌单</option><option value="song">单曲</option><option value="album">专辑</option><option value="artist">歌手</option></select></label>
            <label class="field">ID<input v-model="metingId" class="inp" maxlength="96" placeholder="歌单或曲目 ID"/></label>
          </div>
        </div>
        <div class="space-y-2 border-t border-line pt-4">
          <label class="field">公开直连歌单（可选）<textarea v-model="tracks" class="ta" rows="4" placeholder="歌名|歌手|音频地址|封面|歌词" /></label>
          <p class="text-xs text-faint">支持 JSON 列表或每行一首；首页优先直连歌单，其次 Meting，最后已启用 LX 音源。</p>
        </div>
      </div>
    </section>
    <SourceModal v-if="importOpen" title="导入音乐源" description="导入 LX JS 与配套 JSON 清单，默认停用。" :busy="lxBusy" @close="importOpen=false" @submit="lxImport">
      <div class="src-form-row">
        <label class="field">音源标识<input v-model="lxId" class="inp" maxlength="48" placeholder="英文小写、数字、短横线" required /></label>
        <label class="field">显示名称<input v-model="lxName" class="inp" maxlength="64" required /></label>
      </div>
      <label class="field">LX JS（≤192 KiB）<input class="inp file:mr-3 file:rounded-md file:border-0 file:bg-transparent file:font-semibold" type="file" accept=".js,text/javascript" @change="lxPick($event,true)" /><small v-if="lxScript">{{lxScript.name}}</small></label>
      <label class="field">配套 JSON（≤256 KiB）<input class="inp file:mr-3 file:rounded-md file:border-0 file:bg-transparent file:font-semibold" type="file" accept=".json,application/json" @change="lxPick($event,false)" /><small v-if="lxCatalogFile">{{lxCatalogFile.name}}</small></label>
      <label class="field">审核过的公开 HTTPS GET 地址（可选）<textarea v-model="lxRoutes" class="ta" rows="3" placeholder="每行一个，最多 4 个" /></label>
      <p class="src-modal-note">仅执行经审核的 musicUrl。脚本和清单须有授权，不支持账户、令牌、设备签名或服务端代理。</p>
      <label class="flex min-h-11 items-center gap-2 text-sm"><input v-model="lxConsent" class="src-check" type="checkbox" />我已确认脚本和音频授权及请求地址。</label>
      <p v-if="lxMessage" role="status" class="text-sm text-dim">{{lxMessage}}</p>
      <template #footer><button type="button" class="btn btn-ghost" :disabled="lxBusy" @click="importOpen=false">取消</button><span class="src-spacer"></span><button type="submit" class="btn src-primary" :disabled="lxBusy||!lxConsent||!lxScript||!lxCatalogFile"><Upload class="size-4"/>导入（默认停用）</button></template>
    </SourceModal>
  </div>
</template>
