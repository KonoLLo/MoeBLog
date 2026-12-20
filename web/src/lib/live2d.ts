import { publicAssetUrl } from '@/lib/assets'

interface Live2DExpression {
  Name?: string
  File?: string
}

interface Live2DCoreModelLike {
  getParameterIndex: (id: string) => number
  getParameterCount?: () => number
  setParameterValueById: (id: string, value: number) => void
  getPartIndex?: (id: string) => number
  getPartCount?: () => number
  setPartOpacityById?: (id: string, opacity: number) => void
  setPartOpacityByIndex?: (index: number, opacity: number) => void
}

interface Live2DMotionManagerLike {
  stopAllMotions?: () => void
  expressionManager?: unknown
}

interface Live2DInternalModelLike {
  coreModel?: Live2DCoreModelLike
  width?: number
  height?: number
  settings?: {
    name?: string
    expressions?: Live2DExpression[]
    motions?: Record<string, { File?: string; Name?: string }[]>
  }
  motionManager?: Live2DMotionManagerLike
}

interface Live2DModelLike {
  width: number
  height: number
  scale: { set: (x: number, y?: number) => void }
  x: number
  y: number
  autoUpdate?: boolean
  internalModel?: Live2DInternalModelLike
  motion?: (group: string, index?: number) => unknown
  expression?: (name?: string) => unknown
  focus?: (x: number, y: number, instant?: boolean) => void
  destroy?: (options?: unknown) => void
}

interface PixiRendererLike {
  resolution?: number
  resize?: (width: number, height: number) => void
  plugins?: {
    interaction?: { destroy?: () => void }
  }
}

interface PixiApplicationLike {
  stage: {
    addChild: (child: unknown) => void
    removeChild: (child: unknown) => void
  }
  renderer?: PixiRendererLike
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
  setCompact: (compact: boolean) => void
  hide: () => void
  show: () => void
  switchModel: () => void
  switchOutfit: () => void
  destroy: () => void
  readonly ready: boolean
}

interface OutfitPreset {
  name: string
  params: Record<string, number>
}

interface FaceExpressionPreset {
  name: string
  params: Record<string, number>
}

interface ModelProfile {
  id: 'deepseek' | 'whale' | 'generic'
  displayName: string
  outfits: OutfitPreset[]
  faceExpressions?: FaceExpressionPreset[]
  motionGroup?: string
  motionNames?: string[]
}

const RUNTIME_FILES = [
  '/live2d/live2dcubismcore.min.js',
  '/live2d/pixi.min.js',
  '/live2d/cubism4.min.js',
] as const

const MODEL_CDN_FALLBACK_HOSTS = ['testingcf.jsdelivr.net', 'gcore.jsdelivr.net'] as const

function modelLoadUrls(url: string): string[] {
  const out = [url]
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    if (
      !/^(?:[^/]+\.)?(?:jsdmirror\.cn|jsdelivr\.net)$/i.test(host) ||
      !/^\/gh\/[^/]+\/[^/@]+@[^/]+\//.test(parsed.pathname)
    ) {
      return out
    }
    for (const fallbackHost of MODEL_CDN_FALLBACK_HOSTS) {
      if (host === fallbackHost) continue
      const mirror = new URL(url)
      mirror.hostname = fallbackHost
      const candidate = mirror.toString()
      if (!out.includes(candidate)) out.push(candidate)
    }
  } catch {
    // 非标准 URL 时只尝试原地址
  }
  return out
}

const scriptPromises = new Map<string, Promise<void>>()
let runtimePromise: Promise<void> | null = null
let tickerRegistered = false

const MODEL_INDEX_KEY = 'pioModelIndex'
const MODEL_KEY = 'pioModelKey'
const OUTFIT_KEY = 'pioOutfits'
const MAX_RENDER_DPR = 2
const MOBILE_MAX_WIDTH = 768
const ACTIONS_AUTO_HIDE_MS = 4000

