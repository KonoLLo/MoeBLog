<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { Loader2, RefreshCw, Save } from 'lucide-vue-next'
import { api, post, put } from '@/lib/api'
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
const syncing = ref(false)
const err = ref('')

const coverText = ref('')
const listUrl = ref('')
const live2d = ref(true)

const coverPreview = computed(() =>
  coverText.value
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s)),
)

async function load() {
  loading.value = true
  err.value = ''
  try {
    const [cfg, cover] = await Promise.all([
      api<Record<string, string>>('/api/site-config'),
      api<{ urls: string[] }>('/api/cover-list'),
    ])
    for (const f of ALL) form[f.key] = cfg[f.key] ?? ''
    live2d.value = cfg.live2d_enabled !== 'false'
    coverText.value = (cover.urls || []).join('\n')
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
    await put('/api/blog/admin/config/live2d_enabled', { value: String(live2d.value) })

    // 头图只认 http(s) 地址，其余当没填
    const urls = coverPreview.value
    await put('/api/blog/admin/config/cover_urls', { value: JSON.stringify(urls) })
    coverText.value = urls.join('\n')

    toast('已保存，刷新页面就能看到', 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    saving.value = false
  }
}

/** 从 GitHub 上的 JSON 清单导入头图。整批覆盖，所以同步完要重新读一遍 */
async function syncList() {
  const url = listUrl.value.trim()
  if (!url) return toast('先填清单地址', 'err')

  syncing.value = true
  try {
    const r = await post<{ count: number }>('/api/img/cover-sync', { url })
    const cover = await api<{ urls: string[] }>('/api/cover-list')
    coverText.value = (cover.urls || []).join('\n')
    listUrl.value = ''
    toast(`已同步 ${r.count} 张，记得点保存`, 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '同步失败', 'err')
  } finally {
    syncing.value = false
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>站点设置</h2>
        <p>侧栏个人卡、关于页、页脚和首页头图显示的内容</p>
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

      <section class="card mb-4 p-5">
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

      <section class="card mb-4 p-5">
        <h3 class="h-sec mb-4">首页头图</h3>
        <div class="field">
          <label>图片地址，一行一个</label>
          <textarea
            v-model="coverText"
            class="ta !min-h-[180px]"
            placeholder="https://example.com/banner-1.jpg&#10;https://example.com/banner-2.jpg"
          ></textarea>
        </div>
        <p class="mt-2 text-[12px] leading-relaxed text-faint">
          留空则用默认的渐变底；多于一张时轮播，间隔 6.5 秒。图片建议 16:9 或更宽的横图。
        </p>

        <div v-if="coverPreview.length" class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <img
            v-for="(u, i) in coverPreview"
            :key="i"
            :src="u"
            alt=""
            referrerpolicy="no-referrer"
            class="aspect-video w-full rounded-md border border-line object-cover"
          />
        </div>

        <div class="mt-5 border-t border-line pt-4">
          <div class="field">
            <label>从 GitHub 清单同步（会覆盖上面的地址）</label>
            <div class="flex flex-col gap-2 sm:flex-row">
              <input
                v-model="listUrl"
                class="inp flex-1"
                placeholder="https://raw.githubusercontent.com/…/list.json"
              />
              <button class="btn btn-sm shrink-0" :disabled="syncing" @click="syncList">
                <Loader2 v-if="syncing" class="size-4 animate-spin" />
                <RefreshCw v-else class="size-4" />
                同步清单
              </button>
            </div>
          </div>
          <p class="mt-2 text-[12px] leading-relaxed text-faint">
            清单支持纯数组、<code>{images:[...]}</code>、按分类分组三种格式。同步后首页随机图
            <code>/api/random-cover</code> 也从这份清单里挑，加图只改 GitHub 仓库、不用重新部署。
          </p>
        </div>
      </section>

      <section class="card p-5">
        <h3 class="h-sec mb-4">外观</h3>
        <div class="kv">
          <span>看板娘</span>
          <button class="sw" :class="{ on: live2d }" @click="live2d = !live2d"><i></i></button>
        </div>
        <p class="mt-2 text-[12px] leading-relaxed text-faint">
          关掉后前台不再加载 Live2D 模型，移动端建议关。
        </p>
      </section>
    </template>
  </div>
</template>
