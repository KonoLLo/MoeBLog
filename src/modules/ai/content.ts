import type { Bindings } from '../../lib/types'
import { invalidatePrefix } from '../../lib/cache'
import { generate, parseJson } from './gemini'
import { charge, refund } from './usage'

const MAX_INPUT = 2000

export interface Generated {
  summary: string
  tags: string[]
  seo: string
}

function clip(s: string): string {
  return s.length > MAX_INPUT ? s.slice(0, MAX_INPUT) + '\n…（已截断）' : s
}

function buildPrompt(title: string, content: string): string {
  return `你是博客编辑。根据下面的文章，输出一个 JSON 对象，包含三个字段：
- summary：150 字以内的摘要
- tags：3 到 6 个标签组成的数组
- seo：用于搜索结果的描述，60 字以内

只输出 JSON，不要代码块标记，不要解释。

标题：${title}

正文：
${clip(content)}`
}

function normalize(parsed: { summary?: string; tags?: string[]; seo?: string }): Generated {
  if (!parsed || typeof parsed !== 'object' || typeof parsed.summary !== 'string' || !parsed.summary.trim()) throw new Error('模型返回的摘要为空或格式不对')
  return {
    summary: parsed.summary.trim().slice(0, 400),
    tags: Array.isArray(parsed.tags)
      ? parsed.tags.map((t) => String(t).trim().slice(0, 24)).filter(Boolean).slice(0, 6)
      : [],
    seo: String(parsed.seo ?? '').trim().slice(0, 160),
  }
}

/** 手动生成：返回结果给前端，不写库 */
export async function generateContent(
  env: Bindings,
  title: string,
  content: string,
): Promise<{ data: Generated; used: number; limit: number }> {
  const usage = await charge(env, 'generate')
  if (!usage.ok) throw new Error(`今日内容生成额度已用完（${usage.used}/${usage.limit}）`)

  try {
    const raw = await generate(env, buildPrompt(title, content), { temperature: 0.5, maxTokens: 600 })
    const parsed = parseJson<{ summary?: string; tags?: string[]; seo?: string }>(raw)
    if (!parsed) throw new Error('模型返回的格式不对，请重试')
    return { data: normalize(parsed), used: usage.used, limit: usage.limit }
  } catch (err) {
    await refund(env, 'generate', usage.day)
    throw err
  }
}

/**
 * 发布时自动生成。不阻塞发布响应。
 * 只在文章还没有摘要时写，用户的标签和手动生成的摘要不会被覆盖。
 */
export async function autoGenerate(env: Bindings, postId: number, title: string, content: string): Promise<void> {
  let usage: Awaited<ReturnType<typeof charge>> | undefined
  try {
    const eligible = await env.DB.prepare("SELECT 1 FROM posts WHERE id = ? AND status = 'published' AND title = ? AND content = ? AND ai_summary IS NULL").bind(postId, title, content).first()
    if (!eligible) return
    usage = await charge(env, 'generate')
    if (!usage.ok) return
    const raw = await generate(env, buildPrompt(title, content), { temperature: 0.5, maxTokens: 600 })
    const parsed = parseJson<{ summary?: string; tags?: string[]; seo?: string }>(raw)
    if (!parsed) {
      await refund(env, 'generate', usage.day)
      return
    }

    const g = normalize(parsed)
    const updated = await env.DB.prepare(
      "UPDATE posts SET ai_summary = ?, ai_seo = ?, ai_generated_at = ? WHERE id = ? AND status = 'published' AND title = ? AND content = ? AND ai_summary IS NULL",
    )
      .bind(g.summary, g.seo, Math.floor(Date.now() / 1000), postId, title, content)
      .run()
    if (updated.meta.changes) await invalidatePrefix(env, 'blog-posts:')
  } catch {
    if (usage?.ok) await refund(env, 'generate', usage.day)
  }
}
