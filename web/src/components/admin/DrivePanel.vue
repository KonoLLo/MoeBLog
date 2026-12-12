<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Loader2, Plug } from 'lucide-vue-next'
import { api, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'

interface DriveConfig {
  url: string
  urlFromEnv: boolean
  tokenConfigured: boolean
}

const emit = defineEmits<{ unauthorized: [] }>()

const DAPI = '/api/drive/admin'

const cfg = ref<DriveConfig | null>(null)
const url = ref('')
const loading = ref(true)
const err = ref('')
const testing = ref(false)

async function load() {
  loading.value = true
  err.value = ''
  try {
    cfg.value = await api<DriveConfig>(DAPI + '/config')
    url.value = cfg.value.url || ''
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function save() {
  try {
    const r = await put<{ note?: string }>(DAPI + '/config', { url: url.value })
    toast(r.note || '已保存', 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  }
}

async function test() {
  testing.value = true
  try {
    const r = await post<{ ok: boolean; count?: number; latency?: number; error?: string }>(DAPI + '/test')
    toast(r.ok ? `连接正常，根目录 ${r.count} 项，${r.latency}ms` : `连不上：${r.error}`, r.ok ? 'ok' : 'err')
  } catch (e) {
    toast(e instanceof Error ? e.message : '测试失败', 'err')
  } finally {
    testing.value = false
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>网盘</h2>
        <p>本站通过接口读取 OpenList 的挂载列表，账号凭证由 OpenList 保管</p>
      </div>
      <div class="adm-tools">
        <button class="btn btn-ghost btn-sm" :disabled="testing" @click="test">
          <Loader2 v-if="testing" class="size-4 animate-spin" />
          <Plug v-else class="size-4" />
          测试连接
        </button>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else-if="cfg">
      <div class="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section class="card p-5">
          <h3 class="h-sec mb-4">OpenList 连接</h3>
          <div class="field">
            <label>服务地址</label>
            <input v-model="url" class="inp" placeholder="http://127.0.0.1:8788" />
          </div>
          <div class="flex items-center gap-3">
            <button class="btn btn-sm" @click="save">保存地址</button>
            <span class="text-[12.5px] text-faint">
              {{ cfg.urlFromEnv ? '地址来自环境变量，保存后会覆盖为后台值' : '' }}
            </span>
          </div>

          <div class="kv mt-4">
            <span>访问令牌</span>
            <span class="chip" :class="cfg.tokenConfigured ? 'text-ok' : 'text-warn'">
              {{ cfg.tokenConfigured ? '已配置' : '未配置' }}
            </span>
          </div>
          <p class="mt-2 text-[12px] leading-relaxed text-faint">
            令牌只走环境变量，不在后台填、不进数据库。本地写在 .dev.vars，上线用
            <code>wrangler secret put OPENLIST_TOKEN</code>。
          </p>
        </section>

        <section class="card p-5">
          <h3 class="h-sec mb-4">运行方式</h3>
          <div class="kv"><span>目录列表</span><b class="text-[13px] text-dim">读元数据</b></div>
          <div class="kv"><span>文件下载</span><b class="text-[13px] text-dim">302 跳转直链</b></div>
          <div class="kv"><span>文件字节</span><span class="chip text-ok">不经过本站</span></div>
          <div class="kv"><span>直链缓存</span><span class="chip">不缓存（会过期）</span></div>
          <p class="mt-3 text-[12px] leading-relaxed text-faint">
            OpenList 自身必须有管理员密码，不要把它的端口直接暴露到公网。逆向接口的网盘（夸克、百度等）建议用小号。
          </p>
        </section>
      </div>

      <section class="card p-5">
        <h3 class="h-sec mb-3">本地怎么起 OpenList</h3>
        <div class="codebox">git clone https://github.com/OpenListTeam/OpenList-Worker
cd OpenList-Worker && npm i
npx wrangler dev --port 8788

# 然后在 MoeBLog 的 .dev.vars 里写：
OPENLIST_URL=http://127.0.0.1:8788
OPENLIST_TOKEN=你的令牌</div>
        <p class="mt-3 text-[12px] text-faint">
          网盘账号（夸克、百度、S3、WebDAV）在 OpenList 自己的后台里挂载，MoeBLog 不碰凭证。
        </p>
      </section>
    </template>
  </div>
</template>
