<script setup lang="ts">
import {onMounted,ref} from 'vue'
import {api,post} from '@/lib/api'
const enabled=ref(false),loaded=ref(false),busy=ref(false),confirmClosing=ref(false),message=ref('')
async function load(){
  try{enabled.value=(await api<{enabled:boolean}>('/api/reader-private/settings')).enabled;loaded.value=true;message.value=''}
  catch{loaded.value=false;message.value='个人阅读授权状态未确认'}
}
async function close(){
  if(busy.value||!loaded.value||!enabled.value||!confirmClosing.value)return
  confirmClosing.value=false
  busy.value=true
  try{const result=await post<{enabled:boolean}>('/api/reader-private/settings',{enabled:false});enabled.value=result.enabled;message.value=enabled.value?'未确认关闭，请重新检查':'已关闭个人阅读，所有个人会话与私人授权已在本站撤销'}
  catch{message.value='状态变更未确认，请重新检查';loaded.value=false}
  finally{busy.value=false}
}
onMounted(load)
</script>
<template>
  <section v-if="!loaded||enabled||message" class="card src-card p-4 space-y-3" aria-label="个人阅读授权管理">
    <div class="src-card-head"><h2>个人阅读授权管理</h2><span class="src-pill" :class="{ok:loaded&&enabled}">{{ loaded ? enabled ? '已开启' : '已关闭' : '未确认状态' }}</span></div>
    <p v-if="enabled" class="src-hint">旧版个人阅读授权仍处于开启状态。可关闭此旧功能并撤销其所有私人授权；不影响新的后台书源账号。普通公开阅读不受影响。</p>
    <p v-if="message" role="status">{{ message }}</p>
    <button v-if="!loaded" type="button" class="btn btn-soft" :disabled="busy" @click="load">检查状态</button>
    <button v-else-if="enabled" id="disable-reader-demo" type="button" class="btn btn-soft" :disabled="busy" @click="confirmClosing=true">关闭个人阅读功能…</button>
    <div v-if="loaded&&enabled&&confirmClosing" role="group" aria-labelledby="reader-disable-warning" class="card p-3 space-y-2">
      <p id="reader-disable-warning">确认关闭后，本站会撤销所有浏览器的个人阅读会话和私有书源授权；不影响新的后台书源账号。不会退出第三方原站，也不会影响公开阅读。</p>
      <div class="flex flex-wrap gap-2">
        <button id="cancel-disable-reader" type="button" class="btn btn-soft" :disabled="busy" @click="confirmClosing=false">取消</button>
        <button id="confirm-disable-reader" type="button" class="btn" :disabled="busy" @click="close">确认关闭并撤销所有私人授权</button>
      </div>
    </div>
  </section>
</template>
