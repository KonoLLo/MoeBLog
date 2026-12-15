<script setup lang="ts">
import { onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { live2dModelDisplayUrls, loadSiteConfig, normalizeLive2dBase } from '@/lib/siteConfig'
import { waitForTavernPreload } from '@/lib/postLoad'

/**
 * 看板娘（pio）的按需加载。
 * 依赖顺序是写死的：补间 → cubism 核 → pixi → cubism4 → 皮肤 → 适配层 → 初始化脚本，
 * 乱序会让 Paul_Pio 拿不到构造函数，所以逐个 await 而不是并行注入。
 */
const BUILD_BASE = normalizeLive2dBase(import.meta.env.VITE_LIVE2D_BASE)
const ASSETS: { kind: 'css' | 'js'; file: string }[] = [
  { kind: 'css', file: 'pio.css' },
  { kind: 'js', file: 'TweenLite.js' },
  { kind: 'js', file: 'live2dcubismcore.min.js' },
  { kind: 'js', file: 'pixi.min.js' },
  { kind: 'js', file: 'cubism4.min.js' },
  { kind: 'js', file: 'pio.js' },
  { kind: 'js', file: 'pio_sdk4.js' },
  { kind: 'js', file: 'load.js' },
]

interface Live2DModelLike {
  internalModel?: {
    settings?: {
      name?: string
      expressions?: { Name?: string }[]
    }
  }
  expression?: (name: string) => unknown
}

/** 单页应用切路由不会重新执行 index.html，这里保证整站只注入一次 */
let booted = false

function inject(a: { kind: 'css' | 'js'; file: string }, base: string) {
  return new Promise<void>((resolve, reject) => {
    const url = base + a.file
    if (a.kind === 'css') {
      const el = document.createElement('link')
      el.rel = 'stylesheet'
      el.href = url
      el.onload = () => resolve()
      el.onerror = () => reject(new Error(url))
      document.head.appendChild(el)
      return
    }
    const el = document.createElement('script')
    el.src = url
    el.onload = () => resolve()
    el.onerror = () => reject(new Error(url))
    document.body.appendChild(el)
  })
}

const route = useRoute()
const router = useRouter()

onMounted(async () => {
  if (booted) return
  await router.isReady()
  // 酒馆和后台不显示看板娘，别让脚本链和 WebGL 抢 iframe/工作区的资源
  if (route.meta.shell === 'workspace' || route.meta.chrome === false) return
  const cfg = await loadSiteConfig()
  // 读不到配置时 cfg 是空对象，按「默认开」处理；只有显式 false 才不加载
  if (cfg.live2d_enabled === 'false') return
  // 后台运行时配置优先（存 D1），未配置时回退构建变量
  const base = normalizeLive2dBase(cfg.live2d_base) || BUILD_BASE
  if (!base) return
  await waitForTavernPreload()
  if (booted) return
  booted = true

  try {
    for (const a of ASSETS) await inject(a, base)
  } catch {
    // CDN 不通就别把后续脚本链下去，页面其余部分不受影响
    return
  }

  const w = window as unknown as Record<string, unknown>
  const legacyOnModelLoad = typeof w['onModelLoad'] === 'function' ? (w['onModelLoad'] as (model: Live2DModelLike) => void) : null

  /**
   * 两个脚本都挂在「页面自身的启动时机」上，我们注入得太晚，两者都得自己补一次：
   * - pio_sdk4.js 在 DOMContentLoaded 里建 .pio-container + PIXI app
   * - load.js 用 window.onload = 加载圣·嘉然 触发挂载
   * 容器没建就 new Paul_Pio() 会 appendChild 到 null 直接抛错。
   */
  const initPixi = w['_pio_initialize_pixi']
  if (typeof initPixi === 'function' && !document.querySelector('.pio-container')) {
    ;(initPixi as () => void)()
  }

  // load.js 刚把挂载挂到 onload 上。这里摘掉，改由下面手动跑一次，避免 load 事件稍后又挂第二遍
  w.onload = null

  /**
   * 点击模型时优先切换模型自己的 Expressions（model3.json 里声明的表情），
   * 没有表情定义的模型以及 Diana / Ava 仍交给 load.js 自带的 onModelLoad。
   */
  function attachModelActions(model: Live2DModelLike) {
    const name = String(model?.internalModel?.settings?.name ?? '')
    if ((name === 'Diana' || name === 'Ava') && legacyOnModelLoad) {
      legacyOnModelLoad(model)
      return
    }
    const expressions = model?.internalModel?.settings?.expressions ?? []
    const canvas = document.getElementById('pio')
    if (!canvas || !expressions.length) {
      if (legacyOnModelLoad) legacyOnModelLoad(model)
      return
    }
    let index = -1
    canvas.onclick = () => {
      index = (index + 1) % expressions.length
      const exprName = expressions[index]?.Name || ''
      if (exprName) model.expression?.(exprName)
      const pio = w['pio_instance'] as { modules?: { render?: (text: string) => void } } | undefined
      if (exprName && typeof pio?.modules?.render === 'function') pio.modules.render('表情：' + exprName)
    }
  }

  /**
   * load.js 的 `const initConfig` 是经典脚本顶层绑定，不挂 window，只能走间接 eval
   * 在全局作用域里改它的配置。不改 model 时完全沿用脚本内置的 Diana / Ava；
   * 同时把默认外链（B 站引流视频、脚本作者站点）换成本站，避免留着旧模型站点的按钮行为。
   */
  const models = live2dModelDisplayUrls(cfg.live2d_model)
  w.__pioModels = models
  w.__pioOnModelLoad = attachModelActions
  try {
    ;(0, eval)(`
      (function () {
        if (typeof initConfig === 'undefined') return;
        if (window.__pioModels && window.__pioModels.length) initConfig.model = window.__pioModels;
        if (window.__pioOnModelLoad) initConfig.onModelLoad = window.__pioOnModelLoad;
        if (initConfig.content) {
          initConfig.content.link = '/';
          initConfig.content.homeLink = '/';
          initConfig.content.homePort = '';
          initConfig.content.skin = ['换一个看板娘？', '换好啦'];
        }
      })()
    `)
  } catch {
    // 远端脚本改了变量名就退回内置模型，不让看板娘整块消失
  }

  const start = w['加载圣·嘉然']
  if (typeof start === 'function') (start as () => void)()
})
</script>

<template>
  <span class="hidden" aria-hidden="true"></span>
</template>
