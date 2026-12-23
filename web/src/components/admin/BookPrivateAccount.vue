<script setup lang="ts">
import {computed,ref} from 'vue'
import {api,post} from '@/lib/api'
const props=defineProps<{sourceId:number}>()
type State={state:string;destination?:string;verifiedAt?:number;expiresAt?:number;retryAt?:number}
const shown=ref(false),busy=ref(false),status=ref<State>({state:'unknown'}),notice=ref('')
const base=computed(()=>'/api/reader-private/book-sessions/'+props.sourceId)
const labels:Record<string,string>={unknown:'未检查',disabled:'私有书源登录尚未开启',unavailable:'私有登录暂不可用',unconfigured:'未配置审核通过的登录协议',unsupported:'仅支持已启用的特殊源及对应审核配置','legacy-conflict':'旧代理凭据配置冲突，请先检查并清除后再验证','reader-disabled':'个人阅读尚未开启','reader-required':'需要独立个人阅读会话',ready:'尚未登录',pending:'正在验证或等待状态确认',verified:'最近一次账号状态验证成功',expired:'个人书源会话已过期或配置变更',invalid:'账号未验证或会话已失效',busy:'已有操作，请稍后检查'}
const active=computed(()=>['ready','pending','verified','expired','invalid'].includes(status.value.state))
const loginAllowed=computed(()=>['ready','expired','invalid'].includes(status.value.state))
function format(ts?:number){return ts?new Date(ts*1000).toLocaleString():''}
async function refresh(){try{status.value=await api<State>(base.value+'/status');notice.value=''}catch{status.value={state:'unavailable'};notice.value='状态未确认'}}
async function open(){shown.value=true;if(busy.value)return;busy.value=true;try{await refresh()}finally{busy.value=false}}
async function action(path:string,body:unknown={}){
 if(busy.value)return;busy.value=true
 try{await post(path,body);await refresh()}catch{await refresh();notice.value='操作未确认或尚未允许，请检查当前状态；不会自动重试'}finally{busy.value=false}
}
</script>
<template>
  <section class="space-y-2" aria-label="个人书源登录">
    <button type="button" class="btn btn-soft btn-sm" id="private-book-account-open" :disabled="busy" @click="shown?shown=false:open()">{{ shown?'收起个人书源账号':'个人书源账号（私有）' }}</button>
    <div v-if="shown" class="card p-3 space-y-2">
      <p role="status" id="private-book-account-status">{{ labels[status.state] || '状态未确认' }}</p>
      <p class="src-hint">仅管理员本人、审核后的固定协议。会话不进入公开代理或聚合搜索，尚不提供已授权正文读取。</p>
      <p v-if="status.destination" class="src-hint">正常登录目标：{{status.destination}}</p>
      <p v-if="status.verifiedAt">最近验证：{{format(status.verifiedAt)}}；本站会话到期：{{format(status.expiresAt)}}。不代表源站持续授权。</p>
      <p v-if="notice" role="status">{{notice}}</p>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-soft btn-sm" :disabled="busy" @click="open">检查状态</button>
        <button v-if="status.state==='reader-disabled'" type="button" class="btn btn-soft btn-sm" :disabled="busy" @click="action('/api/reader-private/settings',{enabled:true})">开启个人阅读功能</button>
        <button v-if="status.state==='reader-required'" type="button" class="btn btn-soft btn-sm" :disabled="busy" @click="action('/api/reader-private/open')">开启独立个人会话</button>
        <a v-if="loginAllowed" id="private-book-login-page" class="btn btn-soft btn-sm" :href="base+'/login-page'" target="_blank" rel="noopener noreferrer">在独立登录页输入本人账号</a>
        <button v-if="status.state==='verified'" type="button" class="btn btn-soft btn-sm" :disabled="busy" @click="action(base+'/verify')">重新验证账号状态</button>
        <button v-if="status.state==='verified'||status.state==='pending'" type="button" class="btn btn-soft btn-sm" :disabled="busy" @click="action(base+'/revoke')">退出此书源（本站）</button>
        <button v-if="active" type="button" class="btn btn-soft btn-sm" :disabled="busy" @click="action('/api/reader-private/exit')">退出全部个人会话</button>
      </div>
      <p v-if="loginAllowed" class="src-hint">账号密码只在新开的独立文档填写，不填入旧代理配置。关闭弹窗不等于退出；退出在本站撤销，不保证源站远程注销。</p>
    </div>
  </section>
</template>
