import type { Bindings } from '../../lib/types'
import { generate } from './gemini'
import { charge, refund } from './usage'

const SPAM = /(微信|加我|日入|兼职|博彩|裸聊|代刷|免费领)/

function ruleCheck(content: string): boolean {
  const links = (content.match(/https?:\/\//g) ?? []).length
  return SPAM.test(content) || links > 2
}

/**
 * 评论智能审核。新评论入库时调用一次，疑似垃圾进待审队列。
 * 额度用完时退回关键词规则；模型或数据库报错时进入待审，不阻塞评论提交。
 */
export async function moderateComment(
  env: Bindings,
  author: string,
  content: string,
): Promise<{ suspicious: boolean; verdict: string }> {
  let usage: Awaited<ReturnType<typeof charge>> | undefined
  try {
    usage = await charge(env, 'comment')
    if (!usage.ok) return { suspicious: ruleCheck(content), verdict: '规则判定' }
    const prompt = `判断下面这条评论是不是垃圾广告或人身攻击。只回答「正常」或「疑似垃圾」四个字，不要解释。

作者：${author.slice(0, 24)}
内容：${content.slice(0, 2000)}`

    const out = await generate(env, prompt, { temperature: 0.1, maxTokens: 16 })
    const verdict = out.trim()
    if (verdict !== '正常' && verdict !== '疑似垃圾') return { suspicious: true, verdict: '判定失败' }
    const suspicious = verdict === '疑似垃圾' || ruleCheck(content)
    return { suspicious, verdict: suspicious ? '疑似垃圾' : '正常' }
  } catch {
    if (usage?.ok) await refund(env, 'comment', usage.day)
    return { suspicious: true, verdict: '判定失败' }
  }
}
