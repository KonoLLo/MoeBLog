import { shallowRef } from 'vue'
import { api } from '@/lib/api'
import { feedUrl, type ListenService } from '@shared/media/listen'

export const service = shallowRef<ListenService>({origin:'',items:[]})

export async function loadService(signal:AbortSignal) {
  const data = await api<ListenService>('/api/listen/sources',{signal})
  if (data.items.length) feedUrl(data.origin+'/listen/index.json')
  if (!signal.aborted) service.value = data
  return data.items
}

export async function listenApi<T>(id:string, path:string, signal?:AbortSignal) {
  const {origin,items} = service.value
  if (!items.some(row=>row.id===id)) throw Error('该听书源已停用或移除')
  const timeout = AbortSignal.timeout(20000)
  const res = await fetch(origin+'/api/listen/'+id+'/'+path, {
    signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
    credentials:'omit', referrerPolicy:'no-referrer', redirect:'error',
  })
  if (!res.ok) throw Error('听书源暂时不可用，请稍后重试或切换来源')
  return res.json() as Promise<T>
}
