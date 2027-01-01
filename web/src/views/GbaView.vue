<script setup lang="ts">
import SectionArt from '@/components/SectionArt.vue'
import PageHeading from '@/components/PageHeading.vue'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Loader2, Maximize2, Upload } from 'lucide-vue-next'
import { loadSiteConfig } from '@/lib/siteConfig'
import { siteFont } from '@shared/appearance'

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
  <section class="emu paper-page">
    <header class="paper-toolbar mb-4">
      <PageHeading section="gba" note="游戏文件只在本机读取" />
      <div class="emu-tools">
        <label class="btn cursor-pointer">
          <Upload class="size-4" />选择游戏文件
          <input
            id="rom-file"
            type="file"
            accept=".gba,.gb,.gbc,.nes,.sfc,.smc,.zip,.bin"
            class="sr-only"
            @change="pickRom"
          />
        </label>
        <button class="btn btn-soft" @click="fullscreen"><Maximize2 class="size-4" />全屏</button>
      </div>
    </header>

    <div class="stage">
      <iframe :key="frameVersion" ref="frame" src="/gba-frame.html" @load="pingFrame" title="模拟器" class="block h-full w-full border-0"></iframe>
      <div v-if="failed" class="veil">模拟器页面没有加载出来，检查网络后刷新重试</div>
      <div v-else-if="!ready" class="veil"><Loader2 class="size-5 animate-spin" />加载模拟器…</div>
      <label v-else-if="!romName" for="rom-file" class="veil empty-screen">
        <SectionArt section="gba" />
        选择本机游戏文件开始
      </label>
    </div>

    <p v-if="romName" class="mt-3 text-[13px] text-dim">已把 {{ romName }} 交给模拟器，画面在上方。</p>

    <div class="instructions">
      <p>支持掌机、家用机、街机等平台。首次启动需要联网加载模拟器。</p>
      <p>方向键通常控制移动，其他按键以游戏内设置为准。</p>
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
