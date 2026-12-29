import type { RuleCtx } from './sigmaRuleContext'
import { abs, splitUrlOptions, fillUrl, resolveHeaders, request } from './request'
import { isJsRule, runJsExpr } from './rules'
import { gbkFormBody } from './gbkForm'

// 搜索和发现共用请求构造。动态结果只能是地址和请求选项，不能再次成为脚本。
export async function fetchBookList(ctx:RuleCtx, urlTpl:string, key:string, page:number) {
  const {src,signal,fresh}=ctx
  if (/^@webjs:/i.test(urlTpl)) throw Error('原生能力缺失，网页书源不支持 WebView 地址')
  // 「阅读」的 JS 规则里最常见的一种是拿 baseUrl 拼路径：
  //   @js:url=baseUrl+"/so/{{key}}.html,{'method':'GET',...}
  let { url: tpl, opts } = splitUrlOptions(urlTpl)
  let scriptedBody = false
  const simple = tpl.match(/^@js:\s*url\s*=\s*baseUrl\s*\+\s*["']([^"']+)["']\s*;?\s*$/i)
  if (isJsRule(tpl) && !simple) {
    const body = fillUrl(tpl, key, page).replace(/^@js:|^<js>|<\/js>$/gi, '')
    const prefix = 'var key=' + JSON.stringify(key) + ', keyword=key, searchKey=key, page=' + JSON.stringify(page) + ', url="";\n'
    const result = await runJsExpr(ctx, prefix + body, key, src.bookSourceUrl)
    if (!result) throw new Error('书源地址脚本未返回 URL')
    const dynamic = splitUrlOptions(result)
    tpl = dynamic.url
    if (tpl !== result) {
      opts = dynamic.opts
      scriptedBody = true
    }
  }
  const url = simple ? src.bookSourceUrl.replace(/\/+$/, '') + fillUrl(simple[1],key,page)
    : abs(fillUrl(tpl,key,page),src.bookSourceUrl)

  const headers = await resolveHeaders(src, signal)
  const form = opts.method === 'POST' && opts.charset === 'gbk' &&
    /^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(opts.headers['content-type'] ?? headers['content-type'] ?? 'application/x-www-form-urlencoded')
  const text = await request(
    url,
    src.bookSourceUrl,
    {
      method: opts.method,
      body: opts.body == null ? undefined : form ? gbkFormBody(opts.body,key,page,scriptedBody) : fillUrl(opts.body,key,page),
      headers: { ...headers, ...opts.headers },
    },
    src.sourceId,
    src.bookSourceUrl,
    signal,
    fresh,
  )

  return {url,text}
}
