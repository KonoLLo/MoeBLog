// Test-only UI that exercises the candidate schema/DOM components and fixed
// synthetic provider. No typed values are sent to a service, only a confirmed
// local UI action triggers the existing fixture endpoints.
import {parseReaderLoginSchema,parseReaderLoginCommand,type LoginSchemaPolicy,type LoginViewState,type LoginViewErrors} from '../../../src/lib/readerLoginSchema'
import {renderReaderLoginForm,type LoginFormAction} from '../../../web/src/lib/readerLoginForm'

const policy:LoginSchemaPolicy={actions:['prepare','approve'],state:{step:['setup','confirm']}}
const el=(id:string)=>document.getElementById(id)!
const formRoot=el('provider-form')
let state:LoginViewState={step:'setup'},challenge='',busy=false
function notice(text:string){el('status').textContent=text;el('chapter').textContent=''}
async function call(path:string,body?:unknown){
  const r=await fetch(path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const v=await r.json()
  return {r,v}
}
function rows(){
  // Demonstrate both legacy array and modern row envelope without evaluating
  // a source's loginUi/loginAction. Only reviewed static fixture data.
  return state.step==='confirm'?{rows:[
    {name:'仅授权阅读原创合成内容',type:'label'},
    {name:'同意合成阅读授权',type:'button',action:'approve'}
  ]}: [
    {name:'合成昵称',key:'alias',type:'text',hint:'仅填写自造测试文字'},
    {name:'合成占位输入',key:'sample',type:'password',hint:'仅虚构测试内容，不是真实密码'},
    {name:'阅读线路',key:'line',type:'select',options:['主线路','备用线路'],value:'主线路'},
    {name:'了解本地模拟',key:'consent',type:'toggle',value:'false'},
    {name:'开始模拟授权',type:'button',action:'prepare'}
  ]
}
function render(errors:LoginViewErrors={}){
  const schema=parseReaderLoginSchema(rows(),policy)
  if(!schema)throw Error('invalid reviewed fixture schema')
  renderReaderLoginForm(formRoot,schema,evt=>void handle(evt),errors)
}
function update(command:unknown){
  const schema=parseReaderLoginSchema(rows(),policy)
  if(!schema)throw Error('invalid fixture schema')
  const parsed=parseReaderLoginCommand(command,policy,schema)
  if(!parsed)throw Error('invalid fixture command')
  if(parsed.state)state=parsed.state
  if(parsed.close){formRoot.querySelectorAll<HTMLInputElement>('input').forEach(input=>{input.value=''});formRoot.replaceChildren();return}
  render(parsed.error)
}
async function handle(evt:LoginFormAction){
  if(busy)return
  busy=true
  try{
    if(evt.action==='prepare'&&state.step==='setup'){
      // Only input presence and declarations are available, not the values.
      if(!evt.filled.alias||!evt.filled.sample||evt.choices.line!=='备用线路'||evt.choices.consent!=='true'){
        update({error:{alias:'请输入合成文字、占位输入并选择备用线路与勾选确认'}})
        notice('请检查合成表单');return
      }
      const {r,v}=await call('/api/reader-private/account/begin',{})
      if(!r.ok){notice('请先开启个人阅读');return}
      challenge=v.state
      update({state:{step:'confirm'}})
      notice('待本人同意（合成服务）')
    }else if(evt.action==='approve'&&state.step==='confirm'&&challenge){
      const {r}=await call('/api/reader-private/account/approve',{state:challenge})
      challenge=''
      update({close:true})
      notice(r.ok?'授权已获得，尚未验证':'授权失败')
    }
  }finally{busy=false}
}
el('admin').addEventListener('submit',async e=>{
  e.preventDefault()
  const password=el('password') as HTMLInputElement // existing synthetic admin login gate, not provider field
  const {r}=await call('/api/auth/login',{password:password.value})
  password.value=''
  notice(r.ok?'测试管理员已登录，阅读未授权':'测试登录失败')
})
el('open-reader').addEventListener('click',async()=>{
  const {r}=await call('/api/reader-private/account/open',{})
  if(r.ok){challenge='';state={step:'setup'};render()}
  notice(r.ok?'个人阅读已开启，来源尚未授权':'开启个人阅读失败')
})
el('verify').addEventListener('click',async()=>{const {r,v}=await call('/api/reader-private/account/status');notice(r.ok&&v.verified?'合成授权已验证':'未验证或已过期')})
el('read').addEventListener('click',async()=>{const {r,v}=await call('/api/reader-private/account/read');notice(r.ok?'已获授权的合成正文':'阅读未授权');if(r.ok)el('chapter').textContent=v.chapter})
el('exit').addEventListener('click',async()=>{const {r}=await call('/api/reader-private/account/exit',{});challenge='';state={step:'setup'};render();notice(r.ok?'已退出授权及个人阅读':'退出未得到确认')})
el('restart').addEventListener('click',()=>{challenge='';state={step:'setup'};render();notice('准备新的合成表单')})
render()
