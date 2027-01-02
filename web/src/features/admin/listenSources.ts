import { shallowRef } from 'vue'
import { api, put } from '@/lib/api'
import { feedUrl, readListenConfig, type ListenConfig, type ListenEntry } from '@shared/media/listen'
import { SUBSCRIPTION_BATCH_SIZE } from '@shared/media/subscriptions'
import { canApply, type subscriptionApi } from './sourceSubscriptions'

const endpoint = '/api/listen/admin/sources'
type State = ListenConfig & { revision?:string }

export async function readFeed(address:string,signal?:AbortSignal) {
  const url=feedUrl(address.trim())
  const timeout=AbortSignal.timeout(15000)
  const res=await fetch(url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
    cache:'no-store',signal:signal ? AbortSignal.any([signal,timeout]) : timeout})
  if (res.status===403) throw Error('线路授权失效，请在 MoeSource 重新生成订阅地址')
  if (!res.ok || !res.body) throw Error('未找到听书订阅，请检查 MoeSource 地址')
  const reader=res.body.getReader()
  let text=''
  const decoder=new TextDecoder()
  while (true) {
    const {done,value}=await reader.read()
    if (done) break
    text+=decoder.decode(value,{stream:true})
    if (text.length>128000) { await reader.cancel(); throw Error('订阅内容过大') }
  }
  let data:unknown
  try { data=JSON.parse(text+decoder.decode()) }
  catch { throw Error('返回的内容不是听书源清单，请检查订阅地址') }
  if (!Array.isArray(data)) throw Error('听书订阅格式无效')
  // 只接受新源的特殊源标记。更新时保留管理员选择的分级和启用状态。
  const items=data.map(s=>({id:s?.id,name:s?.name,hot:s?.hot,version:s?.version,special:s?.special===true,route:s?.route,grant:s?.grant,preferProxy:s?.preferProxy}))
  const params=new URL(url).searchParams
  if (params.has('mode') && !items.some(item=>item.route)) throw Error('未获取到线路配置，请先更新 MoeSource 服务')
  if (params.has('scope') && items.some(item=>item.special!==(params.get('scope')==='special'))) throw Error('订阅范围不符，请先更新 MoeSource 服务')
  return readListenConfig({url,items}).items
}

// 脚本由 MoeSource 运行。这里为共用的订阅和表格组件提供清单读写。
export function useListenSources() {
  const state=shallowRef<State>({url:'',items:[],subscriptions:[]})
  const ids=new Map<string,number>()
  function rowId(key:string) {
    if (!ids.has(key)) ids.set(key,ids.size+1)
    return ids.get(key)!
  }
  async function load(signal?:AbortSignal) {
    const data=await api<State>(endpoint,{signal,cache:'no-store'})
    if (!signal?.aborted) state.value={...readListenConfig(data),revision:data.revision}
  }
  let saving=false
  async function save(next:Partial<ListenConfig>) {
    if (saving) throw Error('正在保存，请稍后重试')
    const {revision}=state.value
    const data=readListenConfig({...state.value,...next})
    saving=true
    try {
      state.value=await put<State>(endpoint,data,revision ? {headers:{'If-Match':revision}} : undefined)
    } finally {saving=false}
  }
  function change(key:string,fields:Partial<ListenEntry>) {
    return save({items:state.value.items.map(s=>s.id===key?{...s,...fields}:s)})
  }
  function subscriptions() { return state.value.subscriptions || [] }
  async function importUrl(address:string) {
    const url=feedUrl(address.trim())
    const imported=await readFeed(url)
    const existing=state.value.items
    const fresh=imported.filter(s=>!existing.some(b=>s.id===b.id))
    if (fresh.length) await save({items:[...existing,...fresh]})
    return {added:fresh.length,skipped:imported.length-fresh.length}
  }
  let checked:{id:number; items:ListenEntry[]; state:State} | undefined
  const client:ReturnType<typeof subscriptionApi>={
    async list(signal){
      await load(signal)
      return {
        subscriptions:subscriptions(),
        backups:state.value.items.flatMap(s=>s.previous?[{sourceId:rowId(s.id),name:s.name,updatedAt:s.previous.updatedAt}]:[]),
      }
    },
    async save(draft){
      const rows=subscriptions()
      const url=feedUrl(draft.url.trim())
      if (rows.some(s=>s.url===url && s.id!==draft.id)) throw Error('该订阅已存在')
      const subscription={id:draft.id ?? Math.max(0,...rows.map(s=>s.id))+1,name:draft.name.trim(),url}
      await save({subscriptions:[subscription,...rows.filter(s=>s.id!==subscription.id)]})
      return {subscription}
    },
    async remove(id){
      await save({subscriptions:subscriptions().filter(s=>s.id!==id)})
    },
    async rollback(id){
      const entry=state.value.items.find(s=>rowId(s.id)===id)
      if (!entry?.previous) throw Error('找不到上次更新的记录')
      await change(entry.id,{...entry.previous.item,previous:undefined})
    },
    async check(id,signal){
      const before=state.value
      const sub=subscriptions().find(s=>s.id===id)
      if (!sub) throw Error('订阅不存在')
      const items=await readFeed(sub.url,signal)
      if (signal.aborted) throw Error('检查已取消')
      checked={id,items,state:before}
      return {items:items.map(remote=>{
        const local=before.items.find(item=>item.id===remote.id)
        const same=local && local.version===remote.version && local.origin===remote.origin &&
          local.route===remote.route && local.grant===remote.grant && local.preferProxy===remote.preferProxy &&
          local.name===remote.name && local.hot===remote.hot
        return {key:remote.id,name:remote.name,token:remote.id,sourceId:local && rowId(local.id),
          status:!local?'new':same?'same':'changed',localVersion:local?.version || '',remoteVersion:remote.version}
      })}
    },
    async apply(id,selected){
      if (checked?.id!==id || checked.state!==state.value || !selected.length ||
          selected.length>SUBSCRIPTION_BATCH_SIZE || !selected.every(canApply)) throw Error('请重新检查订阅')
      const items=[...state.value.items]
      const remote=checked.items
      for (const row of selected) {
        const next=remote.find(s=>s.id===row.key)
        if (!next) throw Error('请重新检查订阅')
        const idx=items.findIndex(item=>item.id===row.key)
        if (idx<0) items.push(next)
        else {
          const {previous,enabled,special,...item}=items[idx]
          items[idx]={...next,enabled,special,previous:{item,updatedAt:Math.floor(Date.now()/1000)}}
        }
      }
      await save({items})
      checked.state=state.value
      for (const row of selected) {
        row.status=row.status==='new'?'added':'updated'
        row.token=''
        row.localVersion=row.remoteVersion
      }
    },
  }
  return {state,client,save,change,load,rowId,importUrl}
}
