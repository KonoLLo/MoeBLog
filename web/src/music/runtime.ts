import type { QuickJSWASMModule } from 'quickjs-emscripten-core'
import { MORO_GATEWAY } from '../../../src/lib/musicCooldown'

// Shared dependency of multiple source adapters. Do not retry its other
// actions in the same VM after an explicit rate limit from the gateway.
function relayEndpoint(raw: string) {
  try {
    const target = new URL(raw)
    return target.origin === MORO_GATEWAY ? target.origin : target.origin + target.pathname
  } catch { return '' }
}
const genericRelayError = /^(?:无法连接后端服务(?:[，, ]*请检查网络后重试)?[。.]?|后端返回异常|上游请求失败|网络异常|Request failed with status code 429)$/i
const catalogMethods = new Set(['search','getRecommendSheetsByTag','getTopLists','getRecommendSheetTags','getMusicSheetInfo','getAlbumInfo','getTopListDetail','getArtistWorks'])
function emptyCatalogResult(method: string, result: any) {
  if (!catalogMethods.has(method)) return false
  if (result == null) return true
  const rows = Array.isArray(result) ? result : Array.isArray(result.data) ? result.data :
    Array.isArray(result.musicList) ? result.musicList : undefined
  if (!rows) return false
  return method === 'getTopLists' ? !rows.some((group: any) => Array.isArray(group?.data) && group.data.length) : !rows.length
}

export type RelayRequest = {
  url: string
  method: string
  body: string
  headers: Record<string, string>
  responseType: 'text' | 'arraybuffer'
}

export type RelayResponse = {
  status: number
  statusText?: string
  headers?: Record<string, string>
  text?: string
  base64?: string
}

export type Relay = (request: RelayRequest) => Promise<RelayResponse>

export type Libraries = {
  cryptoJs: string
  bigInt: string
}

