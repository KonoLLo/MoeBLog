<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { api } from '@/lib/api'
import { measure, problem, samples, within } from '@/lib/mediaRuntime'
import { probeStream } from '@/lib/videoQuality'
import type { BookSource } from '@/lib/bookSource'
import type { Chapter, Comic } from '@/lib/comicWorker'

type Kind = '视频' | '小说' | '漫画'
interface Row {
  id: number
  name: string
  source_key?: string
  rule_json?: string
  source_url?: string
  script?: string
  has_token?: number
  has_cookie?: number
}
const kind = ref<Kind>('视频')
const rows = ref<Row[]>([])
const keyword = ref('')
const deep = ref(false)
const busy = ref(false)
const note = ref('')
const records = ref(samples())
let controller: AbortController | undefined
function stop() {
  controller?.abort()
  busy.value = false
}
function resetSelection() {
  rows.value = []
  note.value = ''
  deep.value = false
}
function cancelCheck() {
  stop()
  note.value = '已取消'
}
onBeforeUnmount(stop)
async function list() {
  stop()
  const { signal } = (controller = new AbortController())
  busy.value = true
  rows.value = []
  note.value = ''
  try {
    const path =
      kind.value === '视频' ? 'video/sites' : kind.value === '小说' ? 'read/sources' : 'comic/sources?v=3'
    const r = await within(signal, 12000, (s) =>
      api<{ sites?: Row[]; sources?: Row[] }>('/api/' + path, { signal: s }),
    )
    if (signal.aborted) return
    rows.value = r.sites ?? r.sources ?? []
    if (!rows.value.length) note.value = '没有已启用的源'
  } catch (e) {
    if (!signal.aborted) note.value = problem(e)
  } finally {
    if (!signal.aborted) busy.value = false
  }
}

