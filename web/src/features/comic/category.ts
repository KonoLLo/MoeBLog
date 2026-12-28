import { type ExploreTarget } from '@/lib/comicExploreTarget'
import { type CategoryPreset } from '@/lib/comicCategoryPreset'

export interface CategoryItem {
  moreTarget?: ExploreTarget
  categoryPreset?: CategoryPreset
  exploreJump?: true
  partIndex?: number
  board?: number
  kind?: 'search' | 'ranking' | 'explore'
  options?: (string | null)[]
  label: string
  category: string
  param: string | null
}

export function categoryRequest(item: CategoryItem, page: number, filters?: string[]): [string, unknown[]] {
  if (item.kind === 'search') return ['search', [item.category, Array.from(item.options ?? []), page]]
  if (item.kind === 'ranking') return ['__ranking', [item.param, page, item.board ?? 0]]
  if (item.kind === 'explore') return ['__loadExplore', [Number(item.param), page]]
  return ['__categoryComics', [item.category, item.param, page, filters]]
}
