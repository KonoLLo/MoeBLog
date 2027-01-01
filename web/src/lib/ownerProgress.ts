import { computed, onScopeDispose, shallowRef, ref } from 'vue'
import { toast } from './toast'
import type { Bookmark } from './shelfTypes'
import type { VideoIdentity } from '../features/video/videoHistory'
import type { VideoShelfItem } from '@shared/media/videoShelf'
import { api, ApiError, post } from './api'
import { AUTH_CHANGED, knownGuest } from './guestHint'
import { clearEmbyShelfCache } from './embyShelfStorage'

async function boundedRequest<T>(run:(signal:AbortSignal)=>Promise<T>, timeout=8000):Promise<T> {
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),timeout)
  try { return await run(controller.signal) } finally { clearTimeout(timer) }
}

type ProgressKind = 'book' | 'comic' | 'listen' | 'video'
type Change = { slot: 'recent' | 'position' | 'shelf'; key: string; value: unknown }
type Stored = Change & { at: number }
type Snapshot = { generation: number; rows: Stored[] }

export type OwnerPositions = Pick<ReturnType<typeof useOwnerProgress>, 'active' | 'mode' | 'positions' |
  'deferUntilChecked' | 'rememberPosition' | 'shelf' | 'saveShelf' | 'refresh' | 'flush' | 'syncError' | 'ready'>

/**
 * The session cookie is the only authority. Owner data lives in memory, never
 * in guest localStorage. A guest's previous data isn't uploaded accidentally.
 */