async function check(row: Row) {
  if (busy.value || !keyword.value.trim()) return
  const { signal } = (controller = new AbortController())
  const term = keyword.value.trim()
  busy.value = true
  note.value = ''
  async function step<T>(name: string, run: (s: AbortSignal) => Promise<T>, valid?: (value: T) => boolean, timeout = 15000) {
    signal.throwIfAborted()
    note.value = '正在检查 ' + name
    const data = await measure(kind.value, row.id, name, () => within(signal, timeout, run), valid)
    records.value = samples()
    if (valid && !valid(data)) throw Error('empty')
    return data
  }
  try {
    if (kind.value === '视频') {
      const search = await step(
        '搜索',
        (s) =>
          api<{ items: { vodId: string }[] }>(
            '/api/video/search?q=' + encodeURIComponent(term) + '&ids=' + row.id,
            { signal: s },
          ),
        (x) => !!x.items?.length,
      )
      const detail = await step(
        '选集',
        (s) =>
          api<{ detail: { sources: { episodes: { url: string }[] }[] } }>(
            '/api/video/detail?compact=1&site=' + row.id + '&id=' + encodeURIComponent(search.items[0].vodId),
            { signal: s },
          ),
        (x) => !!x.detail?.sources?.[0]?.episodes.length,
      )
      if (deep.value) await step('首段直测', (s) => probeStream(detail.detail.sources[0].episodes[0].url, s))
    } else if (kind.value === '小说') {
      const book = await import('@/lib/bookSource')
      const src: BookSource = await step('规则', async () => {
        const rule = JSON.parse(row.rule_json || '{}')
        return {...rule, sourceId:row.id, bookSourceUrl:rule.bookSourceUrl || row.source_url || ''}
      })
      let sample: Awaited<ReturnType<typeof book.explore>>[number] | undefined
      let partial = false
      if (deep.value && src.ruleExplore?.bookList) {
        try {
          const cats = await step('分类', s => book.parseExploreUrl(src, {signal:s, fresh:true}))
          const entries = await step('发现', s => book.explore(src, cats[0]?.url || '', 1, {signal:s, fresh:true}),
            items => !!items.length)
          sample = entries[0]
        } catch {
          signal.throwIfAborted()
          partial = true
        }
      }
      const results = await step(
        '搜索',
        (s) => book.search(src, term, 1, { signal: s, fresh: true }),
        (x) => !!x.length,
      ).catch(error => {
        signal.throwIfAborted()
        if (!sample) throw error
        partial = true
        return [sample]
      })
      const url = results[0].url
      const info = src.ruleBookInfo
        ? await step('详情', (s) => book.bookInfo(src, url, { signal: s, fresh: true }))
        : null
      const chapters = await step(
        '目录',
        (s) => book.toc(src, url, info?.tocUrl, { signal: s, fresh: true }),
        (x) => !!x.length,
      )
      if (deep.value)
        await step(
          '正文',
          (s) => book.chapterContent(src, chapters[0], { signal: s, fresh: true }),
          (x) => !!x.trim(),
        )
      if (partial && !signal.aborted) {
        note.value = '部分步骤未通过，请查看记录。样本首章已读取'
        return
      }
    } else {
      const c = await import('@/lib/comicWorker')
      const configuredKey = row.source_key!
      const initialized = await step(
        '初始化',
        (s) => c.loadSources([{ key: configuredKey, script: row.script!, hasToken: !!row.has_token, hasCookie: !!row.has_cookie }], s),
        (x) => !!x.loaded[0]?.key,
      )
      // 脚本注册后返回的 key 可能和数据库中的标识不同。
      const key = initialized.loaded[0].key
      const call = <T,>(method: string, args: unknown[], s: AbortSignal) =>
        c.callSource<T>(key, method, args, undefined, s, { fresh: true })
      const probe = deep.value ? await import('@/lib/comicProbe') : null
      let catalog: Comic | null = null
      let partial = false
      if (probe) {
        try {
          catalog = await step('分类或发现', s => probe.probeCatalog(key, s), x => !!x)
        } catch {
          signal.throwIfAborted()
          partial = true
        }
      }
      const hits = await step(
        '搜索',
        (s) => call<{ comics: Comic[] }>('search', [term, [], 1], s),
        (x) => !!x?.comics?.length,
      ).catch(error => {
        signal.throwIfAborted()
        if (!catalog) throw error
        partial = true
        return { comics: [catalog] }
      })
      const id = hits.comics[0].id
      const detail = await step(
        '详情',
        (s) => call<Comic>('loadComicDetails', [id], s),
        (x) => !!x?.title,
      )
      const list = await step(
        '目录',
        (s) => call<{ episodes: Chapter[] }>('loadEpisodes', [id], s),
        (x) => !!x?.episodes?.length || detail.chapters === undefined,
      )
      const ep = list?.episodes?.[0]
      if (probe) {
        const epId = ep?.single ? null : ep?.id ?? ep?.url ?? ep?.title ?? id
        const pages = await step(
          '图片列表',
          s => call<{ images: string[] }>('loadImages', [id, epId], s),
          x => !!x?.images?.[0],
        )
        const route = await step('首图解码', s => probe.probeFirstImage(key, id, epId, pages.images[0], s), undefined, 25000)
        if (!signal.aborted) note.value = (partial ? '部分步骤未通过，请查看记录。' : '') + '首图已解码（' + route + '）'
        return
      }
    }
    if (!signal.aborted) note.value = '已完成所选步骤'
  } catch (e) {
    if (!signal.aborted)
      note.value = String(e) === 'Error: empty' ? '结果为空，建议先更换已知存在的关键词' : problem(e)
  } finally {
    if (!signal.aborted) {
      busy.value = false
      records.value = samples()
    }
  }
}
</script>
<template>
  <section class="flex flex-col gap-4">
    <div class="card p-5">
      <h2 class="h-sec">源诊断</h2>
      <p class="my-3 text-sm text-dim">
        手动检查一个已启用的源，依次测试搜索结果的第一项和目录。漫画深度检测会额外加载一张正文图。搜索失败时会用分类样本继续检查。只在本标签页保存最近 80 条阶段记录。
      </p>
      <div class="flex flex-wrap gap-2">
        <select class="input !w-auto" v-model="kind" :disabled="busy" @change="resetSelection">
          <option>视频</option>
          <option>小说</option>
          <option>漫画</option>
        </select>
        <button class="btn btn-soft" :disabled="busy" @click="list">获取源列表</button>
        <input v-model="keyword" class="input !w-auto" :disabled="busy" placeholder="已知存在的作品名" />
        <label class="flex items-center gap-1 text-sm"
          ><input type="checkbox" v-model="deep" :disabled="busy" />追加{{
            kind === '视频' ? '首段直测' : kind === '漫画' ? '分类、图片列表和首图解码' : '分类、发现和首章正文'
          }}</label
        >
        <button v-if="busy" class="btn btn-ghost" @click="cancelCheck">取消</button>
      </div>
      <p role="status" class="my-3 text-sm">{{ note }}</p>
      <div class="flex flex-wrap gap-2">
        <button
          v-for="r in rows"
          :key="r.id"
          class="chip"
          :disabled="busy || !keyword.trim()"
          @click="check(r)"
        >
          检查 #{{ r.id }} {{ r.name || r.source_key }}
        </button>
      </div>
    </div>
    <div class="card p-5 overflow-auto">
      <h3 class="h-sec mb-3">本次会话</h3>
      <p v-if="!records.length" class="text-dim">暂无记录。先获取源列表，输入作品名，再选择要检查的源。</p>
      <table v-else class="w-full text-left text-sm whitespace-nowrap">
        <thead>
          <tr>
            <th>时间</th>
            <th>类型 / 编号</th>
            <th>步骤</th>
            <th>结果</th>
            <th>耗时</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(r, i) in records" :key="i" class="border-b border-line">
            <td class="py-2">{{ new Date(r.at).toLocaleTimeString() }}</td>
            <td>{{ r.type }} #{{ r.source }}</td>
            <td>{{ r.stage }}</td>
            <td :class="r.state === '正常' ? 'text-primary' : 'text-err'">{{ r.state }}</td>
            <td>{{ r.ms }} ms</td>
          </tr>
        </tbody>
      </table>
      <p class="mt-3 text-xs text-dim">
        直测失败可能由跨域限制引起。目录为空也可能是单话作品。记录含缓存命中耗时，不能代替完整播放测试。
      </p>
    </div>
  </section>
</template>
