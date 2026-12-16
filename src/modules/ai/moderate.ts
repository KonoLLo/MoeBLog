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
 * 额度用完或模型报错时退回关键词规则，不阻塞评论提交。
 */
export async function moderateComment(
  env: Bindings,
  author: string,
  content: string,
): Promise<{ suspicious: boolean; verdict: string }> {
  const usage = await charge(env, 'comment')
  if (!usage.ok) return { suspicious: ruleCheck(content), verdict: '规则判定' }

  try {
    const prompt = `判断下面这条评论是不是垃圾广告或人身攻击。只回答「正常」或「疑似垃圾」四个字，不要解释。

作者：${author.slice(0, 24)}
内容：${content.slice(0, 2000)}`

    const out = await generate(env, prompt, { temperature: 0.1, maxTokens: 16 })
    const suspicious = out.includes('垃圾') || ruleCheck(content)
    return { suspicious, verdict: suspicious ? '疑似垃圾' : '正常' }
  } catch {
    await refund(env, 'comment')
    return { suspicious: ruleCheck(content), verdict: '判定失败' }
  }
}
