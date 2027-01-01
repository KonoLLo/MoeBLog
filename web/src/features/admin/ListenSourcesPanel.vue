<script setup lang="ts">
import '@/styles/source-admin.css'
import { computed, onMounted, ref } from 'vue'
import { ArrowDown, ArrowUp, Headphones, RefreshCw, Trash2 } from 'lucide-vue-next'
import { api, ApiError, put } from '@/lib/api'
import { confirmDialog } from '@/lib/confirm'
import { toast } from '@/lib/toast'
import { feedUrl, readListenConfig, type ListenConfig } from '@shared/media/listen'
import { trackDraft } from './draft'

const emit=defineEmits<{unauthorized:[]}>()
const endpoint='/api/listen/admin/sources'
const config=ref<ListenConfig>({url:'',items:[]})
const address=ref('')
const saved=ref('')
const busy=ref(false)
const error=ref('')
const note=ref('')
const enabled=computed(()=>config.value.items.filter(item=>item.enabled))
const changed=computed(()=>!!saved.value && JSON.stringify(config.value)!==saved.value)
const edited=computed(()=>address.value.trim()!==config.value.url)
trackDraft(()=>changed.value || edited.value)

function reset(next:ListenConfig){
  config.value=next
  saved.value=JSON.stringify(next)
  address.value=next.url
  note.value=''
}
async function run(task:()=>Promise<void>){
  if(busy.value)return
  busy.value=true
  error.value=''
  try{await task()}
  catch(e){
    if(e instanceof ApiError && e.status===401)emit('unauthorized')
    else error.value=e instanceof TypeError?'无法读取订阅，请检查地址和网络':e instanceof Error?e.message:'操作失败'
  }finally{busy.value=false}
}
function load(){return run(async()=>reset(await api<ListenConfig>(endpoint)))}
onMounted(load)

function refresh(){
  return run(async()=>{
    const url=feedUrl(address.value.trim())
    const res=await fetch(url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
      cache:'no-store',signal:AbortSignal.timeout(15000)})
    if(!res.ok || !res.body)throw Error('未找到听书订阅，请检查 MoeSource 地址')
    const reader=res.body.getReader()
    let text=''
    const decoder=new TextDecoder()
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      text+=decoder.decode(value,{stream:true})
      if(text.length>128000){await reader.cancel();throw Error('订阅内容过大')}
    }
    let items:unknown
    try { items=JSON.parse(text+decoder.decode()) }
    catch { throw Error('返回的内容不是听书源清单，请检查订阅地址') }
    const next=readListenConfig({url,items})
    const old=config.value.items
    const order=new Map(old.map((item,index)=>[item.id,index]))
    for(const item of next.items){
      const position=order.get(item.id)
      if(position!==undefined)item.enabled=old[position].enabled
    }
    next.items.sort((a,b)=>(order.get(a.id)??old.length)-(order.get(b.id)??old.length))
    const removed=old.filter(row=>!next.items.some(item=>item.id===row.id))
    config.value=next
    address.value=url
    note.value='已读取 '+next.items.length+' 个源。'+(removed.length?'保存后将移除 '+removed.map(r=>r.name).join('、')+'。':'')+
      (changed.value?'确认清单后点击「保存更改」。':'当前已是最新。')
  })
}
function move(index:number,offset:number){
  const items=config.value.items
  items.splice(index+offset,0,...items.splice(index,1))
}
async function remove(){
  if(!await confirmDialog({title:'移除听书订阅？',text:'保存后前台将不再显示这些源，本机书架与历史保留。',okText:'移除',danger:true}))return
  config.value={url:'',items:[]}
  address.value=''
  note.value='点击「保存更改」后生效。'
}
function save(){
  return run(async()=>{
    if(edited.value)throw Error('请先更新订阅，确认新地址的源清单')
    reset(await put<ListenConfig>(endpoint,config.value))
    toast('听书源已保存')
  })
}
</script>

<template>
  <div class="adm-src space-y-4">
    <div class="src-head">
      <div class="src-head-copy">
        <p class="src-lead">从 MoeSource 的「听书」页面复制订阅地址。排在最前的已启用源会作为默认来源。</p>
        <div class="src-stats"><span class="src-stat"><b>{{ config.items.length }}</b> 个听书源</span>
          <span class="src-stat"><i class="src-dot ok"></i><b>{{ enabled.length }}</b> 个已启用</span></div>
      </div>
      <div class="src-head-actions">
        <a href="/listen/" class="btn btn-ghost" target="_blank" rel="noopener"><Headphones :size="16"/>前台听书</a>
        <button class="btn btn-ghost" :disabled="busy || (!changed && !edited)" @click="load">撤销</button>
        <button class="btn src-primary" :disabled="busy || !changed || edited" @click="save">保存更改</button>
      </div>
    </div>
    <p v-if="error" role="alert" class="text-sm text-err">{{ error }} <button v-if="!saved" class="btn btn-soft btn-sm" @click="load">重试</button></p>
    <fieldset :disabled="busy || !saved" class="space-y-4 min-w-0">
      <form class="card p-4 space-y-3" @submit.prevent="refresh">
        <label for="listen-feed" class="font-bold">听书订阅地址</label>
        <div class="flex gap-2 flex-wrap">
          <input id="listen-feed" v-model="address" required type="url" class="inp min-w-0 flex-1 basis-64" autocomplete="off"
            placeholder="https://example.com/listen/index.json" @input="note=''"/>
          <button class="btn btn-soft" :disabled="!address.trim()"><RefreshCw :size="16"/>更新订阅</button>
          <button v-if="config.url" type="button" class="btn btn-ghost text-err" @click="remove"><Trash2 :size="16"/>移除订阅</button>
        </div>
        <p class="text-sm text-dim" role="status">{{ busy?'正在处理…':note || '支持以 /listen/index.json 结尾的订阅。更新时保留已有源的顺序和启用状态。' }}</p>
      </form>
      <div v-if="config.items.length" class="card px-4">
        <div v-for="(row,i) in config.items" :key="row.id" class="source-row flex flex-wrap items-center gap-2 py-3">
          <div class="flex-1 min-w-0">
            <b class="break-words">{{ row.name }}</b>
            <span v-if="enabled[0]?.id===row.id" class="ml-2 text-xs text-primary">默认</span>
            <p class="text-xs text-faint break-all">{{ row.id }} · {{ row.version }}</p>
          </div>
          <div class="flex items-center">
            <button class="ico" :aria-label="'上移 '+row.name" :disabled="i===0" @click="move(i,-1)"><ArrowUp :size="16"/></button>
            <button class="ico" :aria-label="'下移 '+row.name" :disabled="i===config.items.length-1" @click="move(i,1)"><ArrowDown :size="16"/></button>
          </div>
          <label class="inline-flex gap-2 items-center text-sm cursor-pointer"><input type="checkbox" v-model="row.enabled" :aria-label="'启用 '+row.name"/>{{ row.enabled?'已启用':'已停用' }}</label>
        </div>
      </div>
    </fieldset>
  </div>
</template>

<style scoped>
.source-row + .source-row { border-top:1px solid var(--line) }
button:disabled { opacity:.45 }
</style>
