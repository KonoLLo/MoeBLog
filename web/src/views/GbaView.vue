<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Cpu, Loader2, Upload, X } from 'lucide-vue-next'
import PageHeading from '@/components/PageHeading.vue'
import { gameActive } from '@/lib/immersive'
import { downloadResource } from '@/features/games/moeRom'
import RomLibrary from '@/features/games/RomLibrary.vue'
import { accepts, extension, gameCore, platforms, romPath, type Game, type Platform } from '@/features/games/platforms'
import { publicAssetUrls } from '@/lib/assets'
import { useSiteConfig } from '@/lib/siteConfig'
import { siteFont } from '@shared/appearance'

const route = useRoute()
const router = useRouter()
const config = useSiteConfig()
const system = computed(() => platforms.find(p => p.id === route.query.system))
const accept = computed(() => [...new Set([...(system.value?.formats || []),'zip','7z'])].map(ext => '.' + ext).join(','))
const frame = ref<HTMLIFrameElement>()
const romName = ref('')
const bios = ref<File>()
const ready = ref(false)
const error = ref('')
const loading = ref(false)
const progress = ref<number>()
let request: AbortController | undefined
let timer: number | undefined
let channel: BroadcastChannel | undefined
let libraryY = 0
type Payload = { type:'rom'; file:File; core:string; title:string; bios?: File }
let pending: Payload | undefined

function select(p?: Platform) {
  void router.push({name:'gba', query:p ? { system:p.id } : {}})
}
function reset() {
  channel?.postMessage({ type:'error', message:'已取消加载，请关闭本页。' })
  request?.abort()
  request = undefined
  pending = undefined
  channel?.close()
  channel = undefined
  clearTimeout(timer)
  romName.value = error.value = ''
  gameActive.value = loading.value = ready.value = false
}
watch(system, () => {
  reset()
  bios.value = undefined
  window.scrollTo(0, 0)
})
function back() {
  if (!romName.value) return select()
  reset()
  void nextTick(() => window.scrollTo(0, libraryY))
}
function onMessage(e: MessageEvent) {
  if (e.origin !== location.origin || e.source !== frame.value?.contentWindow) return
  if (e.data?.type === 'gba-exit') back()
}
function sendFile() {
  const frameWindow = frame.value?.contentWindow
  if (!frameWindow || !pending) return
  clearTimeout(timer)
  ready.value = true
  frameWindow.postMessage({ type:'gba-ping', font:siteFont(config.value.site_font) }, location.origin)
  frameWindow.postMessage(pending, location.origin)
  frame.value?.focus({preventScroll:true})
  pending = undefined
}

function pick(e: Event, isBios = false) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !system.value) return
  if (isBios) { bios.value = file; return }
  if (!accepts(system.value, extension(file.name))) {
    error.value = '请选择与当前平台匹配的游戏文件。'
    return
  }
  void play(file)
}

async function download(game: Game, signal: AbortSignal) {
  const urls = publicAssetUrls(romPath(game.path))
  // 默认 CDN 可能拒绝较大的压缩包，最后尝试同一公开仓库的原文件。
  const repo = urls.find(url => url.startsWith('https://cdn.jsdelivr.net/gh/'))
  const raw = repo?.replace(/^https:\/\/cdn\.jsdelivr\.net\/gh\/([\w.-]+\/[\w.-]+)@main\/public\/roms\//,
    'https://raw.githubusercontent.com/$1/main/public/roms/')
  if (raw && !urls.includes(raw)) urls.push(raw)
  for (const url of urls) {
    if (signal.aborted) break
    const attempt = new AbortController()
    const abort = () => attempt.abort()
    signal.addEventListener('abort', abort)
    // 只限制等待响应头的时间，光盘镜像下载可能较久。
    const timeout = window.setTimeout(abort, 20000)
    try {
      const res = await fetch(url, { signal:attempt.signal, credentials:'omit' })
      clearTimeout(timeout)
      if (!res.ok || /text\/html/i.test(res.headers.get('content-type') || '')) continue
      const blob = await res.blob()
      if (!blob.size || (extension(game.file) === 'nes' && await blob.slice(0,4).text() !== 'NES\x1a')) continue
      if (extension(game.file) === 'zip' && await blob.slice(0,4).text() !== 'PK\x03\x04') continue
      return new File([blob], game.file)
    } catch {
      if (signal.aborted) break
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
    }
  }
  throw new Error('游戏文件加载失败，请检查资源 CDN，或选择本地文件。')
}

// 多线程核心在隔离页里运行。点击时立即打开窗口，等它就绪后再传文件，避免上传 ROM。
function openPlayer(signal: AbortSignal) {
  if (!window.isSecureContext || !window.BroadcastChannel || !crypto.randomUUID)
    throw new Error('请使用新版浏览器通过 HTTPS 打开此平台。')
  const id = crypto.randomUUID()
  const port = new BroadcastChannel('moe-emu-' + id)
  channel = port
  const popup = window.open('/gba-frame.html#' + id, '_blank')
  if (!popup) throw new Error('请允许本站打开游戏窗口，再试一次。')
  return new Promise<void>((resolve, reject) => {
    timer = window.setTimeout(() => reject(new Error('独立游戏页加载超时，请重试。')), 20000)
    signal.addEventListener('abort', () => reject(new Error('已取消')), {once:true})
    port.onmessage = e => {
      if (e.data === 'cancel') { reset(); return }
      if (e.data !== 'ready') return
      clearTimeout(timer)
      resolve()
    }
  })
}

