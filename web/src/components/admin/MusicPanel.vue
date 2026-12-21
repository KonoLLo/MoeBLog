<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Loader2, Save } from 'lucide-vue-next'
import { api, put, post, del } from '@/lib/api'
import { musicCatalog, type Plugin } from '../../../../src/modules/musicCatalog'
import { refreshSiteConfig } from '@/lib/siteConfig'
import { toast } from '@/lib/toast'
import SelectMenu from '@/components/SelectMenu.vue'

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

const SERVER_OPTIONS = SERVERS.map((s) => ({ value: s.v, label: s.n }))
const TYPE_OPTIONS = TYPES.map((t) => ({ value: t.v, label: t.n }))
const MODE_OPTIONS = MODES.map((m) => ({ value: m.v, label: m.n }))

const server = ref('netease')
const type = ref('playlist')
const musicId = ref('')
const fixed = ref(true)
const autoplay = ref(false)
const playMode = ref('list')
const volume = ref('0.7')
const musicApi = ref('')
const tracks = ref('')
const catalog=ref(musicCatalog())
const sources=ref(catalog.value.map(p=>p.id))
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
function closeLogin(){login.value=undefined;host.value=cookie.value=token.value=''}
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
  sources.value=catalog.value.filter(p=>existing.has(p.id)?sources.value.includes(p.id):true).map(p=>p.id)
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
  if(action==='remove'&&!window.confirm('移除 '+p.name+' 的导入版本？同名内置源将恢复。'))return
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
    preferred.value=cfg.music_default||''
    if (cfg.music_sources !== undefined) sources.value = catalog.value.filter(p=>cfg.music_sources.split(',').includes(p.id)).map(p=>p.id)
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

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>音乐</h2>
        <p>设置侧栏歌单与音乐页音源</p>
      </div>
      <div class="adm-tools">
        <button class="btn btn-sm" :disabled="saving||busy" @click="save">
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

    <div v-else class="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <section class="card p-5 xl:col-span-2">
        <h3 class="h-sec mb-3">音乐页音源</h3>
        <div class="grid gap-3 text-sm">
          <label>默认音源
            <select v-model="preferred" class="inp">
              <option value="">首个已启用的音乐源</option>
              <option v-for="p in catalog.filter(x=>x.id!=='kwting'&&sources.includes(x.id))" :key="p.id" :value="p.id">{{p.name}}</option>
            </select>
          </label>
          <div v-for="(p,i) in catalog" :key="p.id" class="flex items-center gap-2 flex-wrap">
            <label class="flex gap-2 items-center flex-1"><input type="checkbox" v-model="sources" :value="p.id"/> {{p.name}}</label>
            <small class="text-dim">{{p.custom?'导入':'内置'}} · {{p.id}}</small>
            <button class="btn btn-ghost btn-sm" :disabled="!i||busy" :aria-label="'上移'+p.name" @click="move(i,-1)">↑</button>
            <button class="btn btn-ghost btn-sm" :disabled="i===catalog.length-1||busy" :aria-label="'下移'+p.name" @click="move(i,1)">↓</button>
            <button class="btn btn-ghost btn-sm" @click="closeLogin();login=p;host=p.authHost||''">{{p.authHost?'已配登录':'登录配置'}}</button>
            <button v-if="p.custom" :disabled="busy" class="btn btn-ghost btn-sm text-err" @click="manage(p,'remove')">移除</button>
          </div>
          <section v-if="login" class="grid gap-2">
            <b>{{login.name}} · 登录配置</b>
            <p class="text-dim">仅向已支持的 HTTPS 接口发送。留空的字段不会发送，保存将替换原凭据。</p>
            <input class="inp" v-model="host" placeholder="接口域名，如 interface3.music.163.com"/>
            <input type="password" autocomplete="new-password" class="inp" v-model="cookie" placeholder="Cookie"/>
            <input type="password" autocomplete="new-password" class="inp" v-model="token" placeholder="Bearer 令牌"/>
            <div class="flex flex-wrap gap-2"><button :disabled="busy" class="btn btn-sm" @click="manage(login,'save')">保存登录</button>
              <button v-if="login.authHost" :disabled="busy" class="btn btn-ghost btn-sm" @click="manage(login,'clear')">清除登录</button>
              <button class="btn btn-ghost btn-sm" @click="closeLogin">取消</button></div>
          </section>
          <p class="text-dim">勾选启用后点顶部保存。听书使用酷我听书。导入仅支持可信的公开 MusicFree 插件，勿上传含密钥的脚本。</p>
          <div class="flex gap-2 flex-wrap">
            <label class="btn btn-soft btn-sm">导入 JS<input type="file" accept=".js" multiple class="hidden" :disabled="busy" @change="readFiles"/></label>
            <input class="inp min-w-0 flex-1" v-model="feed" placeholder="HTTPS 订阅地址"/>
            <button class="btn btn-soft btn-sm" :disabled="busy||!feed.trim()" @click="subscription">读取订阅</button>
          </div>
          <template v-if="entries.length">
            <p>确认名称和标识。相同标识会更新插件并清除旧登录配置。</p>
            <label v-for="(x,i) in entries" :key="i" class="flex gap-2 items-center">
              <input type="checkbox" v-model="x.selected"/><input class="inp min-w-0" v-model="x.name" aria-label="名称"/>
              <input class="inp min-w-0" v-model="x.id" aria-label="标识" maxlength="48"/>
              <small v-if="catalog.some(p=>p.id===x.id)" class="shrink-0">更新</small>
            </label>
            <button class="btn btn-sm" :disabled="busy" @click="importSelected">导入选中项</button>
          </template>
          <p role="status" v-if="report">{{report}}</p>
        </div>
      </section>
      <section class="card p-5">
        <h3 class="h-sec mb-4">歌单配置</h3>

        <div class="field">
          <label>音乐平台</label>
          <SelectMenu v-model="server" block :options="SERVER_OPTIONS" />
        </div>

        <div class="field">
          <label>类型</label>
          <SelectMenu v-model="type" block :options="TYPE_OPTIONS" />
        </div>

        <div class="field">
          <label>歌单 ID</label>
          <input v-model="musicId" class="inp" placeholder="填你的歌单 ID" />
        </div>

        <div class="kv"><span>自动播放</span><button class="sw" :class="{ on: autoplay }" @click="autoplay = !autoplay"><i></i></button></div>
        <div class="kv"><span>固定在底部</span><button class="sw" :class="{ on: fixed }" @click="fixed = !fixed"><i></i></button></div>
        <p class="mt-2 text-[12px] leading-relaxed text-faint">
          「固定在底部」是旧 APlayer 形态的开关，现在的侧栏播放器不读它，留着只为兼容你之前的配置。
        </p>

        <div class="field mt-4">
          <label>播放模式</label>
          <SelectMenu v-model="playMode" block :options="MODE_OPTIONS" />
        </div>

        <div class="field">
          <label>默认音量（0–1）</label>
          <input v-model="volume" class="inp" type="number" min="0" max="1" step="0.1" placeholder="0.7" />
        </div>

        <div class="field">
          <label>自定义 Meting 接口</label>
          <input v-model="musicApi" class="inp" placeholder="留空用内置接口，可含 :server :type :id :r 占位符" />
        </div>

        <div class="field">
          <label>固定音源列表（优先于歌单）</label>
          <textarea
            v-model="tracks"
            class="inp min-h-32 py-2 leading-relaxed"
            placeholder="每行一首：歌名|歌手|音频地址|封面地址|歌词地址&#10;例：Example|Someone|https://cdn.example.com/a.mp3|https://cdn.example.com/a.jpg"
          ></textarea>
          <p class="mt-2 text-[12px] leading-relaxed text-faint">
            填了这里就不请求第三方歌单接口，适合放自己的 MP3 / R2 地址。音频需要 HTTPS，封面和歌词可留空。
          </p>
        </div>
      </section>

      <section class="card p-5">
        <h3 class="h-sec mb-3">数据来源</h3>
        <p class="mb-3 text-[12.5px] leading-relaxed text-faint">
          侧栏播放器是站内自己实现的，不用第三方皮肤。它按下面的方式取歌单：
        </p>
        <div class="codebox">{{ snippet }}</div>
        <p class="mt-3 border-t border-line pt-3 text-[12px] leading-relaxed text-faint">
          请求由访客浏览器直接发出，音频从音乐平台直连，不消耗本站请求额度，本站也不存任何音频文件。
          内置接口不可用时，在上方「自定义 Meting 接口」换成自己的 Meting 服务地址，或直接在「固定音源列表」里填直链。
        </p>
      </section>
    </div>
  </div>
</template>
