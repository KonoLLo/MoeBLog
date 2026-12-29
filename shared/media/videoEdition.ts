/** 仅保存核对版本所需的字段，不保存播放地址。 */
export interface SavedVideoEdition {
  year: string
  actors: string
  language: string
  count: number
}

export function savedVideoEdition(input: unknown): SavedVideoEdition | undefined {
  if (!input || typeof input !== 'object') return
  const { year, actors, language, count } = input as SavedVideoEdition
  if (typeof year !== 'string' || year.length > 32 || typeof actors !== 'string' || actors.length > 200 ||
    typeof language !== 'string' || language.length > 64 || !Number.isSafeInteger(count) || count <= 0 || count > 100_000) return
  return { year, actors, language, count }
}
