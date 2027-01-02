<script setup lang="ts">
import SectionArt from '@/components/SectionArt.vue'
import PageHeading from '@/components/PageHeading.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { Gamepad2, Loader2, Maximize2, Minimize2, Play, Search, Upload, X } from 'lucide-vue-next'
import HandheldPad from '@/features/games/HandheldPad.vue'
import { listPublicAssets, publicAssetUrl } from '@/lib/assets'
import { loadSiteConfig } from '@/lib/siteConfig'
import { siteFont } from '@shared/appearance'

const frame = ref<HTMLIFrameElement>()
const ready = ref(false)
const failed = ref(false)
const romName = ref('')
const accept = '.gba,.gb,.gbc,.nes,.sfc,.smc,.zip,.bin'
const extensions = new Set(accept.split(','))
const library = listPublicAssets('roms')
  .filter(path => extensions.has(path.slice(path.lastIndexOf('.')).toLowerCase()))
  .map(path => {
    const file = path.split('/').pop()!
    const dot = file.lastIndexOf('.')
    return { path, file, title: file.slice(0, dot), format: file.slice(dot + 1).toUpperCase() }
  })
  .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }))
type Game = typeof library[number]
const query = ref('')
const matches = computed(() => {
  const keyword = query.value.toLowerCase().trim()
  return library.filter(game => game.path.toLowerCase().includes(keyword))
})
const loading = ref('')
const activePath = ref('')
const error = ref('')
const machine = ref<HTMLElement>()
const expanded = ref(false)
const running = ref(false)
let request: AbortController | undefined
let timer: number | undefined
let pendingRom: File | undefined
const frameVersion = ref(0)

/** gba-frame.html 起来后会 postMessage 一条 gba-ready；它一直没来就说明页面没加载出来 */
function onMessage(e: MessageEvent) {
  if (e.origin !== window.location.origin || e.source !== frame.value?.contentWindow) return
  if (e.data?.type === 'gba-started') {
    running.value = true
    return
  }
  if (e.data?.type !== 'gba-ready') return
  ready.value = true
  failed.value = false
  clearTimeout(timer)
  if (pendingRom) {
    frame.value?.contentWindow?.postMessage({ type: 'rom', file: pendingRom }, window.location.origin)
    pendingRom = undefined
  }
}

async function pingFrame() {
  const config = await loadSiteConfig()
  frame.value?.contentWindow?.postMessage({ type: 'gba-ping', font: siteFont(config.site_font) }, window.location.origin)
}

function waitForFrame() {
  clearTimeout(timer)
  timer = window.setTimeout(() => { if (!ready.value) failed.value = true }, 15000)
}

function pickRom(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!extensions.has(file.name.slice(file.name.lastIndexOf('.')).toLowerCase())) {
    error.value = '暂不支持这种游戏文件，请重新选择。'
    return
  }
  start(file)
}

function start(file: File, path = '') {
  request?.abort()
  loading.value = error.value = ''
  activePath.value = path
  romName.value = file.name
  running.value = false
  // 仓库文件与本地文件共用同一入口，切换时释放旧核心和 Blob URL。
  pendingRom = file
  ready.value = false
  failed.value = false
  frameVersion.value++
  waitForFrame()
  void nextTick(() => machine.value?.scrollIntoView({ block: 'nearest' }))
}

async function loadGame(game: Game) {
  if (loading.value === game.path) return
  request?.abort()
  const ctrl = new AbortController()
  request = ctrl
  loading.value = game.path
  error.value = ''
  const path = '/roms/' + game.path.split('/').map(encodeURIComponent).join('/')
  // 仓库 CDN 未同步、不允许跨域或返回错误页面时，改用同站静态文件。
  for (const url of new Set([publicAssetUrl(path), path])) {
    const attempt = new AbortController()
    const timeout = window.setTimeout(() => attempt.abort(), url === path ? 30000 : 8000)
    const cancel = () => attempt.abort()
    ctrl.signal.addEventListener('abort', cancel)
    try {
      const response = await fetch(url, { signal: attempt.signal, credentials: 'omit' })
      if (!response.ok || /text\/html/i.test(response.headers.get('content-type') || '')) continue
      const blob = await response.blob()
      if (!blob.size) continue
      if (game.format === 'NES' && await blob.slice(0, 4).text() !== 'NES\x1a') continue
      if (!ctrl.signal.aborted) start(new File([blob], game.file), game.path)
      return
    } catch {
      if (ctrl.signal.aborted) return
    } finally {
      clearTimeout(timeout)
      ctrl.signal.removeEventListener('abort', cancel)
    }
  }
  if (!ctrl.signal.aborted) {
    loading.value = ''
    error.value = '《' + game.title + '》加载失败，请重新点选或选择本地文件。'
  }
}

