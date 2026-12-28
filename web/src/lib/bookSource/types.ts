// 书源、请求参数及列表与详情的数据结构。
import type { Chapter } from '../chapterChoice'
import type { BookMediaKind } from '../legadoAddress'

export interface BookFetchOptions {
  signal?: AbortSignal
  /** 绕过会话缓存与代理边缘缓存重新向源站取一次 */
  fresh?: boolean
  /** Internal reader context; not a network destination. */
  bookUrl?: string
  chapter?: Pick<Chapter, 'name' | 'index'>
  /** Existing directory URLs only: stop before fetching the next chapter. */
  nextChapterUrls?: readonly string[]
}

export interface BookSource {
  /** 服务端书源 ID，用于申请带源身份的转发密钥（代理据此注入配置） */
  sourceId?: number
  isSpecial?: boolean
  bookSourceType?: number
  bookSourceUrl: string
  bookSourceName?: string
  name?: string
  /** 旧版书源把搜索地址放在顶层，不在 ruleSearch 里 */
  searchUrl?: string
  /** 分类列表：「分类名::地址」一行一个，或 JSON 数组，或 @js: 脚本 */
  exploreUrl?: string
  enabledExplore?: boolean
  /** 书源自带的请求头（JSON 字符串或 @js: 脚本）。我们没有 cookie 罐，只透传、不保存 */
  header?: string
  /** 规则公共函数，执行规则 JS 前注入同一作用域 */
  jsLib?: string
  ruleSearch?: {
    url?: string
    bookList?: string
    name?: string
    author?: string
    bookUrl?: string
    coverUrl?: string
    intro?: string
    kind?: string
    lastChapter?: string
    wordCount?: string
    checkKeyWord?: string
  }
  /** 不少书源没单独配搜索，直接复用发现页的地址和规则 */
  ruleExplore?: {
    url?: string
    bookList?: string
    name?: string
    author?: string
    bookUrl?: string
    coverUrl?: string
    nextPageUrl?: string
    intro?: string
    kind?: string
    lastChapter?: string
    wordCount?: string
  }
  ruleBookInfo?: {
    init?: string
    name?: string
    author?: string
    kind?: string
    intro?: string
    coverUrl?: string
    lastChapter?: string
    updateTime?: string
    wordCount?: string
    tocUrl?: string
  }
  ruleToc?: { catalogUrl?:string; catalogPost?:string; chapterList?: string; chapterName?: string; chapterUrl?: string; reverse?: boolean; nextTocUrl?: string; isVip?: string; isPay?: string; isVolume?: string }
  ruleContent?: { content?: string; subContent?: string; replaceRegex?: string; nextContentUrl?: string; title?: string }
}

export interface BookItem {
  name: string
  author: string
  url: string
  cover: string
  mediaKind?: BookMediaKind
  /** Newly supported static signed lists must not trigger automatic detail fetches. */
  staticListOnly?: true
}

export interface BookInfo {
  name: string
  author: string
  kind: string
  intro: string
  cover: string
  lastChapter: string
  updateTime: string
  wordCount: string
  tocUrl: string
  mediaKind?: BookMediaKind
}
