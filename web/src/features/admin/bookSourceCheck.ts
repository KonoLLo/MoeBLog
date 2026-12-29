import { api } from '@/lib/api'
import { problem, within } from '@/lib/mediaRuntime'
import { RequestLane } from '@/lib/requestBudget'
import { rememberBookDiagnostic } from '@/lib/bookDiagnostics'
import { chapterUrls, isReadableChapter } from '@/features/book/chapterChoice'
import { canSearchBook } from '@/features/book/source/search'
import { bookSourceFromRow, type SourceRow } from '@/features/book/source/fromRow'
import { bookInfo, chapterContent, chapterImageResources, explore, parseExploreUrl, search,
  sourceMediaKind, tocResult, type BookItem, type BookSource, type BookTocResult } from '@/features/book/source'
import { capability, revisionOf, type CheckReport, type CheckRow } from './sourceChecks'

const steps = { script:'书源规则', category:'分类定义', explore:'发现', search:'搜索', detail:'详情', toc:'目录', content:'正文' }
export function bookRows(): CheckRow[] {
  return Object.entries(steps).map(([key,title]) => ({ key, title, status:'waiting', text:'待检测' }))
}

export function bookAbilities(src: BookSource & { loginUrl?: string; loginUi?: string }, special: boolean) {
  const searchUrl = src.ruleSearch?.url || src.searchUrl
  const media = sourceMediaKind(src)
  return [
    capability('搜索', !!searchUrl || canSearchBook(src), canSearchBook(src), special),
    capability('分类', !!src.exploreUrl, src.enabledExplore !== false && !/^@webjs:/i.test(src.exploreUrl || '')),
    capability('发现', !!src.ruleExplore?.bookList, src.enabledExplore !== false),
    capability('详情', !!src.ruleBookInfo), capability('目录', !!src.ruleToc?.chapterList),
    capability('目录分页', !!src.ruleToc?.nextTocUrl),
    capability('正文', !!src.ruleContent?.content, media === 'text' || media === 'image'),
    capability('正文分页', !!src.ruleContent?.nextContentUrl, media === 'text'),
    capability('登录', !!(src.loginUrl || src.loginUi), false),
  ]
}

// 使用阅读器同一套解析规则，诊断配额同时计入签名、源站代理、脚本内部请求和翻页。
export async function diagnoseBook(report: CheckReport, keyword: string, signal: AbortSignal, budget: number) {
  const { target, rows } = report
  const lane = new RequestLane({ used: 0, limit: budget }, budget)
  let stopped = false
  async function step<T>(key: keyof typeof steps, enabled: boolean, run: (s: AbortSignal) => Promise<T>,
    valid: (value: T) => boolean, missing = '未配置'): Promise<T | undefined> {
    const row = rows.find(r => r.key === key)!
    if (signal.aborted || stopped || !enabled) {
      row.status = 'skip'
      row.text = signal.aborted ? '已取消' : stopped ? '已停止' : missing
      return
    }
    row.status = 'running'
    row.text = '检测中…'
    const start = performance.now()
    try {
      const result = await within(signal, 12000, active => {
        lane.attach(active)
        return run(active)
      })
      signal.throwIfAborted()
      if (lane.limited) throw Error('达到请求上限')
      const ok = valid(result)
      row.status = ok ? 'pass' : 'fail'
      row.text = ok ? '正常' : key === 'toc' && (result as BookTocResult).warning ? '内容不完整' : '规则无匹配或源站无结果'
      return result
    } catch (error) {
      row.status = signal.aborted ? 'skip' : 'fail'
      row.text = signal.aborted ? '已取消' : lane.limited ? '达到请求上限'
        : key === 'script' ? '规则读取失败' : /浏览器验证/.test(String(error)) ? '访问被拒' : problem(error)
      stopped = ['已取消','访问被拒','需要登录','达到请求上限','请求受限'].includes(row.text)
    } finally {
      row.elapsed = Math.round(performance.now() - start)
      if (budget) rememberBookDiagnostic({source:target.id, stage:row.title, state:row.text, ms:row.elapsed, at:Date.now()})
    }
  }

  const src = await step('script', true, async active => {
    const { source } = await api<{ source: SourceRow & { enabled:number } }>(
      '/api/read/admin/sources/' + target.id, { signal:active, cache:'no-store' })
    if (source.id !== target.id) throw Error('规则异常')
    const book = bookSourceFromRow(source, true)
    report.abilities = bookAbilities(book, !!source.is_special)
    report.revision = revisionOf(source.rule_json)
    if (!source.enabled || !target.enabled) { stopped = true; report.notice = '已停用，仅检查规则' }
    return book
  }, () => true)
  if (!src || !budget || stopped || signal.aborted) return

  const discover = src.enabledExplore !== false && !!src.ruleExplore?.bookList
  const categories = await step('category', discover && !!src.exploreUrl,
    active => parseExploreUrl(src, {signal:active}), list => !!list.length)
  const first = categories?.[0]
  const found = await step('explore', discover && (!!first || !src.exploreUrl),
    active => explore(src, first?.url || '', 1, {signal:active}), list => !!list.length)
  const matches = await step('search', canSearchBook(src),
    active => search(src, keyword.trim(), 1, {signal:active}), list => !!list.length,
    src.searchUrl || src.ruleSearch?.url ? '不支持' : '未配置')
  const item: BookItem | undefined = matches?.[0] ?? found?.[0]
  const info = await step('detail', !!item && !!src.ruleBookInfo,
    active => bookInfo(src, item!.url, {signal:active}), value => !!(value.name || value.tocUrl || value.author || value.intro),
    item ? '未配置' : '需手动选书')
  const directory = await step('toc', !!item && !!src.ruleToc?.chapterList,
    active => tocResult(src, item!.url, info?.tocUrl, {signal:active}),
    result => !result.warning && result.chapters.some(isReadableChapter), item ? '未配置' : '需手动选书')
  const list = directory?.chapters ?? []
  const chapter = list.find(c => isReadableChapter(c) && !c.isPay && !c.isVip)
  const next = chapter && list.slice(list.indexOf(chapter) + 1).find(isReadableChapter)
  const safe = !!chapter && (!directory?.warning || !!next || !src.ruleContent?.nextContentUrl)
  await step('content', safe && !!src.ruleContent?.content, async active => {
    if ((chapter!.mediaKind ?? sourceMediaKind(src)) === 'image') {
      return (await chapterImageResources(src, chapter!, {signal:active})).urls.length > 0
    }
    const text = await chapterContent(src, chapter!, {signal:active, nextChapterUrls:next ? chapterUrls(next) : []})
    return !!text.trim()
  }, Boolean, !chapter ? '无公开文字章节' : safe ? '未配置' : '内容不完整')
}
