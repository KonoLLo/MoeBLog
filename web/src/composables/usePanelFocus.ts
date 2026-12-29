import { watch, type Ref } from 'vue'

// Keep keyboard navigation in the active panel. SelectMenu handles its own
// teleported list and returns focus to its trigger on close.
export function usePanelFocus(panel: Ref<HTMLElement | null>) {
  watch(panel, (element, _, cleanup) => {
    if (!element) return
    const previous = document.activeElement
    function onTab(e: KeyboardEvent) {
      if (e.key !== 'Tab' || !element || e.defaultPrevented) return
      const controls = Array.from(element.querySelectorAll<HTMLElement>(
        'button:enabled, input:enabled, select:enabled, a[href], summary',
      )).filter(el => el.getClientRects().length && el.tabIndex >= 0)
      const first = controls[0], last = controls[controls.length - 1]
      if (first && (e.shiftKey ? first : last) === document.activeElement) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
    element.addEventListener('keydown', onTab)
    element.querySelector('button')?.focus({ preventScroll: true })
    cleanup(() => {
      element.removeEventListener('keydown', onTab)
      if (previous instanceof HTMLElement && previous.isConnected &&
          (element.contains(document.activeElement) || document.activeElement === document.body)) {
        previous.focus({ preventScroll: true })
      }
    })
  }, { flush: 'post' })
}
