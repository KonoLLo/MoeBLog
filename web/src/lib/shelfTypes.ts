// 阅读器与进度同步共用的前端书架类型。snapshot 和 issue 只保存在本机。
export type Picture = { chapter: string; label: string; page: number }
export type Snapshot = {
  ids: string[]
  latest: string
  checkedAt: number
  updatedAt: number
  aliases?: Record<string,string>
  inserted?: string[]
  guestPending?: string[]
  ownerPending?: string[]
}

export type Bookmark = {
  source: string; id: string; title: string; sub: string; cover?: string
  addedAt?: number; group?: string; pinned?: boolean; later?: boolean
  finished?: boolean; author?: string; tags?: string[]; pictures?: Picture[]
  snapshot?: Snapshot; issue?: string
}
