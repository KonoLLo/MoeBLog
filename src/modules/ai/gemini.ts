import type { Bindings } from '../../lib/types'

export type AiCategory = 'write' | 'generate' | 'comment'

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite'
const DEFAULT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

interface GenOptions {
  temperature?: number
  maxTokens?: number
  model?: string
  connectionTest?: boolean
}

type AiConfig = { key: string; base: string; model: string }
let cfgCache: { value: AiConfig; exp: number } | null = null
const CFG_TTL_MS = 30_000

export function invalidateAiConfig(): void {
  cfgCache = null
}

/** 后台填的优先，环境变量兜底：Cloudflare 上加 secret 要进控制台，不该卡住配置 */
async function aiCfg(env: Bindings, fresh = false): Promise<AiConfig> {
  const now = Date.now()
  if (!fresh && cfgCache && now < cfgCache.exp) return cfgCache.value

  try {
    const { results } = await env.DB.prepare(
      "SELECT key, value FROM site_config WHERE key IN ('gemini_key','gemini_base','ai_model')",
    ).all<{ key: string; value: string }>()
    const m = new Map((results ?? []).map((r) => [r.key, r.value]))
    const pick = (k: string, fromEnv?: string) => ((m.get(k) ?? '').trim() || (fromEnv ?? '').trim())
    const value = {
      key: pick('gemini_key', env.GEMINI_API_KEY),
      base: pick('gemini_base', env.GEMINI_BASE),
      model: pick('ai_model'),
    }
    cfgCache = { value, exp: now + CFG_TTL_MS }
    return value
  } catch {
    if (!fresh && cfgCache) return cfgCache.value
    throw new Error('无法读取 AI 配置，请稍后重试')
  }
}

// 仅用上游错误做分类，绝不把响应原文、密钥、提示词或请求地址传回客户端。
async function failureHint(res: Response): Promise<string> {
  if (res.status === 404) return '找不到模型，请核对模型名和接口地址'
  if (res.status === 429) return '上游请求过多或额度已用完'
  if (![400, 401, 403].includes(res.status)) return '上游服务暂时不可用'
  let detail = ''
  try {
    const { error } = await res.json() as {
      error?: { status?: string; message?: string; details?: { reason?: string }[] }
    }
    const reasons = Array.isArray(error?.details) ? error.details.map(d => d?.reason) : []
    detail = [error?.status, error?.message, ...reasons].join(' ').toLowerCase()
  } catch { /* 中转服务可能没有返回 JSON */ }
  if (/api_key_(invalid|expired)|api key (not valid|is invalid|expired|was reported as leaked)|invalid api key/.test(detail))
    return '密钥无效或已失效，请在 Google AI Studio 检查密钥'
  if (/api_key_\w+_blocked|unrestricted (standard |api )?keys?|refer(r)?er.*blocked/.test(detail))
    return '密钥的使用限制不允许本次调用，请检查 API 和访问来源限制'
  if (/service_disabled|has not been used in project/.test(detail)) return '请在密钥所属项目中启用 Gemini API'
  if (/free tier is not available|billing|payment required/.test(detail)) return '当前项目或地区不满足免费使用条件，请检查计费状态'
  if (/user location|unsupported_country|location is not supported|region is not supported/.test(detail))
    return 'Gemini 不支持本次请求所在地区，请核对服务可用地区'
  if (/temperature|top[_ ]?[kp]\b/.test(detail)) return '模型不接受当前采样参数'
  if (/max[_ ]?output[_ ]?tokens|thinking[_ ]?(level|config|budget)/.test(detail)) return '请检查模型的输出长度和思考参数'
  if (/model.*(not found|not supported|unavailable|invalid)|invalid model/.test(detail))
    return '模型不存在或不支持文本生成，请核对模型名和接口版本'
  if (detail.includes('failed_precondition')) return '项目未满足调用条件，请检查 AI Studio 的项目状态和地区'
  if (res.status === 401 || res.status === 403) return '请检查密钥与模型访问权限'
  if (detail.includes('invalid_argument')) return '请求参数无效，请核对模型名、接口版本和参数'
  return '上游拒绝了请求，未识别到具体原因'
}

export async function generate(env: Bindings, prompt: string, opts: GenOptions = {}): Promise<string> {
  const cfg = await aiCfg(env, opts.connectionTest)
  if (!cfg.key) throw new Error('还没有配置 Gemini 密钥')

  const model = (opts.model || cfg.model || DEFAULT_MODEL).replace(/^models\//, '')
  const base = cfg.base.replace(/\/+$/, '') || DEFAULT_BASE
  // Gemini 3.5 起不再推荐显式指定采样参数。连通性测试也不需要指定温度。
  const useTemperature = !opts.connectionTest && !/^gemini-(?:3\.[5-9]|[4-9]|helium)(?:[.-]|$)/i.test(model)
  // 新模型默认会先思考，连通性测试只需要最轻量的回答。
  // 仅为官方文档明确支持的模型设置 thinkingLevel，未知或旧模型保持原配置。
  const thinkingLevel = opts.connectionTest
    ? model === 'gemini-helium' ? 'MINIMAL' : model === 'gemini-4-hydrogen' ? 'LOW' : undefined
    : undefined
  let res: Response
  try {
    res = await fetch(`${base}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          ...(useTemperature ? { temperature: opts.temperature ?? 0.7 } : {}),
          maxOutputTokens: opts.maxTokens ?? 1024,
          ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
        },
      }),
      signal: AbortSignal.timeout(30_000),
    })
  } catch (e) {
    throw new Error(e instanceof Error && e.name === 'TimeoutError'
      ? 'Gemini 请求超时'
      : '无法连接 Gemini 服务')
  }

  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}，${await failureHint(res)}`)
  }

  let data: {
    candidates?: Array<{
      finishReason?: unknown
      content?: { parts?: Array<{ text?: unknown; thought?: unknown }> }
    }>
    promptFeedback?: { blockReason?: unknown }
  } | null
  try {
    data = await res.json() as typeof data
  } catch {
    throw new Error('Gemini 返回了无效的 JSON')
  }
  const block = data?.promptFeedback?.blockReason
  if (typeof block === 'string' && block && block !== 'BLOCK_REASON_UNSPECIFIED') {
    throw new Error('Gemini 请求被内容过滤规则拦截')
  }
  const candidate = Array.isArray(data?.candidates) ? data.candidates[0] : undefined
  const reason = candidate?.finishReason
  if (typeof reason === 'string' && [
    'SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII',
    'IMAGE_SAFETY', 'IMAGE_PROHIBITED_CONTENT', 'IMAGE_RECITATION', 'ESCALATION', 'PUP_LIMITED_DISABLED',
  ].includes(reason)) {
    throw new Error('Gemini 回复被内容过滤规则拦截')
  }
  const parts = candidate?.content?.parts
  const text = Array.isArray(parts)
    ? parts.map((part) => part?.thought !== true && typeof part?.text === 'string' ? part.text : '').join('').trim()
    : ''
  if (text) return text
  if (reason === 'MAX_TOKENS' || reason === 'CONTINUATION') {
    throw new Error('Gemini 已用完输出额度，未生成可见文本')
  }
  throw new Error('Gemini 没有返回可见文本')
}

/** 从模型回复里抠出 JSON。模型经常在 JSON 外面包一层代码块。 */
export function parseJson<T>(raw: string): T | null {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  const start = cleaned.search(/[[{]/)
  const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'))
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as T
  } catch {
    return null
  }
}
