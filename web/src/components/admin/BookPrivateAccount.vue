<script setup lang="ts">
import {computed,ref} from 'vue'
import {api,post} from '@/lib/api'
const props=defineProps<{sourceId:number}>()
type State={state:string;destination?:string;verifiedAt?:number;expiresAt?:number;retryAt?:number;canParse?:boolean;reason?:string;parseState?:string}
const shown=ref(false),busy=ref(false),status=ref<State>({state:'unknown'}),notice=ref('')
const base=computed(()=>'/api/read/admin/account/'+props.sourceId)
const labels:Record<string,string>={unknown:'未检查',disabled:'书源账号登录尚未开启',unavailable:'书源登录暂不可用',unconfigured:'未配置审核通过的登录协议',unsupported:'仅支持已启用的特殊源及对应审核配置','legacy-conflict':'旧代理凭据配置冲突，请先检查并清除后再验证',ready:'尚未登录',pending:'正在验证或等待状态确认',verified:'最近一次账号状态验证成功',expired:'书源账号会话已过期或配置变更',invalid:'账号未验证或会话已失效',busy:'已有操作，请稍后检查'}
const setupMessage=computed(()=>{
 const s=status.value
 if(s.state==='disabled')return '需要站点所有者先开启后台书源账号功能，并配置审核通过的正常登录与阅读规则。仅导入 Legado 书源不会自动开启这些能力。'
 if(s.reason==='key-required')return '本站尚无可用的显式会话密钥。请站点所有者完成一次安全配置；不会使用数据库回退密钥。'
 if(s.reason==='login-config'||s.state==='unconfigured')return '此源尚无可用的审核登录配置。原生动态脚本及未知登录动作不会自动运行。'
 if(s.reason==='local-session')return '本站账号会话存储或配置暂不可用，请检查部署。不会自动尝试源站登录。'
 if(s.state==='verified'&&!s.canParse)return '账号已验证，但本站尚无可用的审核普通文字阅读配置，暂不可解析正文。'
 return ''
})
const loginAllowed=computed(()=>['ready','expired','invalid'].includes(status.value.state))
function format(ts?:number){return ts?new Date(ts*1000).toLocaleString():''}
async function refresh(){try{status.value=await api<State>(base.value+'/status');notice.value=''}catch{status.value={state:'unavailable',reason:'local-session'};notice.value='状态未确认'}}
async function open(){shown.value=true;if(busy.value)return;busy.value=true;try{await refresh()}finally{busy.value=false}}
async function action(path:string,body:unknown={}){
 if(busy.value)return;busy.value=true
 try{await post(path,body);await refresh()}catch{await refresh();notice.value='操作未确认或尚未允许，请检查当前状态；不会自动重试'}finally{busy.value=false}
}
</script>
<template>
  <section class="space-y-2" aria-label="书源账号登录">
    <button type="button" class="btn btn-soft btn-sm" id="private-book-account-open" :disabled="busy" @click="shown?shown=false:open()">{{ shown?'收起书源账号':'书源账号登录' }}</button>
    <div v-if="shown" class="card p-3 space-y-2">
      <p class="src-hint">书源 ID：{{sourceId}}</p>
      <p role="status" id="private-book-account-status">{{ labels[status.state] || '状态未确认' }}</p>
      <p class="src-hint">仅管理员本人、审核后的固定协议。会话不进入公开代理或聚合搜索，认证解析仅供后台管理员，普通前台不使用账号。</p>
      <p v-if="setupMessage" class="src-hint" role="status">{{ setupMessage }}</p>
      <p v-if="status.destination" class="src-hint">正常登录目标：{{status.destination}}</p>
      <p v-if="status.verifiedAt">最近验证：{{format(status.verifiedAt)}}；本站会话到期：{{format(status.expiresAt)}}。不代表源站持续授权。</p>
      <p v-if="notice" role="status">{{notice}}</p>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-soft btn-sm" :disabled="busy" @click="open">检查状态</button>
        <a v-if="loginAllowed" id="private-book-login-page" class="btn btn-soft btn-sm" :href="base+'/login-page'" target="_blank" rel="noopener noreferrer">登录本人账号并继续阅读</a>
        <button v-if="status.state==='verified'" type="button" class="btn btn-soft btn-sm" :disabled="busy" @click="action(base+'/verify')">重新验证账号状态</button>
        <a v-if="status.state==='verified'&&status.canParse" class="btn btn-soft btn-sm" :href="base+'/parse'" target="_blank" rel="noopener noreferrer">进入认证书源阅读</a>
        <button v-if="status.state==='verified'||status.state==='pending'" type="button" class="btn btn-soft btn-sm" :disabled="busy" @click="action(base+'/revoke')">退出此书源（本站）</button>
      </div>
      <p v-if="loginAllowed" class="src-hint">账号密码只在本站安全登录页填写，不填入旧代理配置。正常登录后可在同一标签页进入阅读及退出；退出在本站撤销，不保证源站远程注销。</p>
    </div>
  </section>
</template>
