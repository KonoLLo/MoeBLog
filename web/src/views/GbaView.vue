<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Loader2, Maximize2, Upload } from 'lucide-vue-next'

const frame = ref<HTMLIFrameElement>()
const ready = ref(false)
const failed = ref(false)
const romName = ref('')
let timer: number | undefined
let pendingRom: File | undefined
const frameVersion = ref(0)

/** gba-frame.html 起来后会 postMessage 一条 gba-ready；它一直没来就说明页面没加载出来 */
function onMessage(e: MessageEvent) {
  if (e.origin !== window.location.origin || e.source !== frame.value?.contentWindow || e.data?.type !== 'gba-ready') return
  ready.value = true
  failed.value = false
  clearTimeout(timer)
  if (pendingRom) {
    frame.value?.contentWindow?.postMessage({ type: 'rom', file: pendingRom }, window.location.origin)
    pendingRom = undefined
  }
}

function pingFrame() {
  frame.value?.contentWindow?.postMessage({ type: 'gba-ping' }, window.location.origin)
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
  romName.value = file.name
  // 通过结构化克隆传递本地 File，不接受远程 URL。更换游戏时重建 iframe，
  // 让旧核心与 Blob URL 一起释放；待新 frame 完成握手才传文件。
  pendingRom = file
  ready.value = false
  failed.value = false
  frameVersion.value++
  waitForFrame()
}

function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen()
  else frame.value?.requestFullscreen?.()
}

onMounted(() => {
  window.addEventListener('message', onMessage)
  waitForFrame()
})

onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  clearTimeout(timer)
  pendingRom = undefined
})
</script>

<template>
  <section class="emu">
    <header class="tool-heading emu-heading mb-4 flex flex-wrap items-center gap-3">
      <div class="min-w-0 flex-1">
        <h1 class="text-[length:var(--type-large-title)] font-bold leading-tight tracking-tight">模拟器</h1>
        <p class="mt-1 text-[13.5px] text-dim">
          游戏文件由你在浏览器本地选择，不上传、不内置任何 ROM。
        </p>
      </div>
      <label class="btn cursor-pointer">
        <Upload class="size-4" />选择游戏文件
        <input
          type="file"
          accept=".gba,.gb,.gbc,.nes,.sfc,.smc,.zip,.bin"
          class="hidden"
          @change="pickRom"
        />
      </label>
      <button class="btn btn-ghost" @click="fullscreen"><Maximize2 class="size-4" />全屏</button>
    </header>

    <div class="stage">
      <iframe :key="frameVersion" ref="frame" src="/gba-frame.html" @load="pingFrame" title="模拟器" class="block h-full w-full border-0"></iframe>
      <div v-if="failed" class="veil">模拟器页面没有加载出来，检查网络后刷新重试</div>
      <div v-else-if="!ready" class="veil"><Loader2 class="size-5 animate-spin" />加载模拟器…</div>
    </div>

    <p v-if="romName" class="mt-3 text-[13px] text-dim">已把 {{ romName }} 交给模拟器，画面在上方。</p>

    <ul class="mt-5 space-y-1.5 text-[13.5px] leading-relaxed text-dim">
      <li>支持掌机、家用机、街机、光盘机等平台，核心在浏览器里运行。</li>
      <li>模拟器在独立 iframe 里运行，那个 iframe 单独开启了跨源隔离，不影响其他页面。</li>
      <li>核心文件从 EmulatorJS 的 CDN 加载，需要联网。</li>
      <li>键盘键位由模拟器核心决定，不同核心的默认键位不一样；方向键一般是十字键。</li>
    </ul>
  </section>
</template>

<style scoped>
/* 画面是 3:2，宽度要同时受视口高度约束，不然一屏放不下 */
.emu {
  max-width: clamp(min(100%, 480px), calc((100dvh - 210px) * 1.5), 960px);
  margin-inline: auto;
}

.stage {
  position: relative;
  aspect-ratio: 3 / 2;
  overflow: hidden;
  border-radius: var(--r-l);
  border: 1px solid var(--line);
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
  background: #0d0f14;
  color: #8b93a7;
  font-size: 14px;
  text-align: center;
}
</style>
