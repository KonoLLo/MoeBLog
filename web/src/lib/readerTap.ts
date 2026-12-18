export function tapStep(event: MouseEvent, rtl = false) {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
      (window.visualViewport?.scale ?? 1) > 1 || window.getSelection()?.isCollapsed === false ||
      (event.target as Element).closest('a,button,input,select,textarea,[role="button"]')) return 0
  const x = event.clientX / window.innerWidth
  const direction = x < .35 ? -1 : x > .65 ? 1 : 0
  return rtl ? -direction : direction
}
