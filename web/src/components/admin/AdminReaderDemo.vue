<script setup lang="ts">
import {onMounted,ref} from 'vue'
import {api,post} from '@/lib/api'
import {ReaderPrivateDemo as ReaderDemo} from '@/lib/readerPrivateDemo'
const enabled=ref(false),loaded=ref(false),busy=ref(false),reading=ref(false),confirmClosing=ref(false),message=ref('')
async function load(){
  try{enabled.value=(await api<{enabled:boolean}>('/api/reader-private/settings')).enabled;loaded.value=true;message.value=''}
  catch{message.value='个人阅读功能当前不可用'}
}
async function change(next:boolean){
  if(busy.value||!loaded.value||(!next&&!confirmClosing.value))return
  confirmClosing.value=false
  busy.value=true
  try{const result=await post<{enabled:boolean}>('/api/reader-private/settings',{enabled:next});enabled.value=result.enabled;reading.value=false;message.value=enabled.value?'已开启个人阅读功能':'已关闭个人阅读，所有个人会话与私人授权已在本站撤销'}
  catch{message.value='状态变更未确认，请重新检查';loaded.value=false;reading.value=false}
  finally{busy.value=false}
}
onMounted(load)
</script>
<template>
  <section class="card src-card p-4 space-y-3" aria-label="个人阅读设置">
    <div class="src-card-head"><h2>个人阅读设置</h2><span class="src-pill" :class="{ok:loaded&&enabled}">{{ loaded ? enabled ? '已开启' : '已关闭' : '未确认状态' }}</span></div>
    <p class="src-hint">此开关是全站管理员本人的个人阅读功能总开关，适用于所有浏览器的个人会话及私有书源授权。普通公开阅读不受影响。默认关闭。</p>
    <p v-if="message" role="status">{{ message }}</p>
    <div class="flex flex-wrap gap-2">
      <button v-if="!loaded" type="button" class="btn btn-soft" :disabled="busy" @click="load">检查状态</button>
      <button v-else-if="!enabled" id="enable-reader-demo" type="button" class="btn btn-soft" :disabled="busy" @click="change(true)">开启个人阅读功能</button>
      <template v-else>
        <button id="enter-reader-demo" type="button" class="btn btn-soft" :disabled="busy" @click="reading=!reading">{{ reading ? '收起原创授权示例' : '展开原创授权示例' }}</button>
        <button id="disable-reader-demo" type="button" class="btn btn-soft" :disabled="busy" @click="confirmClosing=true">关闭个人阅读功能…</button>
      </template>
    </div>
    <div v-if="loaded&&enabled&&confirmClosing" role="group" aria-labelledby="reader-disable-warning" class="card p-3 space-y-2">
      <p id="reader-disable-warning">确认关闭后，本站会撤销所有浏览器的个人阅读会话和私有书源授权；再次开启需要重新登录授权。不会退出第三方原站，也不会影响公开阅读。</p>
      <div class="flex flex-wrap gap-2">
        <button id="cancel-disable-reader" type="button" class="btn btn-soft" :disabled="busy" @click="confirmClosing=false">取消</button>
        <button id="confirm-disable-reader" type="button" class="btn" :disabled="busy" @click="change(false)">确认关闭并撤销所有私人授权</button>
      </div>
    </div>
    <p v-if="loaded&&enabled" class="src-hint">本站原创授权示例仅用于测试自有正文，非第三方书源／会员登录。展开或收起示例不会更改个人阅读设置，也不会退出或撤销授权。</p>
    <ReaderDemo v-if="loaded&&enabled&&reading" />
  </section>
</template>