function padInput(buttons: number[]) {
  frame.value?.contentWindow?.postMessage({ type: 'gba-pad', buttons }, location.origin)
}

async function fullscreen() {
  if (document.fullscreenElement) await document.exitFullscreen()
  else if (expanded.value) expanded.value = false
  else {
    try { await machine.value?.requestFullscreen() }
    catch { expanded.value = true }
  }
  frame.value?.focus()
}

onMounted(() => {
  window.addEventListener('message', onMessage)
  if (!library.length) waitForFrame()
})

onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  clearTimeout(timer)
  request?.abort()
  pendingRom = undefined
})
</script>

<template>
  <section class="emu paper-page">
    <header class="paper-toolbar mb-4">
      <PageHeading section="gba" :note="library.length ? '共 ' + library.length + ' 款游戏' : '游戏文件只在本机读取'" />
      <div class="emu-tools">
        <label class="btn cursor-pointer">
          <Upload class="size-4" />选择游戏文件
          <input
            id="rom-file"
            type="file"
            :accept="accept"
            class="sr-only"
            @change="pickRom"
          />
        </label>
        <button v-if="romName" class="btn btn-soft" @click="fullscreen"><Maximize2 class="size-4" />全屏</button>
      </div>
    </header>

    <div v-if="romName || !library.length" ref="machine" class="machine" :class="{ expanded, playing: romName }">
      <button class="exit-full" aria-label="退出全屏" @click="fullscreen"><Minimize2 :size="20" /></button>
      <div class="stage">
        <iframe :key="frameVersion" ref="frame" src="/gba-frame.html" @load="pingFrame" title="模拟器" class="block h-full w-full border-0"></iframe>
        <div v-if="failed" class="veil">模拟器页面没有加载出来，检查网络后刷新重试</div>
        <div v-else-if="!ready" class="veil"><Loader2 class="size-5 animate-spin" />加载模拟器…</div>
        <label v-else-if="!romName" for="rom-file" class="veil empty-screen">
          <SectionArt section="gba" />
          选择本机游戏文件开始
        </label>
      </div>
      <HandheldPad v-if="romName" :key="frameVersion" :name="romName" :ready="running" @input="padInput" />
    </div>

    <p v-if="romName" class="mt-3 text-sm text-dim" role="status">当前游戏 · {{ romName }}</p>
    <p v-if="error" role="alert" class="mt-3 text-sm">{{ error }}</p>
    <section v-if="library.length" class="library" aria-label="游戏库">
      <div class="paper-header mb-3">
        <h2 class="h-sec flex items-center gap-2"><Gamepad2 :size="20" />游戏库</h2>
        <div class="paper-search mt-3">
          <Search class="pointer-events-none absolute left-4 size-4 text-dim" />
          <input v-model="query" class="inp !pl-10" aria-label="搜索游戏" placeholder="搜索游戏…" />
          <button v-if="query" class="ico" aria-label="清空搜索" @click="query = ''"><X :size="16" /></button>
        </div>
      </div>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        <button v-for="game in matches" :key="game.path" class="rom" :title="game.path"
          :aria-current="activePath === game.path" :aria-busy="loading === game.path" @click="loadGame(game)">
          <Loader2 v-if="loading === game.path" class="size-4 animate-spin" />
          <Play v-else :size="15" />
          <span>{{ game.title }}</span>
          <small>{{ game.format }}</small>
        </button>
      </div>
      <p v-if="!matches.length" class="empty">没有匹配的游戏</p>
    </section>

    <div class="instructions">
      <p>支持掌机、家用机、街机等平台。首次启动需要联网加载模拟器。</p>
      <p class="keyboard">移动 WASD　动作 J K L U I O　开始 1　选择 2</p>
      <p class="keyboard">红白机用 J、K 控制 B、A，L 同时按下两键。U、I、O 对应连发。</p>
      <p class="touch-help">按住方向键可滑动换向，B+、A+ 为连发键。</p>
      <p>切换游戏前请先存档。</p>
    </div>
  </section>
</template>

<style scoped>
/* 画面是 3:2，宽度要同时受视口高度约束，不然一屏放不下 */
.emu {
  max-width: clamp(min(100%, 480px), calc((100dvh - 210px) * 1.5), 960px);
  margin-inline: auto;
}

