// 保留语言、季数和版本，只移除清晰度等展示标签。
export function titleKey(value: string) {
  return value.normalize('NFKC').toLowerCase()
    .replace(/[\s\-_·・:：,，.。!！?？'"“”‘’()（）【】[\]「」《》]/g, '')
    .replace(/高清版?|蓝光|超清|全集|完结|更新至\d+集/g, '')
}

// 只用于检索。自动换源仍由 sameEdition 校验年份、演员、语言和集数。
export function searchKey(name: string) {
  const compact = name.normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]/gu, '')
  return titleKey(compact) || compact.toLowerCase() || name.trim()
}

// 部分采集站忽略 wd，直接返回最新列表。先核对片名，再统计来源、合并和分页。
export function matchesVideoTitle(name: string, wantedKey: string, exact = false) {
  if (!wantedKey) return false
  const key = searchKey(name)
  return exact ? key === wantedKey : key.includes(wantedKey)
}
