import type { GroupedVideo } from './videoResults'

export type VideoSource = GroupedVideo['sources'][number]

/** 在播放页打开期间接收搜索晚到的结果。已经取过详情的条目不重复请求。 */
export class VideoLineQueue {
  private readonly seen = new Set<string>()
  private readonly pending: VideoSource[] = []

  add(sources: VideoSource[]) {
    for (const source of sources) {
      const key = JSON.stringify([source.siteId, source.vodId])
      if (this.seen.has(key)) continue
      this.seen.add(key)
      this.pending.push(source)
    }
  }
  take() { return this.pending.splice(0, 2) }
  get remaining() { return this.pending.length }
}
