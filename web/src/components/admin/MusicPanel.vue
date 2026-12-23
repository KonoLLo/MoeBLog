<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ChevronDown, ChevronUp, Download, Loader2, Music, Save, Upload } from 'lucide-vue-next'
import { api, put, post, del } from '@/lib/api'
import { sourceKinds } from '@/music/sources'
import { musicCatalog, type Plugin } from '../../../../src/modules/musicCatalog'
import { refreshSiteConfig } from '@/lib/siteConfig'
import { toast } from '@/lib/toast'
import { clearLxBundle, loadLxBundle, loadLxSources, lxListPath, resolveLxBundleTrack, type LxBundle, type LxSummary } from '@/music/lx/client'
import { enqueue } from '@/music/player'
import { lxCatalogRouteUrl } from '../../../../src/modules/lxCatalog'
import SourceModal from './SourceModal.vue'

const emit = defineEmits<{ unauthorized: [] }>()

const SERVERS = [
  { v: 'netease', n: '网易云音乐' },
  { v: 'tencent', n: 'QQ 音乐' },
  { v: 'kugou', n: '酷狗音乐' },
  { v: 'xiami', n: '虾米音乐' },
]
const TYPES = [
  { v: 'playlist', n: '歌单' },
  { v: 'song', n: '单曲' },
  { v: 'album', n: '专辑' },
  { v: 'artist', n: '歌手' },
]

const MODES = [
  { v: 'list', n: '列表循环' },
  { v: 'one', n: '单曲循环' },
  { v: 'random', n: '随机播放' },
]

const server = ref('netease')
const type = ref('playlist')
const musicId = ref('')
const fixed = ref(true)
const autoplay = ref(false)
const playMode = ref('list')
const volume = ref('0.7')
const musicApi = ref('')
const tracks = ref('')
const kinds = ref(sourceKinds([]))
const catalog=ref<Plugin[]>([])
const sources=ref<string[]>([])
const preferred=ref('')
function move(index:number,step:number){
  const rows=catalog.value
  if(index+step<0||index+step>=rows.length)return
  rows.splice(index+step,0,...rows.splice(index,1))
}
const feed=ref('')
const busy=ref(false)
const report=ref('')
const login=ref<Plugin>()
const host=ref(''),cookie=ref(''),token=ref('')
type Entry={name:string;id:string;url?:string;script?:string;selected:boolean}
const entries=ref<Entry[]>([])
const base='/api/music/admin/sources/'
const modalOpen=ref(false)
const modalTab=ref<'js'|'feed'>('js')
const fileInput=ref<HTMLInputElement|null>(null)
function closeLogin(){login.value=undefined;host.value=cookie.value=token.value=''}
function cancelLogin(){if(!busy.value)closeLogin()}
function openLogin(p:Plugin){closeLogin();login.value=p;host.value=p.authHost||''}
function openImport(){modalTab.value='js';modalOpen.value=true}
function closeImportModal(){if(busy.value)return;modalOpen.value=false;report.value=''}
function pickFiles(){if(!busy.value)fileInput.value?.click()}
function submitImport(){
  if(busy.value)return
  if(entries.value.length){void importSelected();return}
  if(modalTab.value==='feed'){void subscription();return}
  pickFiles()
}
function toggleSource(id:string){
  if(sources.value.includes(id))sources.value=sources.value.filter(x=>x!==id)
  else sources.value=[...sources.value,id]
}
async function readFiles(e:Event){
  const input=e.target as HTMLInputElement
  const files=Array.from(input.files||[])
  input.value=''
  entries.value=[]
  for(const f of files){
    if(f.size>350000){toast(f.name+' 超过 350 KB','err');continue}
    const name=f.name.replace(/\.js$/i,'')
    entries.value.push({id:name.toLowerCase().replace(/[^a-z0-9_-]/g,'').slice(0,48)||'source_'+Date.now()+'_'+entries.value.length,
      name,script:await f.text(),selected:true})
  }
}
async function subscription(){
  busy.value=true
  entries.value=[]
  try{
    const res=await post<{items:Entry[]}>('/api/music/admin/subscription',{url:feed.value.trim()})
    entries.value=res.items.map(x=>({...x,selected:true}))
    if(!entries.value.length)toast('订阅没有返回 JS 插件','err')
  }catch(e){toast(e instanceof Error?e.message:'订阅加载失败','err')}
  finally{busy.value=false}
}
async function sync(){
  const cfg=await refreshSiteConfig()
  const existing=new Set(catalog.value.map(p=>p.id))
  catalog.value=musicCatalog(cfg.music_plugins,catalog.value.map(p=>p.id).join(','))
  kinds.value=sourceKinds(catalog.value,JSON.stringify(kinds.value))
  sources.value=catalog.value.filter(p=>existing.has(p.id)?sources.value.includes(p.id):true).map(p=>p.id)
  if (!sources.value.includes(preferred.value)) preferred.value=''
}
async function importSelected(){
  const list=entries.value.filter(x=>x.selected)
  if(!list.length||busy.value)return
  if(new Set(list.map(x=>x.id)).size!==list.length)return toast('请为重复的源标识改名','err')
  busy.value=true
  const errors:string[]=[]
  let done=0
  try{
    for(const item of list){
      report.value='正在导入 '+item.name
      try{
        if(!/^[a-z0-9_-]{1,48}$/.test(item.id))throw Error('标识须为英文小写、数字、短横线或下划线')
        await put(base+item.id,item)
        item.selected=false
        done++
      }catch(e){errors.push(item.name+' '+(e instanceof Error?e.message:'导入失败'))}
    }
    await sync()
    report.value='处理成功 '+done+' 个。'+errors.join('，')
    if(!errors.length)entries.value=[]
  }finally{busy.value=false}
}
async function manage(p:Plugin,action:'remove'|'save'|'clear'){
  if(action==='remove'&&!window.confirm('移除 '+p.name+' 的导入音源？'))return
  busy.value=true
  try{
    if(action==='remove')await del(base+p.id)
    else await put(base+p.id,{login:action==='clear'?null:{host:host.value.trim().toLowerCase(),cookie:cookie.value.trim(),token:token.value.trim()}})
    closeLogin()
    await sync()
    toast('音源已更新','ok')
  }catch(e){toast(e instanceof Error?e.message:'更新失败','err')}
  finally{busy.value=false}
}

