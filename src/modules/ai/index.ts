import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { generate } from './gemini'
import { charge, readUsage, refund } from './usage'
import { generateContent } from './content'
import { toMatchQuery, shapePost, type PostRow } from '../blog/post'

const ai = new Hono<{ Bindings: Bindings }>()

/** 输入截断，防止请求体和解析时间失控 */
const MAX_INPUT = 2000

function clip(s: string): string {
  return s.length > MAX_INPUT ? s.slice(0, MAX_INPUT) + '\n…（已截断）' : s
}

const WRITE_TASKS: Record<string, (text: string) => string> = {
  续写: (t) => `你是中文写作助手。读下面这段文字，接着往下写 200 到 400 字，保持同样的语气和风格。只输出续写的内容，不要重复原文，不要解释。\n\n${t}`,
  润色: (t) => `你是中文编辑。把下面这段文字改得更通顺流畅，保持原意和语气不变。只输出改写后的文字，不要解释。\n\n${t}`,
  缩写: (t) => `把下面这段文字压缩到原来的一半左右，保留核心信息。只输出压缩后的文字，不要解释。\n\n${t}`,
  扩写: (t) => `把下面这段文字展开到原来的一倍左右，补充细节和过渡，保持原意。只输出扩写后的文字，不要解释。\n\n${t}`,
  改语气: (t) => `把下面这段文字改写成轻松活泼的二次元口吻，可以适当用语气词，但不要改变原意。只输出改写后的文字，不要解释。\n\n${t}`,
  标题建议: (t) => `根据下面这篇文章，给出 5 个吸引人的标题。每行一个，不要序号，不要解释。\n\n${t}`,
  错别字与病句: (t) => `检查下面这段文字里的错别字和病句。逐条列出「原句 → 建议修改」。没有发现问题就输出「未发现错别字」。不要输出其他内容。\n\n${t}`,
}

/** 写作助手：只在你点击时调用，每次消耗 1 次额度 */
ai.post('/write', requireAdmin(), async (c) => {
  let body: { task?: unknown; text?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const task = String(body.task ?? '').trim()
  const text = String(body.text ?? '').trim()
  if (!text) return c.json({ error: '没有可处理的文字' }, 400)

  const usage = await charge(c.env, 'write')
  if (!usage.ok) return c.json({ error: `今日写作助手额度已用完（${usage.used}/${usage.limit}）` }, 429)

  const build = WRITE_TASKS[task]
  const prompt = build ? build(clip(text)) : `你是中文写作助手。任务：${task}。只输出结果，不要解释。\n\n${clip(text)}`

  try {
    const out = await generate(c.env, prompt, { temperature: 0.7, maxTokens: 1200 })
    return c.json({ result: out, used: usage.used, limit: usage.limit })
  } catch (e) {
    await refund(c.env, 'write')
    const msg = e instanceof Error ? e.message : '生成失败'
    return c.json({ error: msg.slice(0, 160) }, 502)
  }
})

/** 内容生成：摘要、标签、搜索描述。手动触发时返回结果，不写库 */
ai.post('/generate', requireAdmin(), async (c) => {
  let body: { title?: unknown; content?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const title = String(body.title ?? '').trim().slice(0, 160)
  const content = String(body.content ?? '').trim()
  if (!content) return c.json({ error: '正文不能为空' }, 400)

  try {
    const r = await generateContent(c.env, title, content)
    return c.json({ ...r.data, used: r.used, limit: r.limit })
  } catch (e) {
    const msg = e instanceof Error ? e.message : '生成失败'
    const status = msg.includes('额度') ? 429 : 502
    return c.json({ error: msg.slice(0, 160) }, status)
  }
})

/** 前台问答：先用 FTS5 召回候选，再让模型判断哪篇最相关并说明理由 */
ai.post('/ask', async (c) => {
  let body: { question?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const question = String(body.question ?? '').trim().slice(0, 120)
  if (!question) return c.json({ error: '问题不能为空' }, 400)

  const match = toMatchQuery(question)
  if (!match) return c.json({ error: '问题太短了' }, 400)

  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.slug, p.title, p.excerpt, p.category, p.tags, p.pinned, p.views, p.ai_summary, p.created_at
     FROM posts_fts f JOIN posts p ON p.id = f.post_id
     WHERE posts_fts MATCH ? AND p.status = 'published'
     ORDER BY rank LIMIT 6`,
  )
    .bind(match)
    .all<PostRow>()

  const candidates = (results ?? []).map(shapePost)
  if (!candidates.length) {
    return c.json({ answer: '站内没有找到相关的文章。', posts: [] })
  }

  const usage = await charge(c.env, 'search')
  if (!usage.ok) return c.json({ error: `今日问答额度已用完（${usage.used}/${usage.limit}）`, posts: candidates }, 429)

  const list = candidates.map((p, i) => `${i + 1}. 《${p.title}》\n   ${p.excerpt ?? ''}`).join('\n')
  const prompt = `你是站内助手。用户问了一个问题，下面是站内可能相关的文章列表。

用户问题：${question}

候选文章：
${list}

请用一到两句话回答用户的问题，并指出哪几篇最相关（用文章标题引用）。如果这些文章都答不上来，就说「站内没有找到相关内容」。不要编造文章里没有的信息。`

  try {
    const answer = await generate(c.env, prompt, { temperature: 0.3, maxTokens: 400 })
    return c.json({ answer, posts: candidates, used: usage.used, limit: usage.limit })
  } catch (e) {
    await refund(c.env, 'search')
    const msg = e instanceof Error ? e.message : '生成失败'
    return c.json({ error: msg.slice(0, 160), posts: candidates }, 502)
  }
})

/** 后台「测试」按钮：发一条最短提示，确认密钥和模型能用。不占每日额度（没走 charge）。 */
ai.post('/test', requireAdmin(), async (c) => {
  try {
    const text = await generate(c.env, '只回复两个字：正常', { temperature: 0, maxTokens: 8 })
    return c.json({ echo: text.slice(0, 40) })
  } catch (e) {
    const msg = e instanceof Error ? e.message : '调用失败'
    return c.json({ error: msg.slice(0, 160) }, 502)
  }
})

/** 用量 + AI 接入配置。密钥本身不回前端，只说配没配过。 */
ai.get('/usage', requireAdmin(), async (c) => {
  const usage = await readUsage(c.env)
  const { results } = await c.env.DB.prepare(
    "SELECT key, value FROM site_config WHERE key IN ('gemini_key','gemini_base','ai_model','ai_daily_limit')",
  ).all<{ key: string; value: string }>()
  const m = new Map((results ?? []).map((r) => [r.key, (r.value ?? '').trim()]))

  return c.json({
    ...usage,
    ai: {
      keyConfigured: !!m.get('gemini_key') || !!(c.env.GEMINI_API_KEY ?? '').trim(),
      keyInDb: !!m.get('gemini_key'),
      base: m.get('gemini_base') ?? c.env.GEMINI_BASE ?? '',
      model: m.get('ai_model') ?? '',
      dailyLimit: m.get('ai_daily_limit') ?? '',
    },
  })
})

export default ai