const DEEPSEEK_FACE_PARAMS = [
  'key1',
  'key2',
  'key3',
  'key4',
  'key5',
  'key6',
  'key7',
  'key8',
  'key9',
  'key10',
  'key11',
  'key12',
  'key13',
  'LeanInput',
]

const DEEPSEEK_FACE_EXPRESSIONS: FaceExpressionPreset[] = [
  { name: '兔牙', params: { key9: 1 } },
  { name: '前倾', params: { LeanInput: -30 } },
  { name: '加载', params: { key8: 1 } },
  { name: '单片眼镜', params: { key12: 1 } },
  { name: '圈圈眼', params: { key3: 1, key4: 0, key5: 0, key6: 0 } },
  { name: '屑屑眼', params: { key3: 0, key5: 0, key6: 1 } },
  { name: '流冷汗', params: { key13: 1 } },
  { name: '流泪', params: { key2: 1 } },
  { name: '爱心眼', params: { key4: 1 } },
  { name: '脸红', params: { key7: 1 } },
  { name: '钢盆', params: { key10: 1 } },
  { name: '黑框眼镜', params: { key11: 1 } },
  { name: '黑脸', params: { key1: 1 } },
  { name: '＞＜', params: { key3: 0, key4: 0, key5: 1, key6: 0 } },
]

const DEEPSEEK_OUTFITS: OutfitPreset[] = [
  {
    name: '日常短裙',
    params: { Clothes1: 1, Clothes2: 0, Clothes3: 0, Clothes4: 0, Clothes5: 1 },
  },
  {
    name: '优雅长裙',
    params: { Clothes1: 0, Clothes2: 0, Clothes3: 0, Clothes4: 0, Clothes5: 1 },
  },
  {
    name: '短裙光脚',
    params: { Clothes1: 1, Clothes2: 0, Clothes3: 0, Clothes4: 1, Clothes5: 1 },
  },
]

const WHALE_OUTFITS: OutfitPreset[] = [
  {
    name: '日常装扮',
    params: { ParamHatToggle: 0, ParamShoesToggle: 1, ParamTailToggle: 1, ParamTipToggle: 0 },
  },
  {
    name: '戴帽出门',
    params: { ParamHatToggle: 1, ParamShoesToggle: 1, ParamTailToggle: 1, ParamTipToggle: 0 },
  },
  {
    name: '居家光脚',
    params: { ParamHatToggle: 0, ParamShoesToggle: 0, ParamTailToggle: 1, ParamTipToggle: 0 },
  },
]

const WHALE_GESTURE_DEFAULTS: Record<string, number> = {
  ParamTipToggle: 0,
  ParamOK: 0,
  ParamNo: 0,
  ParamSurprised: 0,
  ParamFlower: 0,
  ParamFlower2: 0,
  ParamTongueOut: 0,
  ParamGlowStick: 0,
  ParamTerrified: 0,
  ParamWronged: 0,
  ParamWrongedAnim: 0,
  ParamVomit: 0,
  ParamVomitAnim: 0,
  ParamGhost: 0,
  ParamGhostAnim: 0,
  ParamGoodGirl: 0,
  ParamSweatAnim: 0,
  ParamemoteExcited: 0,
  ParamTeardrop: 0,
  ParamShocked: 0,
  ParamShockedAnim: 0,
  ParamDeepThinking: 0,
  ParamQuestionMark: 0,
  ParamExclamationMark: 0,
  ParamCrying: 0,
  ParamCrying2: 0,
  ParamEyeWhite: 0,
  ParamCraving: 0,
  ParamHeartEyes: 0,
  ParamDizzy: 0,
  ParamDizzyAnim: 0,
  ParamTouched: 0,
  ParamDisgustMouth: 0,
  ParamStarEyes: 0,
  ParamAngry: 0,
  ParamSleep: 0,
  ParamSleepAnim: 0,
  ParamExcitedEyes: 0,
  ParamBlankEyes: 0,
  ParamDeadEyes1: 0,
  ParamDeadEyes2: 0,
  ParamDeadEyes3: 0,
  ParamBaringTeeth: 0,
  ParamWavyMouth: 0,
  ParamWavyMouthAnim: 0,
  ParamAngleX: 0,
  ParamAngleY: 0,
  ParamAngleZ: 0,
  ParamBodyAngleX: 0,
  ParamBodyAngleY: 0,
  ParamBodyAngleZ: 0,
  ParamEyeBallX: 0,
  ParamEyeBallY: 0,
  ParamEyeLOpen: 1,
  ParamEyeROpen: 1,
  ParamMouthForm: 0,
  ParamMouthOpenY: 0,
  ParamMouthX: 0,
  ParamCheek: 0,
  ParamCheekPuff: 0,
  ParamTongue: 0,
}

