import type { Bindings } from '../../lib/types'

export type AiCategory = 'write' | 'generate' | 'comment'

const DEFAULT_MODEL = 'gemini-2.0-flash'
const DEFAULT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

export interface GenOptions {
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
async function aiCfg(env: Bindings): Promise<AiConfig> {
  const now = Date.now()
  if (cfgCache && now < cfgCache.exp) return cfgCache.value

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
  } catch (err) {
    if (cfgCache) return cfgCache.value
    throw err
  }
}

/** 调 Gemini 生成文本。只发提示词，不发任何后台数据或凭证。 */
export async function generate(env: Bindings, prompt: string, opts: GenOptions = {}): Promise<string> {
  const cfg = await aiCfg(env)
  if (!cfg.key) throw new Error('还没有配置 Gemini 密钥')

  const model = opts.model || cfg.model || DEFAULT_MODEL
  const base = cfg.base.replace(/\/+$/, '') || DEFAULT_BASE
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
          temperature: opts.temperature ?? 0.7,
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
    // 上游失败响应可能含凭证或提示词，只返回状态码。
    const hint = res.status === 400 ? '，请检查模型及参数'
      : res.status === 401 || res.status === 403 ? '，请检查密钥及模型权限'
      : res.status === 404 ? '，请检查模型及接口地址'
      : res.status === 429 ? '，请求频率或额度受限'
      : ''
    throw new Error(`Gemini 返回 HTTP ${res.status}${hint}`)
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