// Only JSON crosses the VM boundary. No native callbacks, fetch, location or storage.
const setup = String.raw`
const module={exports:{}},exports=module.exports
const queue=[],pending=[],state={done:false}
const noop=function(){}
function hasOwn(o,k){return Object.prototype.hasOwnProperty.call(o,k)}

function utf8Encode(str){
  str=String(str)
  var out=[]
  for(var i=0;i<str.length;i++){
    var c=str.charCodeAt(i)
    if(c<0x80) out.push(c)
    else if(c<0x800) out.push(0xc0|(c>>6),0x80|(c&63))
    else if(c>=0xd800&&c<=0xdbff&&i+1<str.length){
      var c2=str.charCodeAt(++i)
      var cp=0x10000+((c-0xd800)<<10)+(c2-0xdc00)
      out.push(0xf0|(cp>>18),0x80|((cp>>12)&63),0x80|((cp>>6)&63),0x80|(cp&63))
    } else out.push(0xe0|(c>>12),0x80|((c>>6)&63),0x80|(c&63))
  }
  var b=new Uint8Array(out.length)
  for(var j=0;j<out.length;j++) b[j]=out[j]
  return b
}
function utf8Decode(bytes){
  bytes=bytes||new Uint8Array(0)
  var out='',i=0,len=bytes.length
  while(i<len){
    var b=bytes[i++]
    if(b<0x80) out+=String.fromCharCode(b)
    else if(b>=0xc0&&b<0xe0){
      var b1=bytes[i++]||0
      out+=String.fromCharCode(((b&31)<<6)|(b1&63))
    } else if(b>=0xe0&&b<0xf0){
      var b1=bytes[i++]||0,b2=bytes[i++]||0
      out+=String.fromCharCode(((b&15)<<12)|((b1&63)<<6)|(b2&63))
    } else if(b>=0xf0){
      var b1=bytes[i++]||0,b2=bytes[i++]||0,b3=bytes[i++]||0
      var cp=((b&7)<<18)|((b1&63)<<12)|((b2&63)<<6)|(b3&63)
      cp-=0x10000
      out+=String.fromCharCode(0xd800+(cp>>10),0xdc00+(cp&1023))
    }
  }
  return out
}
var B64='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
var B64MAP={}
for(var bi=0;bi<B64.length;bi++) B64MAP[B64.charAt(bi)]=bi
function b64ToBytes(s){
  s=String(s||'')
  var out=[],buffer=0,bits=0
  for(var i=0;i<s.length;i++){
    var c=s.charAt(i)
    if(c==='=') break
    var v=B64MAP[c]
    if(v===undefined){
      if(c==='-') v=62
      else if(c==='_') v=63
      else continue
    }
    buffer=(buffer<<6)|v
    bits+=6
    if(bits>=8){
      bits-=8
      out.push((buffer>>bits)&255)
    }
  }
  var bytes=new Uint8Array(out.length)
  for(var j=0;j<out.length;j++) bytes[j]=out[j]
  return bytes
}
function bytesToB64(bytes){
  bytes=bytes||new Uint8Array(0)
  var out=''
  for(var i=0;i<bytes.length;i+=3){
    var b0=bytes[i]
    var b1=i+1<bytes.length?bytes[i+1]:0
    var b2=i+2<bytes.length?bytes[i+2]:0
    out+=B64[b0>>2]+B64[((b0&3)<<4)|(b1>>4)]
    out+=i+1<bytes.length?B64[((b1&15)<<2)|(b2>>6)]:'='
    out+=i+2<bytes.length?B64[b2&63]:'='
  }
  return out
}
function bytesToBinary(bytes){
  var out='',chunk=8192
  for(var i=0;i<bytes.length;i+=chunk){
    out+=String.fromCharCode.apply(null,bytes.subarray(i,Math.min(bytes.length,i+chunk)))
  }
  return out
}
function binaryToBytes(bin){
  var out=new Uint8Array(bin.length)
  for(var i=0;i<bin.length;i++) out[i]=bin.charCodeAt(i)&255
  return out
}
function atob(s){return bytesToBinary(b64ToBytes(s))}
function btoa(s){return bytesToB64(binaryToBytes(String(s)))}

function TextEncoder(){}
TextEncoder.prototype.encode=function(str){return utf8Encode(str)}
function TextDecoder(){}
TextDecoder.prototype.decode=function(bytes){return bytes==null?'':utf8Decode(bytes.buffer instanceof ArrayBuffer?new Uint8Array(bytes.buffer,bytes.byteOffset||0,bytes.byteLength==null?bytes.length:bytes.byteLength):bytes)}

function qsEncode(v){return encodeURIComponent(String(v))}
function qsStringify(obj,prefix){
  if(obj==null) return ''
  if(typeof obj!=='object') return qsEncode(obj)
  var parts=[]
  var keys=Object.keys(obj)
  for(var i=0;i<keys.length;i++){
    var k=keys[i],v=obj[k]
    if(v===undefined) continue
    var key=prefix?'['+k+']':k
    var full=prefix?prefix+key:k
    if(v===null) parts.push(qsEncode(full)+'=')
    else if(Array.isArray(v)){
      for(var j=0;j<v.length;j++){
        var item=v[j]
        if(item!==null&&typeof item==='object') parts.push(qsStringify(item,full+'['+j+']'))
        else parts.push(qsEncode(full+'['+j+']')+'='+qsEncode(item))
      }
    } else if(typeof v==='object') parts.push(qsStringify(v,full))
    else parts.push(qsEncode(full)+'='+qsEncode(v))
  }
  return parts.filter(function(x){return !!x}).join('&')
}
function qsParse(str){
  var out={}
  String(str||'').split('&').forEach(function(pair){
    if(!pair) return
    var idx=pair.indexOf('=')
    var k=idx===-1?pair:pair.slice(0,idx)
    var v=idx===-1?'':pair.slice(idx+1)
    try{k=decodeURIComponent(k.replace(/\+/g,' '));v=decodeURIComponent(v.replace(/\+/g,' '))}catch(e){}
    if(k.slice(-2)==='[]'){
      var key=k.slice(0,-2)
      ;(out[key]||(out[key]=[])).push(v)
    } else if(k in out){
      if(!Array.isArray(out[k])) out[k]=[out[k]]
      out[k].push(v)
    } else out[k]=v
  })
  return out
}
const qs={stringify:qsStringify,parse:qsParse}

function normalizeHeaders(input){
  var out={}
  function add(k,v){
    if(v===undefined||v===null) return
    out[String(k).toLowerCase()]=String(v)
  }
  if(!input) return out
  if(typeof input.forEach==='function'){
    input.forEach(function(v,k){add(k,v)})
  } else if(Array.isArray(input)){
    for(var i=0;i<input.length;i++) add(input[i][0],input[i][1])
  } else if(typeof input==='object'){
    var keys=Object.keys(input)
    for(var j=0;j<keys.length;j++) add(keys[j],input[keys[j]])
  }
  return out
}
function Headers(init){
  this._h=normalizeHeaders(init)
}
Headers.prototype.get=function(k){
  k=String(k).toLowerCase()
  return hasOwn(this._h,k)?this._h[k]:null
}
Headers.prototype.has=function(k){return hasOwn(this._h,String(k).toLowerCase())}
Headers.prototype.forEach=function(cb,thisArg){
  var self=this
  Object.keys(this._h).forEach(function(k){cb.call(thisArg,self._h[k],k,self)})
}
Headers.prototype.entries=function(){
  var self=this
  return Object.keys(this._h).map(function(k){return [k,self._h[k]]})[Symbol.iterator]()
}
Headers.prototype.keys=function(){return Object.keys(this._h)[Symbol.iterator]()}
Headers.prototype.values=function(){
  var self=this
  return Object.keys(this._h).map(function(k){return self._h[k]})[Symbol.iterator]()
}
Headers.prototype[Symbol.iterator]=Headers.prototype.entries

function makeResponse(status,statusText,headersObj,bytes,text,url){
  var hdrs=new Headers(headersObj||{})
  var res={
    ok:status>=200&&status<300,
    status:status,
    statusText:statusText||'',
    headers:hdrs,
    url:url||'',
    redirected:false,
    type:'basic',
    bodyUsed:false,
    _bytes:bytes==null?null:bytes,
    _text:text==null?'':text
  }
  res.text=function(){
    res.bodyUsed=true
    if(res._bytes==null) return Promise.resolve(res._text)
    return Promise.resolve(utf8Decode(res._bytes))
  }
  res.json=function(){return res.text().then(function(t){return JSON.parse(t)})}
  res.arrayBuffer=function(){
    res.bodyUsed=true
    var bytes=res._bytes==null?utf8Encode(res._text):res._bytes
    var copy=new Uint8Array(bytes.length)
    copy.set(bytes)
    return Promise.resolve(copy.buffer)
  }
  res.blob=function(){
    res.bodyUsed=true
    var bytes=res._bytes==null?utf8Encode(res._text):res._bytes
    return Promise.resolve({
      size:bytes.length,
      type:hdrs.get('content-type')||'',
      arrayBuffer:function(){
        var copy=new Uint8Array(bytes.length)
        copy.set(bytes)
        return Promise.resolve(copy.buffer)
      },
      text:function(){return res.text()}
    })
  }
  res.clone=function(){return makeResponse(status,statusText,hdrs._h,res._bytes,res._text,url)}
  return res
}

function isBinaryUrl(url,headers){
  if(headers&&headers.range) return true
  var path=String(url).split('#')[0].split('?')[0]
  if(/\.(?:m4s|mp4|mp3|m4a|flac|aac|ogg|wav|png|jpe?g|webp|gif|bin)$/i.test(path)) return true
  return /\/\/(?:[a-z0-9-]+\.)*(?:novelfmvod\.com|xmcdn\.com|maoercdn\.com|bilivideo\.com|lizhi\.fm|126\.net|163\.com)\//i.test(String(url))
}

function fetch(input,init){
  init=init||{}
  var url=typeof input==='string'?input:(input&&input.url?String(input.url):String(input))
  var method=String(init.method||(input&&input.method)||'GET').toUpperCase()
  var headers=normalizeHeaders(init.headers||(input&&input.headers))
  var body=init.body
  if(body===undefined||body===null) body=(input&&typeof input==='object'&&input.body!=null)?input.body:''
  if(typeof body!=='string') body=String(body)
  var responseType=isBinaryUrl(url,headers)?'arraybuffer':'text'
  return new Promise(function(resolve,reject){
    var id=pending.length
    pending.push({kind:'fetch',resolve:resolve,reject:reject})
    queue.push({id:id,url:url,method:method,body:method==='GET'||method==='HEAD'?'':body,headers:headers,responseType:responseType})
  })
}

function defaultValidate(status){return status>=200&&status<300}
function requestAxios(config){
  if(typeof config==='string') config={url:config}
  config=config||{}
  return new Promise(function(resolve,reject){
    var method=String(config.method||'GET').toUpperCase()
    var href=String(config.url||'')
    var params=config.params
    if(params&&typeof params==='object'){
      var pairs=[]
      if(typeof params.forEach==='function'&&typeof params.keys==='function'){
        params.forEach(function(v,k){pairs.push(qsEncode(k)+'='+qsEncode(v))})
      } else {
        Object.keys(params).forEach(function(k){
          var v=params[k]
          if(v===undefined||v===null) return
          if(Array.isArray(v)){
            v.forEach(function(x){if(x!==undefined&&x!==null) pairs.push(qsEncode(k)+'='+qsEncode(x))})
          } else pairs.push(qsEncode(k)+'='+qsEncode(v))
        })
      }
      if(pairs.length) href+=(href.indexOf('?')===-1?'?':'&')+pairs.join('&')
    }
    var headers=normalizeHeaders(config.headers)
    var data=config.data
    var body=data==null?'':(typeof data==='string'?data:JSON.stringify(data))
    var rt=config.responseType
    var responseType=(rt==='arraybuffer'||rt==='blob'||rt==='stream')?'arraybuffer':'text'
    var validate=hasOwn(config,'validateStatus')?(config.validateStatus===undefined?defaultValidate:config.validateStatus):defaultValidate
    var id=pending.length
    pending.push({kind:'axios',resolve:resolve,reject:reject,responseType:rt||'',validate:validate,config:config})
    queue.push({id:id,url:href,method:method,body:body,headers:headers,responseType:responseType})
  })
}

function attachHelpers(instance){
  instance.request=function(config){return requestAxios(config)}
  instance.get=function(url,config){return requestAxios(Object.assign({},config||{},{url:url,method:'GET'}))}
  instance.delete=function(url,config){return requestAxios(Object.assign({},config||{},{url:url,method:'DELETE'}))}
  instance.head=function(url,config){return requestAxios(Object.assign({},config||{},{url:url,method:'HEAD'}))}
  instance.post=function(url,data,config){return requestAxios(Object.assign({},config||{},{url:url,data:data,method:'POST'}))}
  instance.put=function(url,data,config){return requestAxios(Object.assign({},config||{},{url:url,data:data,method:'PUT'}))}
  instance.patch=function(url,data,config){return requestAxios(Object.assign({},config||{},{url:url,data:data,method:'PATCH'}))}
  instance.create=function(base){
    base=base||{}
    var wrap=function(cfg){
      cfg=cfg||{}
      var merged=Object.assign({},base,cfg)
      if(base.headers||cfg.headers) merged.headers=Object.assign({},base.headers||{},cfg.headers||{})
      return requestAxios(merged)
    }
    return attachHelpers(wrap)
  }
  instance.defaults={headers:{common:{}},transformResponse:[]}
  instance.interceptors={request:{use:noop},response:{use:noop}}
  instance.isAxiosError=function(e){return !!(e&&e.isAxiosError)}
  return instance
}
const axios=attachHelpers(function(config){return requestAxios(config)})

function abortSignal(){
  return {
    aborted:false,
    reason:undefined,
    onabort:null,
    addEventListener:noop,
    removeEventListener:noop,
    dispatchEvent:function(){return false},
    throwIfAborted:noop
  }
}
function AbortSignal(){return abortSignal()}
AbortSignal.timeout=function(){return abortSignal()}
AbortSignal.abort=function(){var s=abortSignal();s.aborted=true;return s}
AbortSignal.any=function(){return abortSignal()}
function AbortController(){
  this.signal=abortSignal()
  this.abort=function(){this.signal.aborted=true}
}
function URLSearchParams(init){
  this._p=[]
  if(typeof init==='string'){
    var self=this
    String(init).replace(/^\?/,'').split('&').forEach(function(pair){
      if(!pair) return
      var idx=pair.indexOf('=')
      var k=idx===-1?pair:pair.slice(0,idx)
      var v=idx===-1?'':pair.slice(idx+1)
      try{k=decodeURIComponent(k.replace(/\+/g,' '));v=decodeURIComponent(v.replace(/\+/g,' '))}catch(e){}
      self._p.push([k,v])
    })
  } else if(init&&typeof init==='object'){
    var self2=this
    if(typeof init.forEach==='function') init.forEach(function(v,k){self2._p.push([String(k),String(v)])})
    else Object.keys(init).forEach(function(k){self2._p.push([k,String(init[k])])})
  }
}
URLSearchParams.prototype.append=function(k,v){this._p.push([String(k),String(v)])}
URLSearchParams.prototype.set=function(k,v){
  k=String(k)
  this._p=this._p.filter(function(p){return p[0]!==k})
  this._p.push([k,String(v)])
}
URLSearchParams.prototype.get=function(k){
  for(var i=0;i<this._p.length;i++) if(this._p[i][0]===k) return this._p[i][1]
  return null
}
URLSearchParams.prototype.has=function(k){
  for(var i=0;i<this._p.length;i++) if(this._p[i][0]===k) return true
  return false
}
URLSearchParams.prototype.delete=function(k){this._p=this._p.filter(function(p){return p[0]!==k})}
URLSearchParams.prototype.forEach=function(cb,thisArg){
  var self=this
  this._p.forEach(function(p){cb.call(thisArg,p[1],p[0],self)})
}
URLSearchParams.prototype.entries=function(){
  return this._p.map(function(p){return [p[0],p[1]]})[Symbol.iterator]()
}
URLSearchParams.prototype.keys=function(){return this._p.map(function(p){return p[0]})[Symbol.iterator]()}
URLSearchParams.prototype.values=function(){return this._p.map(function(p){return p[1]})[Symbol.iterator]()}
URLSearchParams.prototype[Symbol.iterator]=URLSearchParams.prototype.entries
URLSearchParams.prototype.toString=function(){
  var self=this
  return this._p.map(function(p){return qsEncode(p[0])+'='+qsEncode(p[1])}).join('&')
}
function URL(input,base){
  var raw=String(input)
  if(base&&!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)){
    var b=String(base)
    if(raw.slice(0,2)==='//'){
      var proto=/^([a-zA-Z][a-zA-Z0-9+.-]*:)/.exec(b)
      raw=(proto?proto[1]:'https:')+raw
    } else if(raw.charAt(0)==='/'){
      var origin=/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\/?#]+)/.exec(b)
      raw=(origin?origin[1]:'')+raw
    } else if(raw.charAt(0)==='?'){
      raw=b.split('#')[0].split('?')[0]+raw
    } else if(raw.charAt(0)==='#'){
      raw=b.split('#')[0]+raw
    } else {
      raw=b.split('#')[0].split('?')[0].replace(/[^\/]*$/,'')+raw
    }
  }
  var m=/^([a-zA-Z][a-zA-Z0-9+.-]*):(?:\/\/([^\/?#]*))?([^?#]*)(\?[^#]*)?(#.*)?$/.exec(raw)
  var hasAuthority=!!(m&&m[2]!=null)
  var authority=hasAuthority?m[2]:''
  var at=authority.lastIndexOf('@')
  var hostport=at===-1?authority:authority.slice(at+1)
  var hostname=hostport,port=''
  if(hostport.charAt(0)==='['){
    var end=hostport.indexOf(']')
    if(end!==-1){hostname=hostport.slice(0,end+1);if(hostport.charAt(end+1)===':')port=hostport.slice(end+2)}
  } else {
    var colon=hostport.lastIndexOf(':')
    if(colon!==-1){hostname=hostport.slice(0,colon);port=hostport.slice(colon+1)}
  }
  this.href=raw
  this.protocol=m?m[1].toLowerCase()+':':''
  this.hostname=hostname.toLowerCase()
  this.host=hostport.toLowerCase()
  this.port=port
  this.pathname=(m&&m[3])||(hasAuthority?'/':'')
  if(hasAuthority&&this.pathname.charAt(0)!=='/') this.pathname='/'+this.pathname
  var search=m&&m[4]?m[4]:''
  this.search=search==='?'?'':search
  this.hash=m&&m[5]?m[5]:''
  this.searchParams=new URLSearchParams(this.search)
  this.origin=hasAuthority?this.protocol+'//'+this.host:'null'
  this.toString=function(){return this.href}
}
function cryptoObj(){
  return {
    getRandomValues:function(arr){
      for(var i=0;i<arr.length;i++) arr[i]=Math.floor(Math.random()*256)
      return arr
    },
    randomUUID:function(){
      var hex='0123456789abcdef',out=''
      for(var i=0;i<36;i++){
        if(i===8||i===13||i===18||i===23) out+='-'
        else if(i===14) out+='4'
        else if(i===19) out+=(8+Math.floor(Math.random()*4)).toString(16)
        else out+=hex.charAt(Math.floor(Math.random()*16))
      }
      return out
    }
  }
}

function require(name){
  if(name==='axios') return axios
  if(name==='crypto-js') return globalThis.CryptoJS
  if(name==='qs') return qs
  if(name==='big-integer') return globalThis.__bigInt
  if(name==='dayjs') return function(v){return {format:function(){return String(v)}}}
  throw Error('unsupported module: '+name)
}
const noopConsole={log:noop,warn:noop,error:noop,info:noop,debug:noop,trace:noop}
const console=noopConsole
const crypto=cryptoObj()
const performance={now:function(){return Date.now()}}
var timers=[],timerId=0,timerSeq=0
function setTimeout(fn,delay){
  if(typeof fn!=='function') return 0
  if(timers.length>=256) throw Error('定时器数量过多')
  var id=++timerId
  var args=Array.prototype.slice.call(arguments,2)
  timers.push({id:id,fn:fn,args:args,at:Date.now()+Math.max(0,Number(delay)||0),order:++timerSeq})
  return id
}
function clearTimeout(id){
  timers=timers.filter(function(t){return t.id!==id})
}
const setInterval=noop,clearInterval=noop
function drainTimers(){
  var now=Date.now(),due=[]
  timers=timers.filter(function(t){if(t.at<=now){due.push(t);return false}return true})
  due.sort(function(a,b){return a.at-b.at||a.order-b.order})
  for(var i=0;i<due.length;i++){
    try{due[i].fn.apply(null,due[i].args)}
    catch(e){state.done=true;state.error=e&&e.message!==undefined?String(e.message):String(e);state.code=e&&e.code?String(e.code):''}
  }
  return due.length
}
function nextTimerDelay(){
  if(!timers.length) return -1
  var at=Infinity
  for(var i=0;i<timers.length;i++) if(timers[i].at<at) at=timers[i].at
  if(at===Infinity) return -1
  return Math.max(0,at-Date.now())
}
globalThis.__musicTimers=function(){
  try{return String(drainTimers())}catch(e){return '0'}
}
globalThis.__nextTimer=function(){
  try{return String(nextTimerDelay())}catch(e){return '-1'}
}
globalThis.fetch=fetch
globalThis.Headers=Headers
globalThis.AbortSignal=AbortSignal
globalThis.AbortController=AbortController
globalThis.URLSearchParams=URLSearchParams
globalThis.URL=URL
globalThis.TextEncoder=TextEncoder
globalThis.TextDecoder=TextDecoder
globalThis.atob=atob
globalThis.btoa=btoa
globalThis.crypto=crypto
globalThis.performance=performance
globalThis.console=console
globalThis.setTimeout=setTimeout
globalThis.clearTimeout=clearTimeout
globalThis.setInterval=setInterval
globalThis.clearInterval=clearInterval
globalThis.navigator={userAgent:''}

function deliver(id,payload){
  var p=pending[id]
  if(!p) return
  pending[id]=null
  var env
  try{env=JSON.parse(payload)}catch(e){
    p.reject(Error('上游响应解析失败'))
    return
  }
  var status=Number(env.status)||0
  var headers=env.headers&&typeof env.headers==='object'?env.headers:{}
  var bytes=typeof env.base64==='string'?b64ToBytes(env.base64):null
  var text=typeof env.text==='string'?env.text:''
  if(p.kind==='fetch'){
    p.resolve(makeResponse(status,env.statusText||'',headers,bytes,text,p.url||''))
    return
  }
  var data
  var rt=p.responseType
  var ct=String(headers['content-type']||'')
  if(rt==='arraybuffer'||rt==='blob'||rt==='stream'){
    data=bytes||new Uint8Array(0)
  } else if(bytes!==null){
    var decoded=utf8Decode(bytes)
    if(rt==='text') data=decoded
    else {try{data=JSON.parse(decoded)}catch(e){data=decoded}}
  } else {
    if(rt==='text') data=text
    else {try{data=JSON.parse(text)}catch(e){data=text}}
  }
  var response={data:data,status:status,statusText:env.statusText||'',headers:headers,config:p.config,request:{}}
  var ok
  var validate=p.validate
  if(!validate) ok=true
  else if(typeof validate==='function'){try{ok=!!validate(status)}catch(e){p.reject(e);return}}
  else ok=status>=200&&status<300
  if(ok) p.resolve(response)
  else {
    var err=Error('Request failed with status code '+status)
    err.response=response
    err.config=p.config
    err.isAxiosError=true
    p.reject(err)
  }
}
function rejectRequest(id,message,code){
  var p=pending[id]
  if(!p) return
  pending[id]=null
  var err=Error(message||'音源连接失败')
  if(code) err.code=code
  if(p.kind==='fetch') err.name='TypeError'
  p.reject(err)
}

function invoke(method,args){
  var plugin=module.exports
  function fail(e){
    state.done=true
    state.error=e&&e.message!==undefined?String(e.message):String(e)
    state.code=e&&e.code?String(e.code):''
  }
  try{
    if(method==='__meta'){
      var names=Object.keys(plugin||{}).filter(function(k){return typeof plugin[k]==='function'})
      if(!names.length){
        var ne=Error('插件没有导出可用方法')
        ne.code='unsupported'
        throw ne
      }
      function parseList(v){
        if(Array.isArray(v)) return v.filter(function(x){return typeof x==='string'})
        if(typeof v==='string'){
          try{var p=JSON.parse(v);return Array.isArray(p)?p.filter(function(x){return typeof x==='string'}):[]}catch(e){return []}
        }
        return []
      }
      var meta={
        methods:names,
        searchTypes:parseList(plugin.supportedSearchType),
        defaultSearchType:typeof plugin.defaultSearchType==='string'?plugin.defaultSearchType:'',
        name:typeof plugin.name==='string'?plugin.name:'',
        platform:typeof plugin.platform==='string'?plugin.platform:'',
        qualities:parseList(plugin.supportedQualities)
      }
      Promise.resolve().then(function(){state.data=meta;state.done=true})
      return
    }
    if(!plugin||typeof plugin[method]!=='function'){
      var me=Error('该音源不支持此功能')
      me.code='unsupported'
      throw me
    }
    Promise.resolve().then(function(){return plugin[method].apply(plugin,args)}).then(
      function(data){
        state.data=data===undefined?null:data
        state.done=true
      },
      fail
    )
  }catch(e){fail(e)}
}
`

