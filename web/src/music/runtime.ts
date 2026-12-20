import type { QuickJSWASMModule } from 'quickjs-emscripten-core'

export type Relay = (
  url: string,
  method: string,
  body: string,
  headers: Record<string, string>,
) => Promise<unknown>

// Only JSON crosses the VM boundary. No native callbacks, fetch, location or storage.
const setup = `
const module={exports:{}}, exports=module.exports
const queue=[], pending=[], state={done:false}
const axios=Object.assign(function(config){
  // Batch lists may request a separate picture per row. Keep the supplied cover only.
  if (String(config.url).startsWith('https://artistpicserver.kuwo.cn/pic.web')) return Promise.reject(Error('no extra cover'))
  return new Promise((resolve,reject)=>{
    const id=pending.push({resolve,reject})-1
    queue.push({id,url:config.url,method:config.method||'GET',params:config.params,type:config.responseType,headers:config.headers,body:typeof config.data==='string'?config.data:JSON.stringify(config.data)})
  })
},{
  post:(url,data,config)=>axios({...config,url,data,method:'POST'}),
  get:(url,config)=>axios({...config,url}),
  request:config=>axios(config),create:()=>axios
})
function require(name){
  if(name==='axios') return axios
  if(name==='crypto-js') return globalThis.CryptoJS
  throw Error('unsupported module')
}
const noop=()=>{}, console={log:noop,warn:noop,error:noop,info:noop,debug:noop}
const setTimeout=noop,clearTimeout=noop,setInterval=noop,clearInterval=noop
function invoke(method,args){
  const plugin=module.exports
  Promise.resolve().then(()=>plugin[method](...args)).then(
    data=>Object.assign(state,{data,done:true}),
    err=>Object.assign(state,{done:true,error:String(err)})
  )
}
`

export async function invokePlugin(
  engine: QuickJSWASMModule,
  library: string,
  code: string,
  method: string,
  args: unknown[],
  relay: Relay,
) {
  const vm = engine.newContext()
  let until = Date.now() + 4500
  vm.runtime.setInterruptHandler(() => Date.now() > until)
  vm.runtime.setMemoryLimit(40 * 1024 * 1024)
  vm.runtime.setMaxStackSize(512 * 1024)
  function run(source: string) {
    const result = vm.evalCode(source)
    if (result.error) {
      result.error.dispose()
      throw Error('插件执行失败')
    }
    try {
      return vm.getString(result.value)
    } finally {
      result.value.dispose()
    }
  }
  try {
    run('(function(){' + library + '\n}).call(globalThis);"ready"')
    run(
      setup +
        '\n;(function(){' +
        code +
        '\n})();invoke(' +
        JSON.stringify(method) +
        ',' +
        'JSON.parse(' +
        JSON.stringify(JSON.stringify(args)) +
        '));"ready"',
    )
    let failure = ''
    for (let i = 0; i < 10; i++) {
      const jobs = vm.runtime.executePendingJobs()
      if (jobs.error) {
        jobs.dispose()
        throw Error('插件任务失败')
      }
      jobs.dispose()
      const { done, data, error, request } = JSON.parse(
        run('JSON.stringify({...state,request:queue.shift()})'),
      )
      if (done && !error && data != null) return data
      if (done || !request || !Number.isSafeInteger(request.id))
        throw Error(failure || error || '音源未返回数据')
      let answer = 'reject(Error("unavailable"))'
      if (typeof request.url === 'string' && i < 6) {
        try {
          const url = new URL(request.url)
          for (const [k, v] of Object.entries(request.params || {}))
            if (v != null) url.searchParams.append(k, String(v))
          const response = await relay(
            url.href,
            String(request.method).toUpperCase(),
            request.body || '',
            request.headers || {},
          )
          answer =
            'resolve({status:200,headers:{},data:JSON.parse(' +
            JSON.stringify(
              JSON.stringify(
                request.type === 'text' && typeof response !== 'string' ? JSON.stringify(response) : response,
              ),
            ) +
            ')})'
        } catch (e) {
          failure = e instanceof Error ? e.message : '音源连接失败'
        }
      } else if (!failure) failure = '此接口暂不支持'
      until = Date.now() + 4500
      run('pending[' + request.id + '].' + answer + ';"ok"')
    }
    throw Error('插件请求过多')
  } finally {
    vm.dispose()
  }
}
