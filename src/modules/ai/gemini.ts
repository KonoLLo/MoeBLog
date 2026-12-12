import type { Bindings } from '../../lib/types'

export type AiCategory = 'write' | 'generate' | 'search' | 'comment'

const DEFAULT_MODEL = 'gemini-2.0-flash'
const DEFAULT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

export interface GenOptions {
  temperature?: number
  maxTokens?: number
  model?: string
}

/** 调 Gemini 生成文本。只发提示词，不发任何后台数据或凭证。 */
export async function generate(env: Bindings, prompt: string, opts: GenOptions = {}): Promise<string> {
  const key = (env.GEMINI_API_KEY ?? '').trim()
  if (!key) throw new Error('还没有配置 Gemini 密钥')

  const model = opts.model ?? (await readModel(env)) ?? DEFAULT_MODEL
  const base = (env.GEMINI_BASE ?? '').trim().replace(/\/+$/, '') || DEFAULT_BASE
  const res = await fetch(`${base}/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: opts.temperature ?? 0.7,
        maxOutputTokens: opts.maxTokens ?? 1024,
      },
    }),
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

async function readModel(env: Bindings): Promise<string | null> {
  const row = await env.DB.prepare("SELECT value FROM site_config WHERE key = 'ai_model'").first<{ value: string }>()
  return row?.value?.trim() || null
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