const loading = ref(true)
const err = ref('')
const saving = ref(false)

const enabledCount = computed(() => catalog.value.filter((p) => sources.value.includes(p.id)).length)
const customCount = computed(() => catalog.value.filter((p) => p.custom).length)

const snippet = computed(
  () => `GET https://api.i-meto.com/meting/api
    ?server=${server.value}
    &type=${type.value}
    &id=${musicId.value || '你的歌单 ID'}
    &r=<随机数>

返回 [{ title, author, url, pic, lrc }]，侧栏播放器直接吃这个结构。`,
)

async function load() {
  loading.value = true
  err.value = ''
  try {
    const cfg = await api<Record<string, string>>('/api/site-config')
    server.value = cfg.music_server || 'netease'
    type.value = cfg.music_type || 'playlist'
    musicId.value = cfg.music_id || ''
    fixed.value = cfg.music_fixed !== 'false'
    autoplay.value = cfg.music_autoplay === 'true'
    playMode.value = MODES.some((m) => m.v === cfg.music_play_mode) ? cfg.music_play_mode : 'list'
    volume.value = cfg.music_volume || '0.7'
    musicApi.value = cfg.music_api || ''
    tracks.value = cfg.music_tracks || ''
    catalog.value=musicCatalog(cfg.music_plugins,cfg.music_order)
    kinds.value=sourceKinds(catalog.value,cfg.music_kinds)
    preferred.value=cfg.music_default||''
    sources.value = catalog.value
      .filter(p => cfg.music_sources === undefined || (cfg.music_sources || '').split(',').map(x=>x.trim()).includes(p.id))
      .map(p => p.id)
    if (!sources.value.includes(preferred.value)) preferred.value = ''
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function save() {
  saving.value = true
  const vol = Math.max(0, Math.min(1, Number.parseFloat(volume.value) || 0.7))
  const values: Record<string, string> = {
    music_server: server.value,
    music_type: type.value,
    music_id: musicId.value.trim(),
    music_fixed: String(fixed.value),
    music_autoplay: String(autoplay.value),
    music_play_mode: playMode.value,
    music_volume: String(vol),
    music_api: musicApi.value.trim(),
    music_tracks: tracks.value.trim(),
    music_sources: sources.value.join(','),
    music_kinds: JSON.stringify(kinds.value),
    music_order: catalog.value.map(p=>p.id).join(','),
    music_default:sources.value.includes(preferred.value)?preferred.value:'',
  }
  try {
    await put('/api/blog/admin/config', { values })
    await refreshSiteConfig()
    toast('已保存，刷新页面生效', 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    saving.value = false
  }
}

// LX paired import is separate from the legacy MusicFree management.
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
  try{lxSources.value=await loadLxSources(true,signal)}catch(e){if(!signal?.aborted)lxMessage.value=e instanceof Error?e.message:'LX 清单加载失败'}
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

onMounted(() => {
  load();void lxLoad()
})
onBeforeUnmount(()=>lxRequest?.abort())
</script>

<template>
  <div class="adm-src">
    <div class="src-head">
      <div class="src-head-copy">
        <p class="src-eyebrow">Content Sources · 内容源</p>
        <h1 class="src-title">音乐源</h1>
        <p class="src-lead">管理 LX 授权音乐清单、现有 MusicFree 音乐源与侧栏歌单。</p>
        <div class="src-stats" aria-label="音乐源统计">
          <span class="src-stat"><b>{{ catalog.length }}</b> 个音源</span>
          <span class="src-stat"><i class="src-dot ok"></i><b>{{ enabledCount }}</b> 个已启用</span>
          <span class="src-stat"><i class="src-dot muted"></i><b>{{ catalog.length - enabledCount }}</b> 个已停用</span>
          <span class="src-stat"><b>{{ customCount }}</b> 个导入插件</span>
        </div>
      </div>
      <div class="src-head-actions">
        <button type="button" class="btn" @click="openImport"><Upload class="size-4" />导入音源</button>
        <button type="button" class="btn src-primary" :disabled="saving || busy" @click="save">
          <Loader2 v-if="saving" class="size-4 animate-spin" />
          <Save v-else class="size-4" />
          保存
        </button>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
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
      <section class="card src-card" aria-labelledby="music-sources-title">
        <div class="src-card-head">
          <div class="src-card-title">
            <h2 id="music-sources-title">音乐源列表</h2>
            <span class="src-card-meta">勾选启用后点顶部「保存」</span>
          </div>
          <label class="src-inline-pick">默认音源
            <select v-model="preferred" class="inp" aria-label="默认音源">
              <option value="">首个已启用的音乐源</option>
              <option v-for="p in catalog.filter(x=>sources.includes(x.id))" :key="p.id" :value="p.id">{{p.name}}</option>
            </select>
          </label>
        </div>
        <div class="src-scroll" tabindex="0" role="region" aria-label="音乐源列表">
          <table class="tbl src-tbl-music">
            <thead>
              <tr>
                <th>启用</th>
                <th>音源</th>
                <th>用途</th>
                <th>登录</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(p, i) in catalog" :key="p.id">
                <td>
                  <button
                    type="button"
                    class="sw"
                    :class="{ on: sources.includes(p.id) }"
                    role="switch"
                    :aria-checked="sources.includes(p.id)"
                    :aria-label="'启用 ' + p.name"
                    @click="toggleSource(p.id)"
                  ><i></i></button>
                </td>
                <td>
                  <span class="src-name">
                    <strong>{{ p.name }}</strong>
                    <span class="src-sub src-mono">{{ p.id }}</span>
                  </span>
                </td>
                <td>
                  <select class="inp" style="width:6.5rem;min-height:36px;padding:0 10px" v-model="kinds[p.id]" :aria-label="p.name+'用途'" :disabled="busy || saving">
                    <option value="song">歌曲源</option>
                    <option value="book">听书源</option>
                  </select>
                </td>
                <td>
                  <span v-if="p.authHost" class="src-pill ok dot">已配登录</span>
                  <span v-else class="src-muted">未配置</span>
                </td>
                <td>
                  <div class="src-row-actions">
                    <button
                      type="button"
                      class="src-btn icon-only"
                      :disabled="!i || busy"
                      :aria-label="'上移' + p.name"
                      title="上移"
                      @click="move(i, -1)"
                    >
                      <ChevronUp class="size-3.5" />
                    </button>
                    <button
                      type="button"
                      class="src-btn icon-only"
                      :disabled="i === catalog.length - 1 || busy"
                      :aria-label="'下移' + p.name"
                      title="下移"
                      @click="move(i, 1)"
                    >
                      <ChevronDown class="size-3.5" />
                    </button>
                    <button type="button" class="src-btn accent" @click="openLogin(p)">登录配置</button>
                    <button type="button" class="src-btn danger" :disabled="busy" @click="manage(p, 'remove')">
                      移除
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="!catalog.length">
                <td colspan="5" class="src-empty-cell">
                  <div class="src-empty">还没有音源，点击右上角「导入音源」添加 MusicFree 插件</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="src-note">
          导入仅支持可信的公开 MusicFree 插件，勿上传含密钥的脚本。相同标识会更新插件并清除旧登录配置。
        </p>
      </section>

      <details class="card src-card src-fold">
        <summary>
          <span class="src-fold-title">
            <Music class="size-4" aria-hidden="true" />歌单配置
            <span class="src-pill">旧版兼容</span>
          </span>
          <span class="src-fold-right">
            <span class="src-card-meta">平台、歌单 ID 与固定音源</span>
            <ChevronDown class="size-4 src-fold-chev" aria-hidden="true" />
          </span>
        </summary>
        <div class="src-fold-body">
          <div class="src-music-grid">
            <label class="field">音乐平台
              <select v-model="server" class="inp">
                <option v-for="s in SERVERS" :key="s.v" :value="s.v">{{ s.n }}</option>
              </select>
            </label>
            <label class="field">类型
              <select v-model="type" class="inp">
                <option v-for="t in TYPES" :key="t.v" :value="t.v">{{ t.n }}</option>
              </select>
            </label>
            <label class="field">歌单 ID
              <input v-model="musicId" class="inp" placeholder="填你的歌单 ID" />
            </label>
            <label class="field">播放模式
              <select v-model="playMode" class="inp">
                <option v-for="m in MODES" :key="m.v" :value="m.v">{{ m.n }}</option>
              </select>
            </label>
            <label class="field">默认音量（0–1）
              <input v-model="volume" class="inp" type="number" min="0" max="1" step="0.1" placeholder="0.7" />
            </label>
            <label class="field">自定义 Meting 接口
              <input v-model="musicApi" class="inp" placeholder="留空用默认公共接口，可含 :server :type :id :r 占位符" />
            </label>
            <div class="src-toggle-row">
              <span>自动播放</span>
              <button
                type="button"
                class="sw"
                :class="{ on: autoplay }"
                role="switch"
                :aria-checked="autoplay"
                aria-label="自动播放"
                @click="autoplay = !autoplay"
              ><i></i></button>
            </div>
            <div class="src-toggle-row">
              <span>固定在底部</span>
              <button
                type="button"
                class="sw"
                :class="{ on: fixed }"
                role="switch"
                :aria-checked="fixed"
                aria-label="固定在底部"
                @click="fixed = !fixed"
              ><i></i></button>
            </div>
          </div>
          <p class="src-hint src-mt">
            「固定在底部」是旧 APlayer 形态的开关，现在的侧栏播放器不读它，留着只为兼容你之前的配置。
          </p>
          <label class="field src-mt">固定音源列表（优先于歌单）
            <textarea
              v-model="tracks"
              class="ta src-tracks"
              placeholder="每行一首：歌名|歌手|音频地址|封面地址|歌词地址&#10;例：Example|Someone|https://cdn.example.com/a.mp3|https://cdn.example.com/a.jpg"
            ></textarea>
          </label>
          <p class="src-hint src-mt-8">
            填了这里就不请求第三方歌单接口，适合放自己的 MP3 / R2 地址。音频需要 HTTPS，封面和歌词可留空。
          </p>
        </div>
      </details>

      <details class="card src-card src-fold">
        <summary>
          <span class="src-fold-title">
            <Download class="size-4" aria-hidden="true" />数据来源
          </span>
          <span class="src-fold-right">
            <span class="src-card-meta">侧栏播放器的取歌单方式</span>
            <ChevronDown class="size-4 src-fold-chev" aria-hidden="true" />
          </span>
        </summary>
        <div class="src-fold-body">
          <p class="src-hint">侧栏播放器是站内自己实现的，不用第三方皮肤。它按下面的方式取歌单：</p>
          <pre class="codebox">{{ snippet }}</pre>
          <p class="src-hint src-mt-8">
            请求由访客浏览器直接发出，音频从音乐平台直连，不消耗本站请求额度，本站也不存任何音频文件。
            默认歌单接口不可用时，在上方「自定义 Meting 接口」换成自己的 Meting 服务地址，或直接在「固定音源列表」里填直链。
          </p>
        </div>
      </details>
    </template>

    <SourceModal
      v-if="login"
      size="sm"
      :title="login.name + ' · 登录配置'"
      description="仅向该音源登录域名发送。留空的字段不会发送，保存将替换原凭据。"
      :busy="busy"
      @close="cancelLogin"
      @submit="manage(login, 'save')"
    >
      <label class="field">接口域名
        <input v-model="host" class="inp" placeholder="接口域名，如 api.example.com" />
      </label>
      <label class="field">Cookie
        <input type="password" autocomplete="new-password" class="inp" v-model="cookie" placeholder="Cookie" />
      </label>
      <label class="field">Bearer 令牌
        <input type="password" autocomplete="new-password" class="inp" v-model="token" placeholder="Bearer 令牌" />
      </label>
      <template #footer>
        <button type="button" class="btn" :disabled="busy" @click="cancelLogin">取消</button>
        <span class="src-spacer"></span>
        <button v-if="login.authHost" type="button" :disabled="busy" class="btn" @click="manage(login, 'clear')">清除登录</button>
        <button type="submit" class="btn src-primary" :disabled="busy">
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          保存登录
        </button>
      </template>
    </SourceModal>

    <SourceModal
      v-if="modalOpen"
      title="导入音乐源"
      description="导入 MusicFree 插件脚本，或读取订阅后确认名称和标识。"
      :busy="busy"
      @close="closeImportModal"
      @submit="submitImport"
    >
      <template #tabs>
        <div class="src-tabs" role="tablist" aria-label="导入方式">
          <button type="button" role="tab" :aria-selected="modalTab === 'js'" @click="modalTab = 'js'">
            JS 插件
          </button>
          <button type="button" role="tab" :aria-selected="modalTab === 'feed'" @click="modalTab = 'feed'">
            订阅地址
          </button>
        </div>
      </template>
      <div v-show="modalTab === 'js'" class="src-tab-panel" role="tabpanel">
        <div class="src-dropzone">
          <button type="button" class="btn btn-soft" :disabled="busy" @click="pickFiles">选择 .js 插件</button>
          <span>支持同时选择多个脚本，单个不超过 350 KB</span>
        </div>
        <input ref="fileInput" type="file" accept=".js" multiple class="hidden" :disabled="busy" @change="readFiles" />
        <p class="src-modal-note">
          仅支持可信的公开 MusicFree 插件，勿上传含密钥的脚本。导入后可在列表里确认名称、标识、顺序与登录配置；相同标识会更新插件并清除旧登录配置。
        </p>
      </div>
      <div v-show="modalTab === 'feed'" class="src-tab-panel" role="tabpanel">
        <label class="field">HTTPS 订阅地址
          <input v-model="feed" class="inp" inputmode="url" placeholder="HTTPS 订阅地址" spellcheck="false" />
        </label>
        <p class="src-modal-note">
          读取订阅后确认名称和标识，再导入选中项。相同标识会更新插件并清除旧登录配置。
        </p>
      </div>
      <div v-if="entries.length" class="src-entry-list">
        <p class="src-modal-note">确认名称和标识。相同标识会更新插件并清除旧登录配置。</p>
        <label v-for="(x, i) in entries" :key="i" class="src-entry-row">
          <input type="checkbox" v-model="x.selected" :aria-label="'选择 ' + x.name" />
          <input v-model="x.name" class="inp" aria-label="名称" />
          <input v-model="x.id" class="inp" aria-label="标识" maxlength="48" />
          <span v-if="catalog.some(p=>p.id===x.id)" class="src-pill warn">更新</span>
        </label>
      </div>
      <p v-if="report" role="status" class="src-import-report">{{ report }}</p>
      <template #footer>
        <button type="button" class="btn" :disabled="busy" @click="closeImportModal">取消</button>
        <span class="src-spacer"></span>
        <button v-if="entries.length" type="submit" class="btn src-primary" :disabled="busy">
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          <Upload v-else class="size-4" />
          导入选中项
        </button>
        <button v-else-if="modalTab === 'feed'" type="submit" class="btn src-primary" :disabled="busy || !feed.trim()">
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          <Download v-else class="size-4" />
          读取订阅
        </button>
        <button v-else type="submit" class="btn src-primary" :disabled="busy">
          <Upload class="size-4" />导入 JS 插件
        </button>
      </template>
    </SourceModal>
  </div>
</template>