async function play(game: Game | File) {
  const p = system.value
  if (!p || loading.value) return
  error.value = ''
  const ctrl = new AbortController()
  request = ctrl
  libraryY = window.scrollY
  loading.value = true
  progress.value = undefined
  try {
    const player = p.threaded ? openPlayer(ctrl.signal) : undefined
    const remote = game instanceof File ? undefined : game.remote
    if (remote) progress.value = 0
    const selectedBios = bios.value
    if (!p.threaded) {
      gameActive.value = true
      romName.value = game instanceof File ? game.name : game.title
      await nextTick()
      if (ctrl.signal.aborted) return
      window.scrollTo(0, 0)
    }
    const [file, firmware] = await Promise.all([
      game instanceof File ? game : remote
        ? downloadResource(remote, game.file, ctrl.signal, percent => {
            if (ctrl.signal.aborted) return
            progress.value = percent
            channel?.postMessage({type:'progress', percent})
          })
        : download(game, ctrl.signal),
      selectedBios || (remote?.bios ? downloadResource(remote.bios, 'neogeo.zip', ctrl.signal) : undefined),
      player,
    ])
    if (ctrl.signal.aborted) return
    const core = game instanceof File ? gameCore(p, game.name) : game.core
    const payload: Payload = { type:'rom', file, core, title:game instanceof File ? game.name : game.title, bios:firmware }
    if (p.threaded) {
      channel?.postMessage(payload)
      return
    }
    pending = payload
    timer = window.setTimeout(() => { if (!ready.value) error.value = '模拟器未能加载，请返回游戏库重试。' }, 15000)
  } catch (e) {
    if (ctrl.signal.aborted) return
    error.value = e instanceof Error ? e.message : '游戏加载失败'
    channel?.postMessage({type:'error', message:error.value})
    clearTimeout(timer)
    ctrl.abort()
  } finally {
    if (request === ctrl) {
      channel?.close()
      channel = undefined
      loading.value = false
    }
  }
}
onMounted(() => window.addEventListener('message', onMessage))
onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  reset()
})
</script>

<template>
  <section class="emu paper-page" :class="{ chooser:!system }">
    <header v-if="!romName" class="paper-toolbar mb-4">
      <PageHeading v-if="!system" section="gba" note="选择一台游戏机，进入游戏库" />
      <div v-else class="heading">
        <button class="ico" aria-label="返回模拟器" @click="back"><ArrowLeft :size="21" /></button>
        <h1 class="h-sec truncate">{{ system.label + ' 游戏库' }}</h1>
      </div>
      <div v-if="system" class="emu-tools">
        <button v-if="loading" class="btn btn-soft" @click="reset()"><X class="size-4" />取消加载</button>
        <template v-else>
          <button v-if="bios" class="btn btn-soft" @click="bios = undefined"><X :size="16" />移除 BIOS</button>
          <label v-else-if="system.bios" class="btn btn-soft cursor-pointer"><Cpu :size="16" />选择 BIOS<input type="file" class="sr-only" @change="pick($event,true)" /></label>
          <label class="btn cursor-pointer"><Upload class="size-4" />选择游戏文件
            <input id="rom-file" type="file" :accept="accept" class="sr-only" @change="pick($event)" />
          </label>
        </template>
      </div>
    </header>
    <p v-if="error && !romName" class="mb-3 text-sm text-red-600" role="alert">{{ error }}</p>
    <div v-show="!romName">
      <RomLibrary :system="system" @select="select" @play="play" />
      <div v-if="system" class="instructions">
        <p>{{ system.name }} · {{ accept.replaceAll(',', ' / ') }}</p>
        <p v-if="system.bios">{{ bios ? '已选择 ' + bios.name : '部分游戏需要匹配的 BIOS，可从本机选择。' }}</p>
        <p v-if="system.threaded">在独立窗口启动，需要支持多线程的浏览器。大文件建议从本机选择。</p>
        <p v-if="system.id === 'arcade'">按 2 投币，按 1 开始。请保留原文件名。部分旧版游戏包可能不兼容，Neo Geo 可手动选择配套的 neogeo.zip。</p>
      </div>
    </div>
    <div v-if="romName && system" class="stage">
      <div v-if="error" class="veil" role="alert">{{ error }}<button class="btn" @click="back">返回游戏库</button></div>
      <div v-else-if="loading" class="veil">
        <span>正在加载游戏<template v-if="progress !== undefined"> · {{ progress }}%</template></span>
        <button class="btn" @click="back">取消加载</button>
        <progress aria-label="游戏加载进度" :value="progress" max="100" />
      </div>
      <template v-else>
        <iframe allowfullscreen ref="frame" src="/gba-frame.html" @load="sendFile" title="模拟器" class="block h-full w-full border-0"></iframe>
        <div v-if="!ready" class="veil"><Loader2 class="size-5 animate-spin" />加载模拟器…</div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.emu.chooser { max-width:1120px; margin-inline:auto }
.heading,.emu-tools { display:flex; align-items:center; gap:8px; min-width:0 }
.heading { flex:1; max-width:100% }
.emu-tools { flex-wrap:wrap }
.emu-tools label:focus-within { outline: 2px solid var(--primary); outline-offset: 3px; }
.instructions { margin-top: 18px; padding: 14px 18px; border-left: 4px solid var(--primary-line); background: var(--surface); border-radius: 4px 14px 14px 4px; font-size: 14px; line-height: 1.8; color: var(--dim); }
@media(max-width: 540px) { .emu-tools { width: 100%; } .emu-tools label { flex:1; } }
.stage {
  position:fixed; inset:0; height:100dvh; z-index:1100;
  background:#0d0f14; overflow:hidden;
}
.veil {
  flex-direction: column;
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 20px;
  background: var(--surface-2);
  color: var(--dim);
  font-size: 14px;
  text-align: center;
}
.veil progress { width:min(75%,320px); height:10px; accent-color:var(--primary); }

</style>
