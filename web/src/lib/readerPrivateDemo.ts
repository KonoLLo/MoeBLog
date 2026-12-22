/** Lazily loaded Vue interface for the explicitly site-owned authorization demo.
 * No external provider, secret input or source script. */
import {defineComponent,h,ref,watch,nextTick} from 'vue'
import {parseReaderLoginSchema} from '../../../src/lib/readerLoginSchema'
import {renderReaderLoginForm} from './readerLoginForm'
type Chapter={title:string;chapter:string;content:string}
export const ReaderPrivateDemo=defineComponent({
  name:'ReaderPrivateDemo',
  setup(){
    const status=ref('未开启私人阅读'),busy=ref(false),challenge=ref(''),chapter=ref<Chapter|null>(null),form=ref<HTMLElement|null>(null)
    async function call(path:string,body?:Record<string,string>){
      const response=await fetch('/api/reader-private'+path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      return {ok:response.ok,data:await response.json()}
    }
    async function run(fn:()=>Promise<void>){if(busy.value)return;busy.value=true;chapter.value=null;try{await fn()}catch{status.value='操作未确认'}finally{busy.value=false}}
    const open=()=>run(async()=>{const result=await call('/open',{});challenge.value='';status.value=result.ok?'私人阅读已开启，尚未授权':'私人阅读开启失败'})
    const begin=()=>run(async()=>{const result=await call('/begin',{});challenge.value=result.ok?result.data.requestId:'';status.value=result.ok?'等待本人明确授权':'无法开始授权，请退出后重试'})
    const verify=()=>run(async()=>{const {ok,data}=await call('/status');status.value=ok&&data.verified?'原创授权已验证':'未授权或已过期'})
    const read=()=>run(async()=>{const {ok,data}=await call('/chapter');if(ok){chapter.value=data as Chapter;status.value='原创正文可读'}else status.value='正文未授权或已过期'})
    const exit=()=>run(async()=>{const result=await call('/exit',{});challenge.value='';status.value=result.ok?'个人阅读已退出':'退出未确认'})
    watch(challenge,async(value)=>{
      await nextTick();if(!form.value)return
      if(!value){form.value.replaceChildren();return}
      const schema=parseReaderLoginSchema([{name:'授权本人阅读本站原创章节',type:'label'},{name:'同意原创章节授权',type:'button',action:'confirm'}],{actions:['confirm'],state:{}})
      if(!schema)return
      renderReaderLoginForm(form.value,schema,event=>{if(event.action==='confirm')void run(async()=>{const result=await call('/confirm',{requestId:challenge.value});challenge.value='';status.value=result.ok?'原创授权已确认':'授权未确认'})})
    })
    const button=(id:string,label:string,onClick:()=>void)=>h('button',{id,type:'button',class:'btn btn-soft',disabled:busy.value,onClick},label)
    return ()=>h('section',{class:'reader-private-demo space-y-3'},[
      h('h1','本站原创授权阅读示例'),h('p','仅测试本站自有内容的私人阅读，不是外部书源、会员登录，也不接收真实账号密码。'),
      button('reader-open','开启个人阅读',open),button('reader-begin','申请原创章节授权',begin),h('div',{ref:form,id:'reader-consent'}),
      button('reader-verify','验证授权',verify),button('reader-read','阅读原创正文',read),button('reader-exit','退出个人阅读',exit),
      h('p',{id:'reader-status',role:'status'},status.value),chapter.value?h('article',{id:'reader-chapter',class:'card p-4 leading-relaxed'},[h('h2',chapter.value.title),h('h3',chapter.value.chapter),h('p',chapter.value.content)]):null
    ])
  }
})
