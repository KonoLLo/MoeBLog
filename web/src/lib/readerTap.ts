export function tapZone(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
      (window.visualViewport?.scale ?? 1) > 1 || window.getSelection()?.isCollapsed === false ||
      (event.target as Element).closest('a,button,input,select,textarea,[role="button"]')) return null
  const x = event.clientX / window.innerWidth
  return x < .35 ? -1 : x > .65 ? 1 : 0
}

export function tapStep(event: MouseEvent, rtl = false) {
  const direction = tapZone(event)
  if (!direction) return 0
  return rtl ? -direction : direction
}
