import { publicAssetUrl } from '@/lib/assets'

interface Live2DExpression {
  Name?: string
}

interface Live2DModelLike {
  width: number
  height: number
  scale: { set: (x: number, y?: number) => void }
  x: number
  y: number
  autoUpdate?: boolean
  internalModel?: {
    coreModel?: unknown
    settings?: {
      name?: string
      expressions?: Live2DExpression[]
    }
  }
  motion?: (group: string, index?: number) => unknown
  expression?: (name?: string) => unknown
  destroy?: (options?: unknown) => void
}

interface PixiApplicationLike {
  stage: {
    addChild: (child: unknown) => void
    removeChild: (child: unknown) => void
  }
  destroy?: (removeView?: boolean, options?: unknown) => void
}

interface PixiNamespace {
  Application: new (options: Record<string, unknown>) => PixiApplicationLike
  Ticker?: unknown
  live2d?: {
    Live2DModel?: {
      from: (url: string, options?: Record<string, unknown>) => Promise<Live2DModelLike>
      registerTicker?: (ticker: unknown) => void
    }
  }
}

interface Live2DGlobals {
  Live2DCubismCore?: unknown
  PIXI?: PixiNamespace
}

export interface Live2dController {
  model: Live2DModelLike | null
  modules: {
    render: (text: string | string[]) => void
  }
  hide: () => void
  show: () => void
  switchModel: () => void
  destroy: () => void
  readonly ready: boolean
}

const RUNTIME_FILES = [
  '/live2d/live2dcubismcore.min.js',
  '/live2d/pixi.min.js',
  '/live2d/cubism4.min.js',
] as const

const scriptPromises = new Map<string, Promise<void>>()
let runtimePromise: Promise<void> | null = null
let tickerRegistered = false

function live2dGlobals(): Live2DGlobals {
  return window as unknown as Live2DGlobals
}

const CDN_SCRIPT_TIMEOUT_MS = 4000
const FALLBACK_SCRIPT_TIMEOUT_MS = 8000

function loadScriptOnce(url: string, ready: () => boolean, timeoutMs: number): Promise<void> {
  if (ready()) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const el = document.createElement('script')
    el.src = url
    el.async = true
    el.dataset.live2dRuntime = '1'
    let settled = false
    let timer = 0
    const finish = (err?: Error) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      el.onload = null
      el.onerror = null
      if (err) {
        el.remove()
        reject(err)
      } else {
        resolve()
      }
    }
    el.onload = () => {
      if (ready()) finish()
      else finish(new Error('Live2D runtime unavailable'))
    }
    el.onerror = () => finish(new Error('Live2D runtime unavailable'))
    timer = window.setTimeout(() => finish(new Error('Live2D runtime timeout')), timeoutMs)
    document.head.appendChild(el)
  })
}

function loadScript(url: string, fallbackUrl: string, ready: () => boolean): Promise<void> {
  if (ready()) return Promise.resolve()
  const cached = scriptPromises.get(fallbackUrl)
  if (cached) return cached

  const promise = loadScriptOnce(url, ready, CDN_SCRIPT_TIMEOUT_MS)
    .catch(() => {
      if (ready()) return
      if (!fallbackUrl || fallbackUrl === url) {
        throw new Error('Live2D runtime unavailable')
      }
      return loadScriptOnce(fallbackUrl, ready, FALLBACK_SCRIPT_TIMEOUT_MS)
    })
    .catch((err) => {
      scriptPromises.delete(fallbackUrl)
      throw err
    })

  scriptPromises.set(fallbackUrl, promise)
  return promise
}

function ensureRuntime(): Promise<void> {
  if (runtimePromise) return runtimePromise
  runtimePromise = (async () => {
    const w = live2dGlobals()
    const ready = [
      () => !!w.Live2DCubismCore,
      () => !!w.PIXI,
      () => !!w.PIXI?.live2d?.Live2DModel,
    ]
    for (let i = 0; i < RUNTIME_FILES.length; i++) {
      const path = RUNTIME_FILES[i]
      await loadScript(publicAssetUrl(path), path, ready[i])
    }
    const modelApi = w.PIXI?.live2d?.Live2DModel
    if (!modelApi) throw new Error('Live2D runtime unavailable')
    if (!tickerRegistered && w.PIXI?.Ticker) {
      try {
        modelApi.registerTicker?.(w.PIXI.Ticker)
        tickerRegistered = true
      } catch {
        // 没挂上 Ticker 时模型也能显示，只是不会自动播放动作
      }
    }
  })().catch((err) => {
    runtimePromise = null
    throw err
  })
  return runtimePromise
}

