<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { computed, onMounted, reactive, ref } from 'vue'
import { Copy, Images, Loader2, Save, Trash2, Upload, X } from 'lucide-vue-next'
import { api, del, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'
import SelectMenu from '@/components/SelectMenu.vue'

interface ImgConfig {
  configured: boolean
  backend: string | null
  available: string[]
  config: {
    backend: string
    webdavUrl: string
    webdavUser: string
    publicBase: string
    tgChat: string
    /** 密码和 token 不回传，只说有没有配过 */
    webdavPass: boolean
    tgToken: boolean
  }
}
interface ImgRow {
  id: number
  name: string
  url: string
}

const emit = defineEmits<{ unauthorized: [] }>()

const cfg = ref<ImgConfig | null>(null)
const images = ref<ImgRow[]>([])
const loading = ref(true)
const err = ref('')
const uploading = ref(false)
const upMsg = ref('')

const form = reactive({
  backend: 'webdav',
  webdavUrl: '',
  webdavUser: '',
  webdavPass: '',
  publicBase: '',
  tgToken: '',
  tgChat: '',
})
const saving = ref(false)

const BACKENDS = [
  { value: 'webdav', label: 'WebDAV' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'r2', label: 'R2' },
]

async function load() {
  loading.value = true
  err.value = ''
  try {
    const [c, l] = await Promise.all([
      api<ImgConfig>('/api/img/config'),
      api<{ images: ImgRow[] }>('/api/img/list'),
    ])
    cfg.value = c
    images.value = l.images

    form.backend = c.config.backend || 'webdav'
    form.webdavUrl = c.config.webdavUrl
    form.webdavUser = c.config.webdavUser
    form.publicBase = c.config.publicBase
    form.tgChat = c.config.tgChat
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function saveConfig() {
  saving.value = true
  try {
    await put('/api/img/config', { ...form })
    toast('图床配置已保存', 'ok')
    // 密码和 token 存的是脱敏值，保存后清空输入框
    form.webdavPass = ''
    form.tgToken = ''
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    saving.value = false
  }
}

async function upload(file: File | undefined) {
  if (!file) return
  uploading.value = true
  upMsg.value = '上传中…'
  try {
    const fd = new FormData()
    fd.append('file', file)
    const r = await fetch('/api/img/upload', { method: 'POST', body: fd })
    const d = await r.json()
    if (!r.ok) throw new Error(d.error || '上传失败')
    upMsg.value = ''
    toast('上传成功', 'ok')
    await load()
  } catch (e) {
    const msg = e instanceof Error ? e.message : '上传失败'
    upMsg.value = msg
    toast(msg, 'err')
  } finally {
    uploading.value = false
  }
}

function onDrop(e: DragEvent) {
  e.preventDefault()
  upload(e.dataTransfer?.files?.[0])
}

async function remove(id: number) {
  if (!(await confirmDialog({ title: '删除图片', text: '确定删除这张图片？外链会随之失效。', okText: '删除', danger: true }))) return
  try {
    await del('/api/img/' + id)
    toast('已删除', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

/* ---------- 相册：前台「相册」页读的就是这张映射表 ---------- */

interface AlbumRow {
  id: number
  name: string
  image_id: number
  url: string | null
}

const albums = ref<AlbumRow[]>([])
/** 点了哪张图的「加入相册」，非空时在列表上方展开一条归类输入栏 */
const picking = ref(0)
const albumName = ref('')
const albumBusy = ref(false)

const albumNames = computed(() => [...new Set(albums.value.map((a) => a.name))])
const albumCount = (name: string) => albums.value.filter((a) => a.name === name).length

async function loadAlbums() {
  try {
    const d = await api<{ items: AlbumRow[] }>('/api/extra/admin/albums')
    albums.value = d.items || []
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    /* 相册读不到不影响图床本身，前台顶多是空列表 */
  }
}

async function addToAlbum() {
  const name = albumName.value.trim().slice(0, 24)
  if (!name || !picking.value) return
  albumBusy.value = true
  try {
    await post('/api/extra/admin/albums', { name, imageId: picking.value })
    toast('已加入「' + name + '」', 'ok')
    picking.value = 0
    albumName.value = ''
    await loadAlbums()
  } catch (e) {
    toast(e instanceof Error ? e.message : '归类失败', 'err')
  } finally {
    albumBusy.value = false
  }
}

async function dropAlbum(name: string) {
  const n = albumCount(name)
  if (!(await confirmDialog({ title: '删除相册', text: `「${name}」里的 ${n} 条归类会一起删掉，图片本身还在图床里。`, okText: '删除相册', danger: true }))) return
  try {
    await del('/api/extra/admin/albums?name=' + encodeURIComponent(name))
    toast('相册已删除', 'ok')
    await loadAlbums()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

async function removeFromAlbum(row: AlbumRow) {
  if (
    !(await confirmDialog({
      title: '移出相册',
      text: `把这张图从「${row.name}」移出？图片本身还在图床里。`,
      okText: '移出',
      danger: true,
    }))
  )
    return
  try {
    await del('/api/extra/admin/albums/' + row.id)
    toast('已移出', 'ok')
    await loadAlbums()
  } catch (e) {
    toast(e instanceof Error ? e.message : '移除失败', 'err')
  }
}

/** 库里存的是站内相对路径，复制出去当外链必须补上域名，否则贴到别处就是废的 */
async function copy(url: string) {
  const abs = /^https?:\/\//i.test(url) ? url : new URL(url, location.origin).href
  try {
    await navigator.clipboard.writeText(abs)
    toast('外链已复制', 'ok')
  } catch {
    toast('复制失败，浏览器没给剪贴板权限', 'err')
  }
}

onMounted(() => { load(); loadAlbums() })
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>图床</h2>
        <p>文件存在外部后端，这里只管元数据</p>
      </div>
      <div class="adm-tools">
        <span v-if="cfg" class="chip" :class="cfg.configured ? 'text-ok' : 'text-warn'">
          {{ cfg.configured ? '后端：' + cfg.backend : '未配置后端' }}
        </span>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else-if="cfg">
      <!-- 后端配置：存数据库，不用改环境变量 -->
      <section class="card mb-4 p-5">
        <div class="mb-4 flex flex-wrap items-center gap-3">
          <h3 class="h-sec">图床后端</h3>
          <span class="chip" :class="cfg.configured ? 'text-ok' : 'text-warn'">
            {{ cfg.configured ? '当前：' + cfg.backend : '还没配好' }}
          </span>
          <button class="btn btn-sm ml-auto" :disabled="saving" @click="saveConfig">
            <Loader2 v-if="saving" class="size-4 animate-spin" />
            <Save v-else class="size-4" />
            保存
          </button>
        </div>

        <div class="field">
          <label>用哪个后端</label>
          <SelectMenu v-model="form.backend" block :options="BACKENDS" />
        </div>

        <div v-if="form.backend === 'webdav'" class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div class="field !mb-0">
            <label>WebDAV 地址</label>
            <input v-model="form.webdavUrl" class="inp" placeholder="https://dav.example.com/图床" />
          </div>
          <div class="field !mb-0">
            <label>对外访问地址（可空，默认同上）</label>
            <input v-model="form.publicBase" class="inp" placeholder="https://img.example.com" />
          </div>
          <div class="field !mb-0">
            <label>用户名</label>
            <input v-model="form.webdavUser" class="inp" autocomplete="off" />
          </div>
          <div class="field !mb-0">
            <label>密码{{ cfg.config.webdavPass ? '（已配过，留空不改）' : '' }}</label>
            <input v-model="form.webdavPass" class="inp" type="password" autocomplete="new-password" />
          </div>
        </div>

        <div v-else-if="form.backend === 'telegram'" class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div class="field !mb-0">
            <label>Bot Token{{ cfg.config.tgToken ? '（已配过，留空不改）' : '' }}</label>
            <input
              v-model="form.tgToken"
              class="inp"
              type="password"
              autocomplete="new-password"
              placeholder="123456:ABC-DEF..."
            />
          </div>
          <div class="field !mb-0">
            <label>频道或群组 ID</label>
            <input v-model="form.tgChat" class="inp" placeholder="-1001234567890" />
          </div>
        </div>

        <p v-else class="text-[12.5px] leading-relaxed text-faint">
          R2 要先在 wrangler.toml 里取消绑定那三行的注释并重新部署。只用 WebDAV 或 Telegram 的话不用管它。
        </p>

        <p class="mt-3 border-t border-line pt-3 text-[12px] leading-relaxed text-faint">
          可用后端：{{ cfg.available.join('、') }}。R2 是唯一超额会真扣钱的产品。
          首页头图和随机图清单已经移到「站点设置」里，那边是唯一的写入口。
        </p>
      </section>

      <div class="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section class="card p-5">
          <h3 class="h-sec mb-4">上传</h3>
          <label
            class="drop"
            @dragover.prevent
            @drop="onDrop"
          >
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              class="hidden"
              @change="(e) => upload((e.target as HTMLInputElement).files?.[0])"
            />
            <Upload class="mb-2 size-6 text-primary" />
            <div class="text-[14.5px] font-semibold">点击选择图片，或拖到这里</div>
            <div class="mt-1 text-[12px] text-faint">JPG / PNG / WebP / GIF，单张不超过 10 MB</div>
          </label>
          <p v-if="upMsg || uploading" class="mt-3 text-[12.5px] text-faint">{{ upMsg }}</p>
        </section>
      </div>

      <section class="card p-5">
        <div class="mb-4 flex items-center justify-between">
          <h3 class="h-sec">图片库</h3>
          <span class="text-[12.5px] text-faint">{{ images.length }} 张</span>
        </div>

        <div
          v-if="picking"
          class="mb-3 flex flex-wrap items-center gap-2 rounded-[var(--r-s)] bg-primary-soft px-3 py-2.5"
        >
          <span class="text-[12.5px] font-semibold text-primary-deep">把这张图加入相册：</span>
          <input
            v-model="albumName"
            class="inp w-44"
            list="album-names"
            placeholder="已有相册名，或新名字"
            @keyup.enter="addToAlbum"
          />
          <datalist id="album-names">
            <option v-for="n in albumNames" :key="n" :value="n"></option>
          </datalist>
          <button class="btn btn-sm" :disabled="albumBusy || !albumName.trim()" @click="addToAlbum">加入</button>
          <button class="btn btn-ghost btn-sm" @click="picking = 0"><X class="size-3.5" />取消</button>
        </div>

        <div v-if="!images.length" class="empty">还没有图片</div>
        <div v-else class="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          <div
            v-for="im in images"
            :key="im.id"
            class="group relative overflow-hidden rounded-md border border-line bg-surface-2"
          >
            <img :src="im.url" :alt="im.name" loading="lazy" referrerpolicy="no-referrer" class="aspect-square w-full object-cover" />
            <div class="ops absolute inset-x-0 bottom-0 flex gap-1 bg-gradient-to-t from-black/70 to-transparent p-2">
              <button class="flex-1 rounded-[var(--r-s)] bg-white/20 py-1 text-[11.5px] font-semibold text-white backdrop-blur-sm hover:bg-white/30" title="复制外链" @click="copy(im.url)">
                <Copy class="mx-auto size-3.5" />
              </button>
              <button class="flex-1 rounded-[var(--r-s)] bg-white/20 py-1 text-[11.5px] font-semibold text-white backdrop-blur-sm hover:bg-white/30" title="加入相册" @click="picking = picking === im.id ? 0 : im.id">
                <Images class="mx-auto size-3.5" />
              </button>
              <button class="flex-1 rounded-[var(--r-s)] bg-err py-1 text-[11.5px] font-semibold text-[var(--on-status)] hover:bg-err" @click="remove(im.id)">
                <Trash2 class="mx-auto size-3.5" />
              </button>
            </div>
          </div>
        </div>
      </section>
      <section class="card mt-4 p-5">
        <div class="mb-4 flex items-center justify-between">
          <h3 class="h-sec">相册</h3>
          <span class="text-[12.5px] text-faint">{{ albumNames.length }} 个 · {{ albums.length }} 张</span>
        </div>

        <div v-if="!albums.length" class="empty !py-8">
          还没有相册。在上面的图片库里点某张图的
          <Images class="mx-0.5 inline size-3.5 align-[-2px]" />
          就能把它归进相册，前台「相册」页按相册名分组显示。
        </div>

        <div v-else class="space-y-4">
          <div v-for="n in albumNames" :key="n">
            <div class="mb-2 flex items-center gap-2">
              <span class="text-[13.5px] font-bold">{{ n }}</span>
              <span class="text-[12px] text-faint">{{ albumCount(n) }} 张</span>
              <button class="btn btn-ghost btn-sm ml-auto text-err" @click="dropAlbum(n)">
                <Trash2 class="size-3.5" />删除相册
              </button>
            </div>
            <div class="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-8">
              <div
                v-for="a in albums.filter((x) => x.name === n)"
                :key="a.id"
                class="group relative aspect-square overflow-hidden rounded-md border border-line bg-surface-2"
              >
                <img
                  v-if="a.url"
                  :src="a.url"
                  :alt="n"
                  loading="lazy"
                  referrerpolicy="no-referrer"
                  class="h-full w-full object-cover"
                />
                <div v-else class="grid h-full place-items-center text-[11px] text-faint">图已删</div>
                <button
                  class="ops absolute inset-x-0 bottom-0 bg-err py-1 text-[11.5px] font-semibold text-[var(--on-status)]"
                  @click="removeFromAlbum(a)"
                >
                  移出
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.drop {
  display: grid;
  place-items: center;
  padding: 34px 20px;
  border: 1.5px dashed var(--line-2);
  border-radius: var(--r);
  background: var(--surface-2);
  text-align: center;
  cursor: pointer;
  transition: border-color 0.2s ease, background 0.2s ease;
}
.drop:hover {
  border-color: var(--primary);
  background: var(--primary-soft);
}

/* 操作条平时藏着、鼠标移上去才出来；触屏没有 hover，必须常显，否则等于没有入口 */
.ops {
  opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-out);
}
.group:hover .ops {
  opacity: 1;
}
@media (hover: none) {
  .ops {
    opacity: 1;
  }
}
</style>
