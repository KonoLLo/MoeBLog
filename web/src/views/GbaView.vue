<script setup lang="ts">
import { ref } from 'vue'
import { Maximize2, Upload } from 'lucide-vue-next'

const frame = ref<HTMLIFrameElement>()

function pickRom(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  // 游戏文件只在浏览器本地用 ObjectURL 传给 iframe，不上传
  frame.value?.contentWindow?.postMessage(
    { type: 'rom', url: URL.createObjectURL(file), name: file.name },
    '*',
  )
}

function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen()
  else frame.value?.requestFullscreen?.()
}
</script>

<template>
  <section class="card emu p-6">
    <h1 class="text-[21px] font-extrabold">模拟器</h1>
    <p class="mt-1 text-[13.5px] text-dim">
      游戏文件由你在浏览器本地选择，不上传、不内置任何 ROM。
    </p>

    <div class="mt-5 overflow-hidden rounded-lg border border-line bg-[#0d0f14]">
      <iframe
        ref="frame"
        src="/gba-frame.html"
        title="模拟器"
        class="block aspect-[3/2] w-full border-0"
      ></iframe>
    </div>

    <div class="mt-5 flex flex-wrap justify-center gap-2">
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
    </div>

    <ul class="mt-6 space-y-2 border-t border-line pt-5 text-[13.5px] leading-relaxed text-dim">
      <li>支持掌机、家用机、街机、光盘机等平台，核心在浏览器里运行。</li>
      <li>模拟器在独立 iframe 里运行，那个 iframe 单独开启了跨源隔离，不影响其他页面。</li>
      <li>核心文件从 EmulatorJS 的 CDN 加载，需要联网。</li>
    </ul>
  </section>
</template>

<style scoped>
/* 画面是 3:2，宽度要同时受视口高度约束，不然一屏放不下 */
.emu {
  max-width: min(900px, calc((100dvh - 280px) * 1.5));
  margin-inline: auto;
}
</style>
