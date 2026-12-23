/** Dedicated Legado audio sources are retired. Missing type, text, image and
 * mixed ordinary rules remain compatible. Never inspect script text for media. */
export const BOOK_NON_AUDIO_SQL =
  "(CASE WHEN json_valid(rule_json) THEN COALESCE(CAST(json_extract(rule_json, '$.bookSourceType') AS NUMERIC), 0) <> 1 ELSE 1 END)"

export function isDedicatedAudioBookSource(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const type = (raw as { bookSourceType?: unknown }).bookSourceType
  return type === true || ((typeof type === 'number' || typeof type === 'string') && Number(type) === 1)
}

export function isDedicatedAudioBookRule(raw: string): boolean {
  try { return isDedicatedAudioBookSource(JSON.parse(raw)) } catch { return false }
}
