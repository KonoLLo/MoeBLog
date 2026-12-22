import {createApp} from 'vue'
import {ReaderPrivateDemo} from '../../../web/src/lib/readerPrivateDemo'
createApp(ReaderPrivateDemo).mount('#demo')
const form=document.querySelector<HTMLFormElement>('#admin')!,password=document.querySelector<HTMLInputElement>('#password')!,status=document.querySelector('#admin-status')!
form.addEventListener('submit',async e=>{e.preventDefault();const response=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:password.value})});password.value='';status.textContent=response.ok?'测试管理员已登录':'登录失败'})
