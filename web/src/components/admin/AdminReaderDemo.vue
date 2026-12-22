<script setup lang="ts">
import {defineAsyncComponent,onMounted,ref} from 'vue'
import {api,post} from '@/lib/api'
const ReaderDemo=defineAsyncComponent(()=>import('@/lib/readerPrivateDemo').then(m=>m.ReaderPrivateDemo))
const enabled=ref(false),loaded=ref(false),busy=ref(false),reading=ref(false),message=ref('')
async function load(){
  try{enabled.value=(await api<{enabled:boolean}>('/api/reader-private/settings')).enabled;loaded.value=true;message.value=''}
  catch{message.value='个人阅读功能当前不可用'}
}
async function change(next:boolean){
  if(busy.value||!loaded.value)return
  busy.value=true
  try{const result=await post<{enabled:boolean}>('/api/reader-private/settings',{enabled:next});enabled.value=result.enabled;reading.value=false;message.value=enabled.value?'已开启本站原创授权示例':'已关闭并撤销个人阅读会话'}
  catch{message.value='状态变更未确认，请重新检查';loaded.value=false;reading.value=false}
  finally{busy.value=false}
}
onMounted(load)
</script>
<template>
  <section class="card src-card p-4 space-y-3" aria-label="本站个人阅读授权示例">
    <div class="src-card-head"><h2>本站个人阅读授权示例</h2><span class="src-pill" :class="{ok:loaded&&enabled}">{{ loaded ? enabled ? '已开启' : '已关闭' : '未确认状态' }}</span></div>
    <p class="src-hint">仅站点管理员本人可独立授权阅读本站原创示例，非第三方书源／会员登录。普通公开阅读不受影响。默认关闭。</p>
    <p v-if="message" role="status">{{ message }}</p>
    <div class="flex flex-wrap gap-2">
      <button v-if="!loaded" type="button" class="btn btn-soft" :disabled="busy" @click="load">检查状态</button>
      <button v-else-if="!enabled" id="enable-reader-demo" type="button" class="btn btn-soft" :disabled="busy" @click="change(true)">开启本站原创授权示例</button>
      <template v-else>
        <button id="enter-reader-demo" type="button" class="btn btn-soft" :disabled="busy" @click="reading=!reading">{{ reading ? '收起阅读界面' : '进入个人阅读' }}</button>
        <button id="disable-reader-demo" type="button" class="btn btn-soft" :disabled="busy" @click="change(false)">关闭并撤销个人阅读会话</button>
      </template>
    </div>
    <ReaderDemo v-if="loaded&&enabled&&reading" />
  </section>
</template>