function isMobileViewport(): boolean {
  if (window.innerWidth < 500) return true
  return /android|iphone|ipad|ipod|mobile|windows phone/i.test(navigator.userAgent)
}

function readPosterGirl(): string {
  try {
    return localStorage.getItem('posterGirl') ?? ''
  } catch {
    return ''
  }
}

function writePosterGirl(value: '0' | '1') {
  try {
    localStorage.setItem('posterGirl', value)
  } catch {
    // 隐私模式下 localStorage 不可用，只影响下次访问的显隐状态
  }
}

function greeting(): string {
  const hour = new Date().getHours()
  if (hour >= 5 && hour < 9) return '早上好，今天也要元气满满呀～'
  if (hour >= 9 && hour < 12) return '上午好，欢迎来到本站～'
  if (hour >= 12 && hour < 14) return '中午好，记得休息一下～'
  if (hour >= 14 && hour < 18) return '下午好，欢迎来到本站～'
  if (hour >= 18 && hour < 23) return '晚上好，今天过得怎么样？'
  return '这么晚还没睡呀，早点休息哦～'
}

function iconSvg(paths: string): string {
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`
}

/**
 * 把看板娘挂到 body 上。运行时脚本和模型都从这里按需加载，
 * 不依赖任何外部脚本目录；加载失败时静默撤回容器，不影响页面其他部分。
 */
export function mountLive2D(models: string[]): Live2dController {
  const urls = models.slice()
  let index = 0
  let model: Live2DModelLike | null = null
  let app: PixiApplicationLike | null = null
  let destroyed = false
  let loadSeq = 0
  let expressionIndex = -1
  let dialogTimer: number | undefined

  const container = document.createElement('div')
  container.className = 'pio-container left'
  container.id = 'pio-container'

  const action = document.createElement('div')
  action.className = 'pio-action'

  const canvas = document.createElement('canvas')
  canvas.id = 'pio'

  const dialog = document.createElement('div')
  dialog.className = 'pio-dialog'
  dialog.setAttribute('role', 'status')
  dialog.setAttribute('aria-live', 'polite')

  const showButton = document.createElement('button')
  showButton.type = 'button'
  showButton.className = 'pio-show'
  showButton.title = '显示看板娘'
  showButton.setAttribute('aria-label', '显示看板娘')
  showButton.innerHTML = iconSvg('<path d="M12 3l2.1 5.7L20 11l-5.9 2.3L12 19l-2.1-5.7L4 11l5.9-2.3z"/>')

  container.append(action, canvas, dialog, showButton)

  function render(text: string | string[]) {
    if (destroyed) return
    const value = Array.isArray(text)
      ? text.length
        ? text[Math.floor(Math.random() * text.length)]
        : ''
      : String(text ?? '')
    dialog.textContent = value
    if (!value) return
    dialog.classList.add('active')
    if (dialogTimer) window.clearTimeout(dialogTimer)
    dialogTimer = window.setTimeout(() => dialog.classList.remove('active'), 3000)
  }

  function makeButton(className: string, label: string, paths: string): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = className
    button.title = label
    button.setAttribute('aria-label', label)
    button.innerHTML = iconSvg(paths)
    return button
  }

  function hide() {
    container.classList.add('is-hidden')
    dialog.classList.remove('active')
    writePosterGirl('0')
    if (model) {
      try {
        model.autoUpdate = false
      } catch {
        // 个别模型版本不允许改 autoUpdate，隐藏 CSS 已经足够
      }
    }
  }

  function bindCanvasClick() {
    canvas.onclick = () => {
      if (!model) return
      const expressions = model.internalModel?.settings?.expressions ?? []
      if (!expressions.length) {
        render(['你好呀～', '今天也要开心呀～'])
        return
      }
      expressionIndex = (expressionIndex + 1) % expressions.length
      const name = expressions[expressionIndex]?.Name || ''
      if (!name) return
      try {
        model.expression?.(name)
      } catch {
        // 表情数据异常时仍保留提示，不让点击冒错
      }
      render('表情：' + name)
    }
  }

  async function loadModel(target: number, greet: boolean): Promise<boolean> {
    if (destroyed || !urls[target]) return false
    const seq = ++loadSeq
    try {
      await ensureRuntime()
      if (destroyed || seq !== loadSeq) return false
      const w = live2dGlobals()
      const PIXI = w.PIXI
      const Live2DModel = PIXI?.live2d?.Live2DModel
      if (!PIXI || !Live2DModel) throw new Error('Live2D runtime unavailable')
      if (!app) {
        app = new PIXI.Application({ view: canvas, transparent: true, autoStart: true })
      }
      const next = await Live2DModel.from(urls[target], { autoInteract: false })
      if (destroyed || seq !== loadSeq) {
        try {
          next.destroy?.()
        } catch {
          // 丢弃过期模型
        }
        return false
      }
      const previous = model
      if (previous) {
        try {
          app.stage.removeChild(previous)
        } catch {
          // 已在舞台外就不重复移除
        }
        try {
          previous.destroy?.()
        } catch {
          // 释放旧模型失败不影响新模型
        }
      }
      app.stage.addChild(next)
      const verticalFactor = canvas.height / next.height
      next.scale.set(verticalFactor)
      canvas.width = next.width
      canvas.height = next.height
      next.x = 0
      model = next
      controller.model = next
      expressionIndex = -1
      container.classList.add('pio-ready')
      bindCanvasClick()
      if (greet) render(greeting())
      return true
    } catch {
      if (!model) {
        destroy()
      }
      return false
    }
  }

  function show() {
    if (destroyed) return
    container.classList.remove('is-hidden')
    writePosterGirl('1')
    if (model) {
      try {
        model.autoUpdate = true
      } catch {
        // 同上
      }
      return
    }
    void loadModel(index, true)
  }

  function switchModel() {
    if (urls.length < 2 || destroyed) return
    index = (index + 1) % urls.length
    void loadModel(index, false).then((ok) => {
      if (ok) render('换好啦～')
    })
  }

  function destroy() {
    if (destroyed) return
    destroyed = true
    loadSeq++
    if (dialogTimer) window.clearTimeout(dialogTimer)
    if (app) {
      try {
        app.destroy?.(true, { children: true, texture: true, baseTexture: true })
      } catch {
        // 清理失败不阻塞页面
      }
      app = null
    }
    model = null
    controller.model = null
    container.remove()
  }

  const controller: Live2dController = {
    model: null,
    modules: { render },
    hide,
    show,
    switchModel,
    destroy,
    get ready() {
      return !!model
    },
  }

  const homeButton = makeButton(
    'pio-home',
    '返回首页',
    '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
  )
  homeButton.addEventListener('click', () => {
    window.location.assign('/')
  })
  action.appendChild(homeButton)

  if (urls.length > 1) {
    const skinButton = makeButton(
      'pio-skin',
      '换一个看板娘',
      '<path d="M20 12a8 8 0 0 1-13.7 5.7L4 15"/><path d="M4 12a8 8 0 0 1 13.7-5.7L20 9"/><path d="M4 20v-5h5"/><path d="M20 4v5h-5"/>',
    )
    skinButton.addEventListener('click', switchModel)
    skinButton.addEventListener('mouseenter', () => render('换一个看板娘？'))
    action.appendChild(skinButton)
  }

  const closeButton = makeButton(
    'pio-close',
    '关闭看板娘',
    '<path d="M6 6l12 12"/><path d="M18 6 6 18"/>',
  )
  closeButton.addEventListener('click', hide)
  action.appendChild(closeButton)

  showButton.addEventListener('click', show)

  const saved = readPosterGirl()
  const startHidden = saved === '0' || (saved !== '1' && isMobileViewport())
  container.classList.toggle('is-hidden', startHidden)
  document.body.appendChild(container)

  if (!startHidden) void loadModel(index, true)

  return controller
}