function messageOf(value: unknown) {
  if (value && typeof value === 'object' && 'message' in value) {
    const message = (value as { message?: unknown }).message
    if (typeof message === 'string' && message) return message
  }
  return typeof value === 'string' ? value : ''
}

export async function invokePlugin(
  engine: QuickJSWASMModule,
  libraries: Libraries,
  code: string,
  method: string,
  args: unknown[],
  relay: Relay,
) {
  const vm = engine.newContext()
  let until = Date.now() + 12000
  vm.runtime.setInterruptHandler(() => Date.now() > until)
  vm.runtime.setMemoryLimit(48 * 1024 * 1024)
  vm.runtime.setMaxStackSize(512 * 1024)
  function run(source: string) {
    until = Date.now() + 6000
    const result = vm.evalCode(source)
    if (result.error) {
      let detail = ''
      try {
        const dumped = vm.dump(result.error)
        detail = messageOf(dumped)
      } catch {}
      result.error.dispose()
      const error = Error(detail || '插件执行失败')
      ;(error as { code?: string }).code = 'plugin'
      throw error
    }
    try {
      return vm.getString(result.value)
    } finally {
      result.value.dispose()
    }
  }
  function callVm(source: string) {
    const result = vm.evalCode(source)
    if (result.error) {
      let detail = ''
      try {
        detail = messageOf(vm.dump(result.error))
      } catch {}
      result.error.dispose()
      throw Error(detail || '插件执行失败')
    }
    result.value.dispose()
  }
  let unsafeRuntime = false
  try {
    const cryptoShim =
      'if(!globalThis.crypto||typeof globalThis.crypto.getRandomValues!=="function")globalThis.crypto={getRandomValues:function(a){for(var i=0;i<a.length;i++)a[i]=Math.floor(Math.random()*4294967296);return a}};'
    run(
      cryptoShim +
        '(function(){var module={exports:{}},exports=module.exports;' +
        libraries.cryptoJs +
        '\nglobalThis.CryptoJS=module.exports;}).call(globalThis);"ready"',
    )
    run(
      cryptoShim +
        '(function(){var module={exports:{}},exports=module.exports;' +
        libraries.bigInt +
        '\nglobalThis.__bigInt=module.exports;}).call(globalThis);"ready"',
    )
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
    let failureCode = ''
    const rateLimited = new Map<string, string>()
    let successfulFallback = false
    const limitedMessage = '上游音乐服务请求过于频繁，请稍后重试或切换音源'
    let relayed = 0
    const deadline = Date.now() + 58000
    for (let step = 0; step < 200; step++) {
      if (Date.now() > deadline) {
        throw Object.assign(Error('插件执行超时'), { code: 'timeout' })
      }
      until = Date.now() + 6000
      const jobs = vm.runtime.executePendingJobs()
      if (jobs.error) {
        let detail = ''
        try {
          detail = messageOf(vm.dump(jobs.error))
        } catch {}
        jobs.error.dispose()
        throw Error(detail || '插件任务失败')
      }
      jobs.dispose()
      let drained = 0
      try {
        drained = Number(run('globalThis.__musicTimers()')) || 0
      } catch {}
      if (drained > 0) {
        const afterTimers = vm.runtime.executePendingJobs()
        if (afterTimers.error) {
          let detail = ''
          try {
            detail = messageOf(vm.dump(afterTimers.error))
          } catch {}
          afterTimers.error.dispose()
          throw Error(detail || '插件任务失败')
        }
        afterTimers.dispose()
      }
      const snapshot = JSON.parse(
        run(
          '(function(){try{return JSON.stringify({done:!!state.done,error:state.error||"",code:state.code||"",has:hasOwn(state,"data"),data:state.done&&!state.error?state.data:undefined,request:queue.length?queue.shift():null})}catch(e){return JSON.stringify({done:true,error:"插件返回结果无法序列化",code:"",request:null})}})()',
        ),
      )
      if (snapshot.done && !snapshot.error) {
        // Some plugins swallow all errors and return an empty media result.
        // Preserve the rate-limit cause, but allow a legitimate fallback URL.
        if (method === 'getMediaSource' && rateLimited.size &&
            (snapshot.data == null || (typeof snapshot.data === 'object' && !snapshot.data.url)))
          throw Object.assign(Error(limitedMessage), { code: 'rate_limited' })
        if (rateLimited.size && !successfulFallback && emptyCatalogResult(method, snapshot.data))
          throw Object.assign(Error(limitedMessage), { code: 'rate_limited' })
        return snapshot.data === undefined ? null : snapshot.data
      }
      if (snapshot.done) {
        // Imported plugins often rewrite the actual relay error as a generic
        // network/backend error (including during audiobook discovery).
        // Only restore a trusted observed cause; never guess from wording alone.
        if (genericRelayError.test(String(snapshot.error).trim())) {
          if (rateLimited.size)
            throw Object.assign(Error(limitedMessage), { code: 'rate_limited' })
          if (['network','timeout','forbidden','bad_request','too_large'].includes(failureCode) && failure)
            throw Object.assign(Error(failure), { code: failureCode })
        }
        const error = Error(snapshot.error || '音源未返回数据')
        if (snapshot.code) (error as { code?: string }).code = snapshot.code
        throw error
      }
      const request = snapshot.request
      if (!request || !Number.isSafeInteger(request.id)) {
        let wait = -1
        try {
          wait = Number(run('globalThis.__nextTimer()'))
        } catch {}
        if (Number.isFinite(wait) && wait >= 0) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(1000, Math.max(1, wait))))
          continue
        }
        const error = Error(failure || '音源未返回数据')
        if (failureCode) (error as { code?: string }).code = failureCode
        throw error
      }
      if (relayed >= 80) throw Object.assign(Error('插件请求过多'), { code: 'limit' })
      relayed++
      let response: RelayResponse | null = null
      let relayError: { message: string; code: string } | null = null
      if (typeof request.url === 'string' && request.url.length <= 4096) {
        const endpoint = relayEndpoint(request.url)
        try {
          if (endpoint && rateLimited.has(endpoint))
            throw Object.assign(Error(rateLimited.get(endpoint)), { code: 'rate_limited' })
          response = await relay({
            url: request.url,
            method: String(request.method || 'GET').toUpperCase(),
            body: typeof request.body === 'string' ? request.body : '',
            headers:
              request.headers && typeof request.headers === 'object' ? request.headers : {},
            responseType: request.responseType === 'arraybuffer' ? 'arraybuffer' : 'text',
          })
          if (response.status >= 200 && response.status < 300 && rateLimited.size) successfulFallback = true
          if (response.status === 429) {
            response = null
            throw Object.assign(Error(limitedMessage), { code: 'rate_limited' })
          }
        } catch (e) {
          const error = e as { message?: string; code?: string } | null
          const code = typeof error?.code === 'string' ? error.code : 'network'
          failure = (error?.message || '音源连接失败').slice(0, 300)
          failureCode = code
          if (code === 'rate_limited' && endpoint) { rateLimited.set(endpoint, failure); successfulFallback = false }
          relayError = { message: failure, code }
        }
      } else {
        failure = '请求地址无效'
        failureCode = 'forbidden'
        relayError = { message: failure, code: failureCode }
      }
      if (response && typeof response.status === 'number') {
        callVm(
          'deliver(' +
            JSON.stringify(request.id) +
            ',' +
            JSON.stringify(JSON.stringify(response)) +
            ');"ok"',
        )
      } else {
        const info = relayError || { message: '上游响应无效', code: 'network' }
        failure = info.message
        failureCode = info.code
        callVm(
          'rejectRequest(' +
            JSON.stringify(request.id) +
            ',' +
            JSON.stringify(info.message) +
            ',' +
            JSON.stringify(info.code) +
            ');"ok"',
        )
      }
    }
    throw Object.assign(Error('插件请求过多'), { code: 'limit' })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (/stack|out of memory|interrupted/i.test(message)) unsafeRuntime = true
    throw error
  } finally {
    if (!unsafeRuntime) {
      try {
        vm.dispose()
      } catch {}
    }
  }
}