const WHALE_MOTION_NAMES = [
  'OK',
  'NO',
  '花朵',
  '伸舌头',
  '荧光棒',
  '惊恐',
  '委屈',
  '呕吐',
  '幽灵',
  '好女孩',
  '流汗',
  '泪珠',
  '惊讶',
  '深度思考',
  '？',
  '！',
  '流泪',
  '眼白',
  '嘴馋',
  '爱心眼',
  '眩晕',
  '感动',
  '星星眼',
  '生气',
  '睡觉',
  '无神眼1',
  '无神眼3',
  '呲牙',
]

function live2dGlobals(): Live2DGlobals {
  return window as unknown as Live2DGlobals
}

const CDN_SCRIPT_TIMEOUT_MS = 4000
const FALLBACK_SCRIPT_TIMEOUT_MS = 8000
const MODEL_LOAD_TIMEOUT_MS = 12000

type Live2DModelFactory = {
  from: (url: string, options?: Record<string, unknown>) => Promise<Live2DModelLike>
}

function loadModelWithTimeout(
  api: Live2DModelFactory,
  url: string,
  timeoutMs: number,
): Promise<Live2DModelLike> {
  return new Promise<Live2DModelLike>((resolve, reject) => {
    let settled = false
    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('Live2D model load timeout'))
    }, timeoutMs)
    let request: Promise<Live2DModelLike>
    try {
      request = api.from(url, { autoInteract: false })
    } catch (err) {
      window.clearTimeout(timer)
      settled = true
      reject(err)
      return
    }
    request.then(
      (loaded) => {
        if (settled) {
          try {
            loaded.destroy?.()
          } catch {
            // 超时后晚到的模型直接释放
          }
          return
        }
        settled = true
        window.clearTimeout(timer)
        resolve(loaded)
      },
      (err) => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        reject(err)
      },
    )
  })
}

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
    // Core 与 PIXI 互不依赖，桥接脚本要等两者都就绪。
    const load = (i: number) => loadScript(publicAssetUrl(RUNTIME_FILES[i]), RUNTIME_FILES[i], ready[i])
    await Promise.all([load(0), load(1)])
    await load(2)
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

function readModelIndex(urls: string[]): number {
  if (!urls.length) return 0
  try {
    const savedKey = localStorage.getItem(MODEL_KEY)?.replace(/^\/+/, '')
    if (savedKey) {
      const matched = urls.findIndex((url) => modelIdentityKey(url) === savedKey)
      if (matched >= 0) {
        writeModelIndex(matched)
        return matched
      }
    }
  } catch {
    // 忽略无法读取的本地存储
  }
  try {
    const raw = localStorage.getItem(MODEL_INDEX_KEY)
    const n = raw === null ? NaN : Number.parseInt(raw, 10)
    if (Number.isInteger(n) && n >= 0 && n < urls.length) {
      const builtinPair =
        urls.length === 2 &&
        modelIdentityKey(urls[0]) === 'deco/Whale/whale.model3.json' &&
        modelIdentityKey(urls[1]) === 'deco/DeepSeek/大肥鱼.model3.json'
      const index = builtinPair ? 1 - n : n
      writeModelSelection(urls[index], index)
      return index
    }
  } catch {
    // 忽略无法读取的本地存储
  }
  return 0
}

