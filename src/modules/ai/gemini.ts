import type { Bindings } from '../../lib/types'

export type AiCategory = 'write' | 'generate' | 'comment'

const DEFAULT_MODEL = 'gemini-2.0-flash'
const DEFAULT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

export interface GenOptions {
  temperature?: number
  maxTokens?: number
  model?: string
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
  const res = await fetch(`${base}/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: opts.temperature ?? 0.7,
        maxOutputTokens: opts.maxTokens ?? 1024,
      },
    }),
    signal: AbortSignal.timeout(30_000),
  })

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 120)
    throw new Error(`Gemini 返回 ${res.status}：${detail}`)
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
  }
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text
  if (!text) throw new Error('Gemini 没有返回内容')
  return text.trim()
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
