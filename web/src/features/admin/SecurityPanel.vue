<script setup lang="ts">
import { ref } from 'vue'
import { Eye, EyeOff, Loader2, LockKeyhole, ShieldCheck } from 'lucide-vue-next'
import { post } from '@/lib/api'
import { toast } from '@/lib/toast'

const current = ref('')
const next = ref('')
const again = ref('')
const saving = ref(false)
const fields = [
  { id: 'current', label: '当前密码', value: current, autocomplete: 'current-password' },
  { id: 'next', label: '新密码', value: next, autocomplete: 'new-password' },
  { id: 'again', label: '确认新密码', value: again, autocomplete: 'new-password' },
]
const visible = ref<Record<string, boolean>>({})

async function save() {
  if (saving.value || !current.value) return
  if (next.value.length < 8) return toast('新密码至少 8 位', 'err')
  if (next.value !== again.value) return toast('两次输入的新密码不一致', 'err')

  visible.value = {}
  saving.value = true
  try {
    await post('/api/auth/password', { current: current.value, next: next.value })
    toast('密码已修改', 'ok')
    current.value = ''
    next.value = ''
    again.value = ''
  } catch (e) {
    toast(e instanceof Error ? e.message : '修改失败', 'err')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="card password-card">
    <header>
      <span class="password-icon"><ShieldCheck class="size-6" /></span>
      <div>
        <h2>修改管理员密码</h2>
        <p>保存后，其他设备需要重新登录。</p>
      </div>
    </header>
    <form @submit.prevent="save">
      <div v-for="f in fields" :key="f.id" class="password-field">
        <label :for="'pw-'+f.id">{{ f.label }}</label>
        <div class="relative">
          <input :id="'pw-'+f.id" v-model="f.value.value" class="inp" :type="visible[f.id] ? 'text' : 'password'"
            :autocomplete="f.autocomplete" :disabled="saving" required
            :placeholder="f.id === 'next' ? '至少 8 位' : f.id === 'again' ? '再次输入新密码' : '输入当前密码'" />
          <button class="ico" type="button" :aria-label="(visible[f.id] ? '隐藏' : '显示') + f.label"
            :disabled="saving" @click="visible[f.id] = !visible[f.id]">
            <EyeOff v-if="visible[f.id]" class="size-[18px]" /><Eye v-else class="size-[18px]" />
          </button>
        </div>
      </div>
      <p v-if="again && next !== again" class="text-err" role="status">两次输入的新密码不一致</p>
      <button class="btn" type="submit" :disabled="saving || !current || !next || !again || next !== again">
        <Loader2 v-if="saving" class="size-4 animate-spin" />
        <LockKeyhole v-else class="size-4" />
        {{ saving ? '保存中…' : '保存新密码' }}
      </button>
    </form>
  </section>
</template>

<style scoped>
.password-card { width: min(100%, 510px); padding: clamp(16px, 3vw, 28px); font-size: 14px }
header { display: flex; gap: 12px; align-items: center; margin-bottom: 24px }
.password-icon { flex: none; display: grid; place-items: center; width: 46px; height: 46px; background: var(--primary-soft); color: var(--primary); border-radius: 14px }
h2 { font-size: 18px; font-weight: 650 }
header p { margin-top: 3px; color: var(--dim); font-size: 13px }
form, .password-field { display: grid; gap: 18px; grid-template-columns: minmax(0, 1fr) }
.password-field { gap: 7px }
label { font-weight: 550 }
.inp { min-height: 46px; padding-right: 48px }
.password-field .ico { position: absolute; right: 2px; inset-block: 0; margin-block: auto }
.btn { margin-top: 4px; min-height: 46px }
</style>
