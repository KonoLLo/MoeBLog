<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api, post } from '@/lib/api'
import { toast } from '@/lib/toast'
type Result={domain:string;expiresAt?:string;state:string;newExpiresAt?:string;sourceStatus?:string;statusConfirmed?:boolean}
type Run={month:string;status:string;checked_at:number;results:Result[]}
const emit=defineEmits<{unauthorized:[]}>()
const path='/api/dnshe/admin'
const enabled=ref(false), configured=ref(false), domains=ref(''), busy=ref(false), loading=ref(true), last=ref<Run|null>(null), preview=ref<Result[]|null>(null), error=ref(''), checkError=ref('')
const states:Record<string,string>={eligible:'可以免费续期',too_early:'尚未进入续期窗口',expired_or_near_expiry:'已过期或临近到期，请手动确认',permanent:'永久有效',inactive:'暂停、过期或其他非活动状态，已跳过',unknown:'状态或续期信息待确认，已跳过',missing:'未找到或未授权',renewed:'续期成功',failed:'请求失败，待核实',unexpected_charge:'出现异常扣费，已停止',unconfirmed:'结果不明确，待核实'}
async function load(){
  loading.value=true
  try{const data=await api<{enabled:boolean;configured:boolean;domains:string[];lastRun:Run|null}>(path+'/settings');enabled.value=data.enabled;configured.value=data.configured;domains.value=data.domains.join('\n');last.value=data.lastRun;error.value=''}catch(e:any){if(e?.status===401)emit('unauthorized');else error.value=e.message||'加载失败'}finally{loading.value=false}
}
async function save(){
  busy.value=true
  try{await post(path+'/settings',{enabled:enabled.value,domains:domains.value.split(/[\s,，]+/).filter(Boolean)});toast('设置已保存','ok');preview.value=null;checkError.value='';await load()}catch(e:any){if(e?.status===401)emit('unauthorized');else toast(e.message||'保存失败','err')}finally{busy.value=false}
}
async function check(){
  busy.value=true;checkError.value='';preview.value=null
  try{const data=await post<{results:Result[]}>(path+'/check');preview.value=data.results;toast('检查完成（未执行续期）','ok')}catch(e:any){if(e?.status===401)emit('unauthorized');else {checkError.value=e.message||'检查失败';toast(checkError.value,'err')}}finally{busy.value=false}
}
onMounted(load)
</script>
<template>
  <div>
    <div class="adm-head"><div><h2>DNSHE 域名续期</h2><p>每月 1 日 09:00（UTC+8）检查指定域名，只处理正常免费续期窗口内的域名。</p></div></div>
    <div v-if="loading" class="card empty">加载中…</div>
    <div v-else-if="error" class="card empty">{{ error }} <button class="btn" @click="load">重试</button></div>
    <template v-else>
      <section class="card p-5 mb-4">
        <h3 class="h-sec mb-3">续期设置</h3>
        <p class="text-sm mb-3">密钥状态：{{ configured ? '已配置' : '未配置' }}。请在 Cloudflare Worker 密钥中设置 DNSHE_API_KEY 和 DNSHE_API_SECRET；无需将密钥填写到网页。</p>
        <div class="field"><label>自动续期</label><select v-model="enabled" class="inp"><option :value="false">关闭</option><option :value="true" :disabled="!configured">开启</option></select></div>
        <div class="field"><label>目标域名（每行一个，最多20个）</label><textarea v-model="domains" class="inp" rows="4" placeholder="example.de5.net" /></div>
        <div class="flex flex-wrap gap-2"><button class="btn" :disabled="busy" @click="save">保存设置</button><button class="btn" :disabled="busy || !configured" @click="check">检查已保存域名（不续期）</button></div>
        <p class="text-sm text-faint mt-3">已过期、永久有效、异常状态、临近到期或信息不明的域名自动跳过。续期异常请到 DNSHE 控制台核实。</p>
      </section>
      <section v-if="checkError" class="card p-5 mb-4"><h3 class="h-sec mb-3">检查失败</h3><p role="alert">{{ checkError }}</p></section>
      <section v-if="preview" class="card p-5 mb-4"><h3 class="h-sec mb-3">检查结果</h3><p v-if="!preview.length">尚未保存目标域名。</p><div v-for="row in preview" :key="row.domain" class="py-2"><strong>{{ row.domain }}</strong> · {{ states[row.state] || row.state }}<span v-if="row.expiresAt"> · 到期 {{ row.expiresAt }}</span><span v-if="row.sourceStatus"> · 域名状态：{{ row.statusConfirmed ? '正常' : row.state === 'inactive' ? '非活动' : '待确认' }}（API：{{ row.sourceStatus }}）</span></div></section>
      <section class="card p-5"><h3 class="h-sec mb-3">最近一次自动续期</h3><p v-if="!last">暂无记录</p><template v-else><p>{{ new Date(last.checked_at*1000).toLocaleString() }} · {{ ({running:'执行中或中断',complete:'检查完成',failed:'检查失败',needs_attention:'需要核实'} as Record<string,string>)[last.status] || last.status }}</p><div v-for="row in last.results" :key="row.domain" class="py-2"><strong>{{ row.domain }}</strong> · {{ states[row.state] || row.state }}<span v-if="row.newExpiresAt"> · 新到期 {{ row.newExpiresAt }}</span><span v-if="row.sourceStatus"> · 域名状态：{{ row.statusConfirmed ? '正常' : row.state === 'inactive' ? '非活动' : '待确认' }}（API：{{ row.sourceStatus }}）</span></div></template></section>
    </template>
  </div>
</template>
