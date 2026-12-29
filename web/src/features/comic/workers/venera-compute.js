// 每个任务使用独立计算线程，由父 Worker 在返回或超时后销毁。
const respond = self.postMessage.bind(self)
for (const name of ['postMessage','fetch','XMLHttpRequest','WebSocket','EventSource','importScripts',
  'Worker','SharedWorker','caches','indexedDB','BroadcastChannel','WebTransport','RTCPeerConnection']) {
  for (let owner=self; owner; owner=Object.getPrototypeOf(owner)) {
    if (owner!==self&&!Object.prototype.hasOwnProperty.call(owner,name)) continue
    try { Object.defineProperty(owner,name,{value:undefined,writable:false,configurable:false}) } catch {}
  }
}
self.onmessage = ({data}) => {
  try {
    const fn = new Function('"use strict"; return (' + data.code + '\n)')()
    if (typeof fn !== 'function') throw new Error('需要可调用的函数')
    const value = fn(...data.args)
    if (value && typeof value.then === 'function') throw new Error('仅支持同步计算')
    respond({ok:true, value})
  } catch (err) {
    respond({ok:false, error:String(err?.message || err)})
  }
}
