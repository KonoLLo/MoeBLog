<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { Loader2, Save } from 'lucide-vue-next'
import { api, put } from '@/lib/api'
import { toast } from '@/lib/toast'

const emit = defineEmits<{ unauthorized: [] }>()

const FIELDS = [
  { key: 'site_name', label: '站点名', placeholder: 'MoeBLog' },
  { key: 'site_slogan', label: '一句话介绍', placeholder: '一个人的二次元小站' },
  { key: 'profile_name', label: '昵称', placeholder: 'KLein' },
  { key: 'profile_bio', label: '个性签名', placeholder: '沉默是金' },
  { key: 'avatar_url', label: '头像地址', placeholder: 'https://…（留空用默认头像）' },
]

const SOCIALS = [
  { key: 'social_github', label: 'GitHub', placeholder: 'https://github.com/你的用户名' },
  { key: 'social_bilibili', label: 'bilibili', placeholder: 'https://space.bilibili.com/123456' },
  { key: 'social_twitter', label: 'Twitter / X', placeholder: 'https://x.com/你的用户名' },
  { key: 'social_qq', label: 'QQ', placeholder: 'tencent://message/?uin=123456' },
  { key: 'social_email', label: '邮箱', placeholder: 'mailto:you@example.com' },
]

const ALL = [...FIELDS, ...SOCIALS]

const form = reactive<Record<string, string>>({})
const loading = ref(true)
const saving = ref(false)
const err = ref('')

async function load() {
  loading.value = true
  err.value = ''
  try {
    const cfg = await api<Record<string, string>>('/api/site-config')
    for (const f of ALL) form[f.key] = cfg[f.key] ?? ''
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function save() {
  saving.value = true
  try {
    for (const f of ALL) {
      await put('/api/blog/admin/config/' + f.key, { value: form[f.key] ?? '' })
    }
    toast('已保存，刷新页面就能看到', 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>站点设置</h2>
        <p>改的是侧栏个人卡、关于页和页脚上显示的内容</p>
      </div>
      <div class="adm-tools">
        <button class="btn btn-sm" :disabled="saving" @click="save">
          <Loader2 v-if="saving" class="size-4 animate-spin" />
          <Save v-else class="size-4" />
          保存
        </button>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">基本资料</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-for="f in FIELDS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" maxlength="300" />
          </div>
        </div>
      </section>

      <section class="card p-5">
        <h3 class="h-sec mb-4">社交链接</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-for="f in SOCIALS" :key="f.key" class="field !mb-0">
            <label>{{ f.label }}</label>
            <input v-model="form[f.key]" class="inp" :placeholder="f.placeholder" maxlength="300" />
          </div>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          留空的那个图标不会显示在个人卡上。
        </p>
      </section>
    </template>
  </div>
</template>