.emu-tools { display:flex; gap:8px; flex-wrap:wrap; }
.library { margin-top: 20px; }
.rom {
  display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 54px; padding: 9px 12px;
  text-align: left; background: var(--surface); border: 1px solid var(--line);
  border-radius: 12px; box-shadow: var(--sh-card); font-size: 15px; font-weight: 600;
}
.rom span { line-height: 1.4; }
.rom svg { color: var(--primary); flex: none; }
.rom small { margin-left: auto; color: var(--dim); font: 11px ui-monospace,monospace; }
.rom[aria-current=true], .rom:focus-visible { background: var(--primary-soft); border-color: var(--primary); }
.rom[aria-current=true] svg { fill: currentColor; }
@media (hover:hover) { .rom:hover { border-color: var(--primary); color: var(--primary-deep); } }
@media (max-width: 480px) { .rom small { display: none; } }
.machine { position: relative; scroll-margin-top: 88px; }
.exit-full { display:none; }
.touch-help { display:none; }
.machine:is(:fullscreen,.expanded) {
  position: fixed; inset: 0; z-index: 1100; display:flex; flex-direction:column;
  justify-content:center; align-items:center; background:#111720;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
}
.machine:is(:fullscreen,.expanded) .stage { flex: 1; min-height:0; width: 100%; border:0; border-radius:0; }
.machine:is(:fullscreen,.expanded) .exit-full {
  display:grid; place-items:center; position:absolute; top:max(env(safe-area-inset-top),8px); right:max(env(safe-area-inset-right),8px);
  z-index:2; width:44px; height:44px; background:#111720aa; color:white; border-radius:12px;
}
:global(body:has(.machine.expanded)) { overflow:hidden; }
@media (pointer: coarse) {
  .touch-help { display:block; }
  .keyboard { display:none; }
  .machine.playing {
    --shell: #ddf3e9; --rim: #97c9bc; --ink: #263f46; --print: #406660;
    --recess: #335b541c; --glint: #fff9;
    padding: 12px 12px 15px;
    background: linear-gradient(135deg,var(--glint),transparent 55%),var(--shell);
    border-radius: 25px 25px 42px 42px;
    box-shadow: inset 0 0 0 2px var(--ink), inset 0 5px 0 var(--glint), inset 0 -6px 0 var(--rim), 0 5px 10px #1935311a;
    -webkit-touch-callout:none; -webkit-user-select:none; user-select:none;
  }
  :global(html[data-theme="dark"] .machine.playing) {
    --shell: #294447; --rim: #162e34; --print: #c6e4da;
    --recess: #051c2459; --glint: #ffffff18;
  }
  .machine.playing .stage {
    border: 9px solid #263b41; aspect-ratio: 4/3; border-radius: 15px;
    box-shadow: 0 0 0 2px #13292e, 0 4px 0 var(--glint);
  }
  .machine.playing:is(:fullscreen,.expanded) {
    border-radius:0; box-shadow:none; padding: max(10px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right))
      max(10px, env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left));
  }
}
@media (pointer:coarse) and (orientation:landscape) {
  .machine.playing:is(:fullscreen,.expanded) {
    --wing:clamp(128px,20vw,168px);
    padding-left:calc(var(--wing) + max(10px,env(safe-area-inset-left)));
    padding-right:calc(var(--wing) + max(10px,env(safe-area-inset-right)));
  }
}
.emu-tools label:focus-within { outline: 2px solid var(--primary); outline-offset: 3px; }
.instructions { margin-top: 18px; padding: 14px 18px; border-left: 4px solid var(--primary-line); background: var(--surface); border-radius: 4px 14px 14px 4px; font-size: 14px; line-height: 1.8; color: var(--dim); }
@media(max-width: 540px) { .emu-tools { width: 100%; } .emu-tools label { flex:1; } }
.stage {
  position: relative;
  aspect-ratio: 3 / 2;
  overflow: hidden;
  border-radius: var(--r-l);
  border: 5px solid var(--surface);
  box-shadow: 0 0 0 1px var(--line), 0 3px 0 var(--line);
  background: #0d0f14;
}

.veil {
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
.empty-screen {
  cursor: pointer;
  flex-direction: column;
  background: radial-gradient(var(--line) 1px, transparent 1px) center / 16px 16px, var(--surface-2);
  font-size: 16px;
}
.empty-screen svg { width: clamp(72px, 12vw, 130px); }
.empty-screen:hover { color: var(--primary-deep); }
</style>
