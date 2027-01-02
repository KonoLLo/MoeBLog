<script setup lang="ts">
import '@/styles/source-admin.css'
import { onMounted, ref, watch } from 'vue'
import { ChevronDown, Download, Loader2, Settings2, Upload } from 'lucide-vue-next'
import { ApiError } from '@/lib/api'
import { confirmDialog } from '@/lib/confirm'
import { toast } from '@/lib/toast'
import { feedUrl, type ListenEntry } from '@shared/media/listen'
import DefaultSource from './DefaultSource.vue'
import SourceSubscriptions from './SourceSubscriptions.vue'
import SourceLevelControl from './SourceLevelControl.vue'
import SourceModal from './SourceModal.vue'
import ReaderSourceList from './ReaderSourceList.vue'
import { useSourceOrder } from './sourceOrder'
import { readFeed, useListenSources } from './listenSources'

interface ListenSourceRow {
  id: number
  name: string
  enabled: number
  is_special: number
  origin: string
  source_key: string
  version: string
  line: string
}

const emit=defineEmits<{unauthorized:[]}>()
const {state,client,save,change,load:read,rowId,importUrl}=useListenSources()
const sources=ref<ListenSourceRow[]>([])
const loading=ref(true)
const err=ref('')
const address=ref('')
const modal=ref<'import'|ListenSourceRow>()
const busy=ref(false)
const name=ref('')

watch(state,config=>{
  sources.value=config.items.map(s=>({
    id:rowId(s.id),name:s.name,source_key:s.id,enabled:Number(s.enabled),
    is_special:Number(!!s.special),origin:s.origin!,version:s.version,
    line:s.id==='yueting'?'固定转发':s.route==='smart'?'智能分流':s.route==='proxy'?'代理':'直连',
  }))
},{flush:'sync'})
async function load() {
  loading.value=true
  err.value=''
  try { await read() }
  catch(e) {
    if (e instanceof ApiError && e.status===401) emit('unauthorized')
    else err.value=e instanceof Error?e.message:'加载失败'
  } finally {loading.value=false}
}
onMounted(load)

const order=useSourceOrder(sources,{
  order:rows=>save({items:rows.map(row=>state.value.items.find(s=>s.id===row.source_key)!)}),
  batch:(ids,action)=>save({items:state.value.items.flatMap(s=>{
    if (!ids.includes(rowId(s.id))) return [s]
    return action==='delete'?[]:[{...s,enabled:action==='enable'}]
  })}),
},'听书源',load,s=>[s.source_key,s.version])

async function run(task:()=>Promise<void>) {
  if (busy.value) return
  busy.value=true
  try { await task() }
  catch(e) {
    if (e instanceof ApiError && e.status===401) emit('unauthorized')
    else toast(e instanceof TypeError?'无法读取订阅，请检查地址和网络':e instanceof Error?e.message:'操作失败','err')
  } finally { busy.value=false }
}
function toggle(s:ListenSourceRow) {
  return run(async()=>{
    await change(s.source_key,{enabled:!s.enabled})
    toast(s.enabled?'已停用':'已启用','ok')
  })
}
async function remove(id:number) {
  if (!await confirmDialog({title:'删除听书源',text:'确定删除这个听书源？',okText:'删除',danger:true})) return
  await run(async()=>{
    await save({items:state.value.items.filter(s=>rowId(s.id)!==id)})
    toast('已删除','ok')
  })
}
function open(target:'import'|ListenSourceRow) {
  modal.value=target
  address.value=target==='import'?'':target.origin+'/listen/index.json'
  name.value=target==='import'?'':target.name
}
function submit() {
  return run(async()=>{
    const target=modal.value
    if (!target) return
    if (target==='import') {
      const {added,skipped}=await importUrl(address.value)
      toast('导入 '+added+' 个，跳过 '+skipped+' 个','ok')
    } else {
      const url=new URL(feedUrl(address.value.trim()))
      const fields:Partial<ListenEntry>={name:name.value.trim(),origin:url.origin}
      if (url.search || target.origin!==url.origin) {
        const source=(await readFeed(url.href)).find(item=>item.id===target.source_key)
        if (!source) throw Error('该订阅不包含当前听书源')
        fields.route=source.route
        fields.preferProxy=source.preferProxy
        fields.grant=source.grant
      }
      await change(target.source_key,fields)
      toast('已保存','ok')
    }
    modal.value=undefined
  })
}
</script>

<template>
  <div class="adm-src">
    <ReaderSourceList kind="listen" label="听书源" :sources="sources" :loading="loading" :err="err" :order="order"
      @toggle="toggle" @remove="remove">
      <template #lead>支持 MoeSource 听书订阅。特殊源不参与前台搜索。</template>
      <template #actions>
        <DefaultSource kind="listen" :items="sources" :default-id="state.defaultId" :save-default="defaultId=>save({defaultId})" />
        <SourceSubscriptions kind="listen" :client="client" @unauthorized="emit('unauthorized')" />
        <button type="button" class="btn src-primary" @click="open('import')"><Upload class="size-4" />导入源</button>
      </template>
      <template #head><th>标识</th><th>版本与线路</th></template>
      <template #level="{row:s}">
        <SourceLevelControl :endpoint="special=>change(s.source_key,{special})" :name="s.name" :special="!!s.is_special" />
      </template>
      <template #info="{row:s}">
        <td class="src-secondary"><span class="src-muted src-num">{{s.source_key}}</span></td>
        <td class="src-status"><span class="src-pill">{{s.version}}</span> {{s.line}}</td>
      </template>
      <template #config="{row:s}">
        <button type="button" class="src-btn accent" title="修改名称和订阅地址" :aria-label="'编辑来源 '+s.name" @click="open(s)">
          <Settings2 class="size-3.5" />编辑来源
        </button>
      </template>
      <template #note>听书源文件在 MoeSource 管理，修改或删除本页配置会保留书架和收听进度。</template>
    </ReaderSourceList>
    <details v-if="!loading && !err" class="card src-card src-fold">
      <summary>
        <span class="src-fold-title"><Upload class="size-4" />导入说明</span>
        <span class="src-fold-right"><span class="src-card-meta">MoeSource 听书订阅</span><ChevronDown class="size-4 src-fold-chev" /></span>
      </summary>
      <div class="src-fold-body">
        <p class="src-hint">从 MoeSource 的听书页面复制订阅地址。「导入源」跳过已有的源。要选择或更新部分源，请在「订阅管理」里添加订阅并检查更新。</p>
      </div>
    </details>
    <SourceModal v-if="modal" :title="modal==='import'?'导入听书源':'编辑来源 · '+modal.name" :busy="busy"
      @close="modal=undefined" @submit="submit">
      <label v-if="modal!=='import'" class="field">名称<input v-model="name" class="inp" required maxlength="40" /></label>
      <label class="field">MoeSource 听书订阅地址
        <input v-model="address" type="url" required class="inp" placeholder="https://example.com/listen/index.json" autocomplete="off" />
      </label>
      <template #footer>
        <button type="button" class="btn" :disabled="busy" @click="modal=undefined">取消</button>
        <button type="submit" class="btn src-primary" :disabled="busy || !address.trim()">
          <Loader2 v-if="busy" class="size-4 animate-spin" /><Download v-else-if="modal==='import'" class="size-4" />
          {{modal==='import'?'导入订阅':'保存'}}
        </button>
      </template>
    </SourceModal>

  </div>
</template>