function writeModelIndex(index: number) {
  try {
    localStorage.setItem(MODEL_INDEX_KEY, String(index))
  } catch {
    // 同上
  }
}

function writeModelSelection(url: string, index: number) {
  try {
    localStorage.setItem(MODEL_KEY, modelIdentityKey(url))
  } catch {
    // 同上
  }
  writeModelIndex(index)
}

function modelIdentityKey(url: string): string {
  return modelStorageKey(url).replace(/^\/+/, '')
}

function modelStorageKey(url: string): string {
  const clean = url.split(/[?#]/)[0] || ''
  const repoMatch = clean.match(/\/public\/(.+)$/)
  let key = repoMatch ? repoMatch[1] : clean.replace(/^https?:\/\/[^/]+\//i, '')
  try {
    key = decodeURIComponent(key)
  } catch {
    // 保留原始路径即可
  }
  return key
}

function readOutfitIndex(key: string, count: number): number {
  if (!key || count <= 0) return 0
  try {
    const raw = localStorage.getItem(OUTFIT_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const n = Number(parsed[key])
    if (Number.isInteger(n) && n >= 0 && n < count) return n
  } catch {
    // 忽略损坏的本地记录
  }
  return 0
}

function writeOutfitIndex(key: string, index: number) {
  if (!key) return
  try {
    const raw = localStorage.getItem(OUTFIT_KEY)
    let parsed: Record<string, number> = {}
    if (raw) {
      const value = JSON.parse(raw) as unknown
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        parsed = value as Record<string, number>
      }
    }
    parsed[key] = index
    localStorage.setItem(OUTFIT_KEY, JSON.stringify(parsed))
  } catch {
    // 同上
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
  return `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`
}

function hasParameter(core: Live2DCoreModelLike | undefined, id: string): boolean {
  if (!core || typeof core.getParameterIndex !== 'function') return false
  try {
    const index = core.getParameterIndex(id)
    if (index < 0) return false
    const count = typeof core.getParameterCount === 'function' ? core.getParameterCount() : null
    return count === null || index < count
  } catch {
    return false
  }
}

function setCoreParameters(core: Live2DCoreModelLike | undefined, params: Record<string, number>) {
  if (!core || typeof core.setParameterValueById !== 'function') return
  for (const [id, value] of Object.entries(params)) {
    try {
      if (hasParameter(core, id)) core.setParameterValueById(id, value)
    } catch {
      // 参数缺失或模型版本不兼容时跳过
    }
  }
}

function hidePart(core: Live2DCoreModelLike | undefined, id: string) {
  if (!core) return
  try {
    if (typeof core.getPartIndex === 'function') {
      const index = core.getPartIndex(id)
      const count = typeof core.getPartCount === 'function' ? core.getPartCount() : null
      if (index < 0 || (count !== null && index >= count)) return
      if (typeof core.setPartOpacityById === 'function') core.setPartOpacityById(id, 0)
      else if (typeof core.setPartOpacityByIndex === 'function') core.setPartOpacityByIndex(index, 0)
    } else if (typeof core.setPartOpacityById === 'function') {
      core.setPartOpacityById(id, 0)
    }
  } catch {
    // Part 不存在时忽略
  }
}

function modelDisplayName(url: string, settingName?: string): string {
  if (settingName === 'DeepSeek' || /\/deco\/DeepSeek\//i.test(url)) return '大肥鱼'
  if (settingName === 'Whale' || /\/deco\/Whale\//i.test(url)) return '小鲸鱼'
  const clean = (url.split(/[?#]/)[0] || '').split('/').pop() || ''
  let name = clean.replace(/\.model3\.json$/i, '')
  try {
    name = decodeURIComponent(name)
  } catch {
    // 保持原文件名
  }
  return name || settingName || '看板娘'
}

function resolveProfile(url: string, model: Live2DModelLike): ModelProfile {
  const core = model.internalModel?.coreModel
  const settingName = model.internalModel?.settings?.name
  const isDeepSeekName = settingName === 'DeepSeek' || /\/deco\/DeepSeek\//i.test(url)
  const isWhaleName = settingName === 'Whale' || /\/deco\/Whale\//i.test(url)
  const hasDeepSeekParams = hasParameter(core, 'Clothes1') && hasParameter(core, 'Clothes4')
  const hasWhaleParams = hasParameter(core, 'ParamHatToggle') && hasParameter(core, 'ParamShoesToggle')

  if ((isDeepSeekName || hasDeepSeekParams) && hasDeepSeekParams) {
    return {
      id: 'deepseek',
      displayName: '大肥鱼',
      outfits: DEEPSEEK_OUTFITS,
      faceExpressions: DEEPSEEK_FACE_EXPRESSIONS,
    }
  }
  if ((isWhaleName || hasWhaleParams) && hasWhaleParams) {
    return {
      id: 'whale',
      displayName: '小鲸鱼',
      outfits: WHALE_OUTFITS,
      motionGroup: 'Tap',
      motionNames: WHALE_MOTION_NAMES,
    }
  }
  return {
    id: 'generic',
    displayName: modelDisplayName(url, settingName),
    outfits: [],
  }
}

/**
 * 把看板娘挂到 body 上。运行时脚本和模型都从这里按需加载，
 * 不依赖任何外部脚本目录；加载失败时静默撤回容器，不影响页面其他部分。
 */
export function mountLive2D(models: string[], compact = false): Live2dController {
  const urls = models.slice()
  let index = readModelIndex(urls)
  let model: Live2DModelLike | null = null
  let app: PixiApplicationLike | null = null
  let destroyed = false
  let loadSeq = 0
  let expressionIndex = -1
  let dialogTimer: number | undefined
  let currentProfile: ModelProfile | null = null
  let currentModelKey = ''
  let activeOutfitIndex = 0
  let resizeObserver: ResizeObserver | null = null
  let resizeRaf = 0
  let dprMedia: MediaQueryList | null = null
  let dprHandler: (() => void) | null = null
  let actionsTimer: number | undefined
  let retryTimer: number | undefined
  let retryDelay = 4000
  let canvasPointerType = ''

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

  function clearActionsTimer() {
    if (actionsTimer !== undefined) {
      window.clearTimeout(actionsTimer)
      actionsTimer = undefined
    }
  }

  function hideActions() {
    clearActionsTimer()
    container.classList.remove('is-actions-open')
  }

  function showActions(autoHide: boolean) {
    container.classList.add('is-actions-open')
    clearActionsTimer()
    if (autoHide) {
      actionsTimer = window.setTimeout(() => {
        actionsTimer = undefined
        container.classList.remove('is-actions-open')
      }, ACTIONS_AUTO_HIDE_MS)
    }
  }

  function onDocumentPointerDown(ev: PointerEvent) {
    if (!container.classList.contains('is-actions-open')) return
    const target = ev.target
    if (target instanceof Node && container.contains(target)) {
      showActions(true)
      return
    }
    hideActions()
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

  function currentDpr(): number {
    return Math.min(Math.max(window.devicePixelRatio || 1, 1), MAX_RENDER_DPR)
  }

  function canvasCssSize(): { width: number; height: number } {
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (width > 0 && height > 0) return { width, height }
    if (window.innerWidth <= MOBILE_MAX_WIDTH) return { width: 143, height: 177 }
    return { width: 225, height: 270 }
  }

  function fitModel(target: Live2DModelLike) {
    const { width, height } = canvasCssSize()
    if (width <= 0 || height <= 0) return
    const im = target.internalModel
    const modelWidth = im?.width || target.width || 1
    const modelHeight = im?.height || target.height || 1
    const scale = Math.min(width / modelWidth, height / modelHeight)
    target.scale.set(scale)
    target.x = (width - modelWidth * scale) / 2
    target.y = height - modelHeight * scale
  }

  function applyLayout() {
    if (!app || !model || destroyed) return
    const { width, height } = canvasCssSize()
    if (width <= 0 || height <= 0) return
    const dpr = currentDpr()
    try {
      const renderer = app.renderer
      if (renderer) {
        if (renderer.resolution !== dpr) renderer.resolution = dpr
        renderer.resize?.(width, height)
      }
    } catch {
      // 渲染器重建过程中可能短暂不可用
    }
    fitModel(model)
  }

  function scheduleLayout() {
    if (destroyed || resizeRaf) return
    resizeRaf = window.requestAnimationFrame(() => {
      resizeRaf = 0
      applyLayout()
    })
  }

  function watchDpr() {
    if (dprMedia || typeof window.matchMedia !== 'function') return
    try {
      dprMedia = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
      dprHandler = () => {
        if (dprMedia && dprHandler) dprMedia.removeEventListener('change', dprHandler)
        dprMedia = null
        dprHandler = null
        scheduleLayout()
        watchDpr()
      }
      dprMedia.addEventListener('change', dprHandler)
    } catch {
      dprMedia = null
      dprHandler = null
    }
  }

  // 不监听 pointermove，也不调用 model.focus()：模型保持自身物理与待机动作，不跟随鼠标/触摸。

  function ensureApp(): PixiApplicationLike {
    if (app) return app
    const PIXI = live2dGlobals().PIXI
    if (!PIXI) throw new Error('Live2D runtime unavailable')
    const { width, height } = canvasCssSize()
    const dpr = currentDpr()
    const instance = new PIXI.Application({
      view: canvas,
      transparent: true,
      autoStart: true,
      width,
      height,
      resolution: dpr,
      autoDensity: false,
    })
    try {
      const renderer = instance.renderer
      if (renderer) {
        renderer.plugins?.interaction?.destroy?.()
        renderer.resolution = dpr
        renderer.resize?.(width, height)
      }
    } catch {
      // Application 初始化尺寸失败时后续 resize 会再修正
    }
    app = instance
    return instance
  }

  function applyOutfitPreset(target: Live2DModelLike, profile: ModelProfile, outfitIndex: number) {
    const preset = profile.outfits[outfitIndex]
    if (!preset) return
    setCoreParameters(target.internalModel?.coreModel, preset.params)
  }

  function applyModelSetup(target: Live2DModelLike, profile: ModelProfile, modelKey: string) {
    const core = target.internalModel?.coreModel
    if (profile.id === 'deepseek') {
      hidePart(core, 'Part46')
    }
    if (profile.outfits.length) {
      activeOutfitIndex = readOutfitIndex(modelKey, profile.outfits.length)
      applyOutfitPreset(target, profile, activeOutfitIndex)
    } else {
      activeOutfitIndex = 0
    }
  }

  function hide() {
    restoreOnExit = false
    writePosterGirl('0')
    conceal()
  }

  function conceal() {
    hideActions()
    container.classList.add('is-hidden')
    dialog.classList.remove('active')
    if (model) {
      try {
        model.autoUpdate = false
      } catch {
        // 个别模型版本不允许改 autoUpdate，隐藏 CSS 已经足够
      }
    }
  }

  function cycleFaceExpression() {
    if (!model || !currentProfile) return
    const list = currentProfile.faceExpressions
    if (!list || !list.length) return
    expressionIndex = (expressionIndex + 1) % list.length
    const item = list[expressionIndex]
    const core = model.internalModel?.coreModel
    if (core) {
      const reset: Record<string, number> = {}
      for (const id of DEEPSEEK_FACE_PARAMS) reset[id] = 0
      setCoreParameters(core, reset)
      setCoreParameters(core, item.params)
    }
    render('表情：' + item.name)
  }

  function playWhaleMotion() {
    if (!model || !currentProfile?.motionGroup || !currentProfile.motionNames?.length) return
    const names = currentProfile.motionNames
    expressionIndex = (expressionIndex + 1) % names.length
    const motionIndex = expressionIndex
    const core = model.internalModel?.coreModel
    setCoreParameters(core, WHALE_GESTURE_DEFAULTS)
    try {
      model.internalModel?.motionManager?.stopAllMotions?.()
    } catch {
      // 停旧动作失败不影响播放新动作
    }
    try {
      model.motion?.(currentProfile.motionGroup, motionIndex)
    } catch {
      // 动作数据异常时仍保留提示
    }
    render('动作：' + names[motionIndex])
  }

  function bindCanvasClick() {
    canvas.addEventListener('click', onCanvasClick)
    canvas.addEventListener('pointerdown', onCanvasPointerDown)
  }

  function onCanvasPointerDown(ev: PointerEvent) {
    canvasPointerType = ev.pointerType || ''
  }

  function toggleTouchActions() {
    if (container.classList.contains('is-actions-open')) hideActions()
    else showActions(true)
  }

  function onCanvasClick() {
    const touch = canvasPointerType === 'touch' || canvasPointerType === 'pen'
    canvasPointerType = ''
    if (!model || !currentProfile) return
    if (currentProfile.faceExpressions?.length) {
      cycleFaceExpression()
    } else if (currentProfile.motionGroup && currentProfile.motionNames?.length) {
      playWhaleMotion()
    } else {
      const expressions = model.internalModel?.settings?.expressions ?? []
      if (!expressions.length) {
        render(['你好呀～', '今天也要开心呀～'])
      } else {
        expressionIndex = (expressionIndex + 1) % expressions.length
        const name = expressions[expressionIndex]?.Name || ''
        if (name) {
          try {
            model.expression?.(name)
          } catch {
            // 表情数据异常时仍保留提示，不让点击冒错
          }
          render('表情：' + name)
        }
      }
    }
    if (touch) toggleTouchActions()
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
      const currentApp = ensureApp()
      let next: Live2DModelLike | null = null
      let lastError: unknown = null
      for (const candidate of modelLoadUrls(urls[target])) {
        if (destroyed || seq !== loadSeq) return false
        try {
          const loaded = await loadModelWithTimeout(Live2DModel, candidate, MODEL_LOAD_TIMEOUT_MS)
          if (destroyed || seq !== loadSeq) {
            try {
              loaded.destroy?.()
            } catch {
              // 丢弃过期模型
            }
            return false
          }
          next = loaded
          break
        } catch (err) {
          lastError = err
        }
      }
      if (!next) throw lastError || new Error('Live2D model unavailable')
      const previous = model
      if (previous) {
        try {
          currentApp.stage.removeChild(previous)
        } catch {
          // 已在舞台外就不重复移除
        }
        try {
          previous.destroy?.()
        } catch {
          // 释放旧模型失败不影响新模型
        }
      }
      currentApp.stage.addChild(next)
      model = next
      controller.model = next
      currentModelKey = modelStorageKey(urls[target])
      currentProfile = resolveProfile(urls[target], next)
      applyModelSetup(next, currentProfile, currentModelKey)
      expressionIndex = -1
      fitModel(next)
      container.classList.add('pio-ready')
      retryDelay = 4000
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer)
        retryTimer = undefined
      }
      if (greet) render(greeting())
      return true
    } catch {
      container.classList.remove('pio-ready')
      if (!model) controller.model = null
      if (!destroyed && retryTimer === undefined) {
        const delay = retryDelay
        retryDelay = Math.min(60_000, Math.round(retryDelay * 1.6))
        retryTimer = window.setTimeout(() => {
          retryTimer = undefined
          if (destroyed || model) return
          if (container.classList.contains('is-hidden')) return
          void loadModel(index, false)
        }, delay)
      }
      return false
    }
  }

  function show() {
    if (destroyed) return
    restoreOnExit = false
    writePosterGirl('1')
    reveal()
  }

  function reveal() {
    container.classList.remove('is-hidden')
    if (model) {
      try {
        model.autoUpdate = true
      } catch {
        // 同上
      }
      scheduleLayout()
      return
    }
    void loadModel(index, true)
  }

  function switchModel() {
    if (destroyed) return
    if (urls.length < 2) {
      render('当前只有一个角色，没法换哦～')
      return
    }
    const nextIndex = (index + 1) % urls.length
    void loadModel(nextIndex, false).then((ok) => {
      if (!ok || destroyed) return
      index = nextIndex
      writeModelSelection(urls[index], index)
      render('换好了：' + (currentProfile?.displayName || '新角色'))
    })
  }

  function switchOutfit() {
    if (destroyed) return
    if (!model || !currentProfile) {
      render('角色还在加载中，请稍等一下～')
      return
    }
    const profile = currentProfile
    if (!profile.outfits.length) {
      render('这个角色没有可换的衣服～')
      return
    }
    activeOutfitIndex = (activeOutfitIndex + 1) % profile.outfits.length
    applyOutfitPreset(model, profile, activeOutfitIndex)
    writeOutfitIndex(currentModelKey, activeOutfitIndex)
    render('换装：' + profile.outfits[activeOutfitIndex].name)
  }

  function destroy() {
    if (destroyed) return
    destroyed = true
    loadSeq++
    clearActionsTimer()
    if (retryTimer !== undefined) {
      window.clearTimeout(retryTimer)
      retryTimer = undefined
    }
    if (dialogTimer) window.clearTimeout(dialogTimer)
    if (resizeRaf) window.cancelAnimationFrame(resizeRaf)
    resizeObserver?.disconnect()
    resizeObserver = null
    window.removeEventListener('resize', scheduleLayout)
    if (dprMedia && dprHandler) dprMedia.removeEventListener('change', dprHandler)
    dprMedia = null
    dprHandler = null
    document.removeEventListener('pointerdown', onDocumentPointerDown, true)
    canvas.removeEventListener('pointerdown', onCanvasPointerDown)
    canvas.removeEventListener('click', onCanvasClick)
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
    setCompact(next) {
      if (destroyed || next === compact) return
      compact = next
      if (compact && !container.classList.contains('is-hidden')) {
        restoreOnExit = true
        conceal()
      } else if (!compact && restoreOnExit) {
        restoreOnExit = false
        reveal()
      }
    },
    hide,
    show,
    switchModel,
    switchOutfit,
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

  const outfitButton = makeButton(
    'pio-outfit',
    '换衣服',
    '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
  )
  outfitButton.addEventListener('click', switchOutfit)
  outfitButton.addEventListener('mouseenter', () => {
    if (destroyed || !currentProfile) return
    if (!currentProfile.outfits.length) render('当前角色没有可换的衣服～')
    else render('衣服：' + currentProfile.outfits[activeOutfitIndex]?.name)
  })
  action.appendChild(outfitButton)

  const skinButton = makeButton(
    'pio-skin',
    '换角色',
    '<path d="M20 12a8 8 0 0 1-13.7 5.7L4 15"/><path d="M4 12a8 8 0 0 1 13.7-5.7L20 9"/><path d="M4 20v-5h5"/><path d="M20 4v5h-5"/>',
  )
  skinButton.addEventListener('click', switchModel)
  skinButton.addEventListener('mouseenter', () => {
    if (destroyed) return
    render(urls.length > 1 ? '换角色' : '只有一个角色哦～')
  })
  action.appendChild(skinButton)

  const closeButton = makeButton(
    'pio-close',
    '关闭看板娘',
    '<path d="M6 6l12 12"/><path d="M18 6 6 18"/>',
  )
  closeButton.addEventListener('click', hide)
  action.appendChild(closeButton)

  showButton.addEventListener('click', show)
  bindCanvasClick()
  document.addEventListener('pointerdown', onDocumentPointerDown, true)

  const saved = readPosterGirl()
  const hiddenByChoice = saved === '0' || (saved !== '1' && isMobileViewport())
  let restoreOnExit = compact && !hiddenByChoice
  const startHidden = compact || hiddenByChoice
  container.classList.toggle('is-hidden', startHidden)
  document.body.appendChild(container)

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(scheduleLayout)
    resizeObserver.observe(canvas)
  }
  window.addEventListener('resize', scheduleLayout, { passive: true })
  watchDpr()

  if (!startHidden) void loadModel(index, true)

  return controller
}