export function useOwnerProgress<T extends object>(kind: ProgressKind) {
  const path = '/api/media-progress/' + kind
  const mode = ref<'checking' | 'owner' | 'guest'>('checking')
  const active = computed(() => mode.value === 'owner')
  const shelf = shallowRef<Bookmark[]>([])
  const videoShelf = shallowRef<VideoShelfItem[]>([])
  const syncError = ref('')
  let readRetry: ReturnType<typeof setTimeout> | undefined
  let readDelay = 3000
  let singleWrites = false
  function failed(message: string) {
    if (!syncError.value) toast(message, 'err')
    syncError.value = message
  }
  const rows = shallowRef<Stored[]>([])
  const recent = computed(() => Object.fromEntries(rows.value.filter(r=>r.slot==='recent')
    .map(r=>[r.key,{...(r.value as T),at:r.at}])) as Record<string,T & {at:number}>)
  const positions = computed(() => Object.fromEntries(rows.value.filter(r=>r.slot==='position')
    .map(r=>[r.key,r.value as number])))
  const pending = new Map<string, Change>()
  const rowId = (r: Change) => JSON.stringify([r.slot,r.key])
  let generation = 0
  let revision = 0
  let authRevision = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let flushing: Promise<void> | undefined
  let refreshing: Promise<void> | undefined
  let disposed = false
  let clearing = false
  let retryDelay=3000

  // Do not write to guest storage while the initial identity check is pending.
  // Coalesce only events from this visit. Existing guest data is never replayed.
  const deferred = new Map<string, () => void>()
  function deferUntilChecked(key:string, save:()=>void) {
    if (mode.value !== 'checking') return false
    deferred.set(key, save)
    return true
  }
  function replay() {
    const saved = [...deferred.values()]
    deferred.clear()
    for (const save of saved) save()
  }
  function guest(checking=false) {
    if (kind === 'video') clearEmbyShelfCache()
    clearTimeout(timer)
    timer=undefined
    retryDelay=3000
    pending.clear()
    generation=0
    rows.value=[]
    shelf.value=[]
    videoShelf.value=[]
    clearTimeout(readRetry)
    syncError.value=''
    mode.value=checking?'checking':'guest'
    revision++
  }
  function schedule() {
    if (disposed || !active.value || clearing || !pending.size || timer !== undefined) return
    timer=setTimeout(()=>{timer=undefined;void flush()},retryDelay)
  }
  function flush(): Promise<void> {
    clearTimeout(timer);timer=undefined
    if (flushing) return flushing
    if (!active.value || clearing || !pending.size) return Promise.resolve()
    // Keep each request small enough for pagehide keepalive.
    const run = async () => {
      while (active.value && !clearing && pending.size) {
        const batch: Change[]=[]
        let size=0
        for (const change of pending.values()) {
          const bytes=new TextEncoder().encode(JSON.stringify(change)).length
          if (batch.length && (singleWrites || size+bytes>39_000 || batch.length>=8)) break
          batch.push(change);size+=bytes
        }
        const epoch=generation
        const auth=authRevision
        try {
          await boundedRequest(signal=>post(path,{op:'write',generation:epoch,rows:batch},{keepalive:true,signal}))
          if (auth!==authRevision) return
          syncError.value=''
          retryDelay=3000
          for (const change of batch) if (pending.get(rowId(change))===change) pending.delete(rowId(change))
        } catch(e) {
          if (auth!==authRevision) return
          if (e instanceof ApiError && e.status===401) { guest(); toast('登录已失效，请重新登录以同步进度','err'); return }
          else if (e instanceof ApiError && e.status===409) {
            // Another device cleared while this device was editing.
            pending.clear();revision++
            if (!disposed) void refresh(false)
          } else if (e instanceof ApiError && (e.status===400 || e.status===413)) {
            // Isolate the rejected item so a bad chapter cannot discard a valid bookmark.
            if (batch.length>1) { singleWrites=true; continue }
            const change=batch[0]
            if (pending.get(rowId(change))===change) pending.delete(rowId(change))
            failed('有一条记录未能同步，请检查作品信息或重新收藏')
            continue
          } else {
            failed('云端保存失败，正在重试，请暂时不要关闭页面')
          }
          retryDelay=Math.min(60_000,retryDelay*2)
          break
        }
      }
    }
    flushing=run().finally(()=>{flushing=undefined;singleWrites=false;schedule()})
    return flushing
  }
  function refresh(drain=true): Promise<void> {
    if (disposed) return Promise.resolve()
    if (refreshing) return refreshing
    const run = async () => {
      clearTimeout(readRetry)
      if (drain) await flush()
      const before=revision
      const authentication=authRevision
      try {
        const result=await boundedRequest(signal=>api<Snapshot>(path,{cache:'no-store',signal}))
        if (disposed || clearing || authentication!==authRevision || result.generation < generation) return
        if (!Number.isSafeInteger(result.generation) || !Array.isArray(result.rows)) throw Error('同步响应异常')
        if (result.generation !== generation || (revision===before && !pending.size)) {
          if (result.generation !== generation) { pending.clear(); revision++ }
          generation=result.generation
          rows.value=result.rows.filter(r=>r.slot!=='shelf')
          const saved=result.rows.filter(r=>r.slot==='shelf').map(r=>r.value as Bookmark | VideoShelfItem)
            .sort((a,b)=>(b.addedAt??0)-(a.addedAt??0))
          if (kind === 'video') videoShelf.value = saved as VideoShelfItem[]
          else shelf.value = saved as Bookmark[]
          syncError.value=''
        }
        readDelay=3000
        mode.value='owner'
        replay()
      } catch(e) {
        if (disposed || authentication!==authRevision) return
        if (e instanceof ApiError && e.status===401) {
          if (active.value) toast('登录已失效，请重新登录以同步进度','err')
          guest()
          replay()
        }
        else {
          failed('云同步暂不可用，正在重试')
          readRetry=setTimeout(()=>void refresh(),readDelay)
          readDelay=Math.min(60_000,readDelay*2)
        }
      }
    }
    refreshing=run().finally(()=>{refreshing=undefined})
    return refreshing
  }
  // 只跳过首次确定为访客的读取。跨标签登录、恢复可见、手动同步仍以服务端为准。
  if (knownGuest()) guest()
  const ready = mode.value === 'guest' ? Promise.resolve() : refresh(false)

  function record(change:Change) {
    if (!active.value || clearing || disposed) return
    revision++
    const entry={...change,at:Date.now()}
    const next=[entry,...rows.value.filter(r=>rowId(r)!==rowId(change))]
    let n=0
    rows.value=next.filter(r=>r.slot!==change.slot || ++n<=(change.slot==='position'?500:kind==='video'?20:100))
    // Map.set alone keeps the original insertion order when revisiting an episode.
    if (kind === 'video' && change.slot === 'recent') pending.delete(rowId(change))
    pending.set(rowId(change),change)
    schedule()
  }
  function saveShelf(changes: { key: string; value: Bookmark | VideoShelfItem | null }[]) {
    if (!active.value || clearing || disposed) return false
    for (const item of changes) {
      const change: Change = { slot:'shelf', ...item }
      pending.set(rowId(change),change)
    }
    revision++
    void flush()
    return true
  }
  // 旧键与新键必须同时变更，不能进入逐条重试的普通收藏队列。
  async function relinkVideo(item: VideoShelfItem, siteId: number) {
    if (kind !== 'video' || !active.value || disposed || clearing) return false
    const auth = authRevision
    const epoch = generation
    await flush()
    if (auth !== authRevision || epoch !== generation || !active.value || disposed || clearing || pending.size) return false
    try {
      const result = await boundedRequest(signal => post<{ ok: boolean }>(path,
        { op: 'relinkVideo', generation: epoch, item, siteId }, { signal }))
      if (!result.ok || auth !== authRevision || epoch !== generation || !active.value || disposed) return false
      revision++
      videoShelf.value = videoShelf.value.map(row => row.siteId === item.siteId && row.vodId === item.vodId
        && row.addedAt === item.addedAt ? { ...row, siteId } : row)
      return true
    } catch (e) {
      if (auth === authRevision && !disposed) {
        if (e instanceof ApiError && e.status === 401) guest()
        else void refresh()
      }
      return false
    }
  }
  function rememberRecent(key:string,value:T,immediate=false) {
    record({slot:'recent',key,value})
    if(immediate)void flush()
  }
  function rememberPosition(key:string,value:number) {
    if(Number.isFinite(value)&&value>=0)record({slot:'position',key,value})
  }
  function clear(videoKey?: string) {
    return clearHistory(videoKey)
  }
  function removeVideo({ site_name, video_id }: VideoIdentity) {
    return clearHistory({ site_name, video_id })
  }
  async function clearHistory(target?: string | VideoIdentity) {
    if (!active.value || clearing || (target !== undefined && kind !== 'video')) return false
    const auth = authRevision
    if (kind !== 'video' || [...pending.values()].some(change => change.slot === 'shelf')) {
      await flush()
      if (!active.value || pending.size) return false
    }
    clearing=true
    try {
      // A previously started write must finish before clearing; unsent writes
      // stay queued until the server confirms the clear.
      await flushing
      if (!active.value || auth !== authRevision) return false
      if (target !== undefined) {
        const request = typeof target === 'string'
          ? { op: 'remove', generation, key: target }
          : { op: 'removeVideo', generation, ...target }
        await boundedRequest(signal=>post(path,request,{signal}))
        if (auth !== authRevision) return false
        // Only discard queued progress after confirmation, including episodes outside the visible list.
        const matches = (row: Change) => {
          if (row.slot !== 'recent') return false
          if (typeof target === 'string') return row.key === target
          const video = row.value as VideoIdentity
          return video.site_name === target.site_name && video.video_id === target.video_id
        }
        for (const [id, row] of pending) if (matches(row)) pending.delete(id)
        rows.value=rows.value.filter(row => !matches(row))
        revision++
        return true
      }
      const result=await boundedRequest(signal=>post<{generation:number}>(path,{op:'clear',generation},{signal}))
      if (auth !== authRevision) return false
      generation=result.generation
      clearTimeout(timer);timer=undefined
      pending.clear();rows.value=[];revision++
      return true
    } catch(e) {
      if (auth !== authRevision) return false
      if(e instanceof ApiError&&e.status===401)guest()
      if(e instanceof ApiError&&e.status===409){pending.clear();revision++;void refresh(false)}
      throw e
    } finally { clearing=false;schedule() }
  }

  const onVisibility = () => {
    if (document.hidden) void flush()
    else void refresh()
  }
  const onOnline=()=>{void refresh()}
  const onPageShow=(event:PageTransitionEvent)=>{if(event.persisted)void refresh()}
  const onPageHide=()=>{void flush()}
  const onAuthStorage=(event:Event)=>{
    if(event.type==='storage' && (event as StorageEvent).key!==AUTH_CHANGED)return
    // Do not expose a stale owner snapshot after logout in a second tab.
    authRevision++
    deferred.clear()
    guest(true)
    if(refreshing)void refreshing.finally(()=>refresh(false))
    else void refresh(false)
  }
  document.addEventListener('visibilitychange',onVisibility)
  window.addEventListener('pagehide',onPageHide)
  window.addEventListener('online',onOnline)
  window.addEventListener('pageshow',onPageShow)
  window.addEventListener('storage',onAuthStorage)
  window.addEventListener(AUTH_CHANGED,onAuthStorage)
  const poll=setInterval(()=>{if(!document.hidden&&active.value)void refresh()},60_000)
  onScopeDispose(()=>{
    document.removeEventListener('visibilitychange',onVisibility)
    window.removeEventListener('pagehide',onPageHide)
    window.removeEventListener('online',onOnline)
    window.removeEventListener('pageshow',onPageShow)
    clearTimeout(readRetry)
    window.removeEventListener('storage',onAuthStorage)
    window.removeEventListener(AUTH_CHANGED,onAuthStorage)
    clearInterval(poll)
    void flush()
    disposed=true
    clearTimeout(timer)
  })
  return { active, mode, deferUntilChecked, shelf, videoShelf, saveShelf, relinkVideo, syncError, recent, positions, ready, refresh, rememberRecent, rememberPosition, flush, clear, removeVideo }
}
