export interface VideoTrendingItem {
  id: number
  type: 'movie' | 'tv'
  title: string
  overview: string
  year: string
  rating: number | null
  backdrop: string
  poster: string | null
}

export interface VideoTrendingResponse {
  items: VideoTrendingItem[]
}
