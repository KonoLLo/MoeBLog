<script setup lang="ts">
import { ref } from 'vue'
import { Loader2, Save } from 'lucide-vue-next'
import { post } from '@/lib/api'
import { toast } from '@/lib/toast'

const current = ref('')
const next = ref('')
const again = ref('')
const saving = ref(false)

async function save() {
  if (next.value.length < 4) return toast('新密码至少 4 位', 'err')
  if (next.value !== again.value) return toast('两次输入的新密码不一致', 'err')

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
  <div>
    <div class="adm-head">
      <div>
        <h2>修改密码</h2>
        <p>改完之后存的是加盐哈希，默认密码和 .dev.vars 里的 ADMIN_PASSWORD 都不再生效</p>
      </div>
    </div>

    <section class="card max-w-[460px] p-5">
      <form class="space-y-3" @submit.prevent="save">
        <div class="field !mb-0">
          <label>当前密码</label>
          <input v-model="current" class="inp" type="password" autocomplete="current-password" />
        </div>
        <div class="field !mb-0">
          <label>新密码</label>
          <input v-model="next" class="inp" type="password" autocomplete="new-password" placeholder="至少 4 位" />
        </div>
        <div class="field !mb-0">
          <label>再输一遍新密码</label>
          <input v-model="again" class="inp" type="password" autocomplete="new-password" />
        </div>

        <button class="btn" type="submit" :disabled="saving || !current || !next">
          <Loader2 v-if="saving" class="size-4 animate-spin" />
          <Save v-else class="size-4" />
          保存
        </button>
      </form>
    </section>
  </div>
</template>
