import { onBeforeUnmount, onMounted, ref } from 'vue'

/** System preferences govern optional effects only; stored site/player preferences are untouched. */
export function useAmbientPolicy() {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const connection = (navigator as Navigator & {connection?: EventTarget & {saveData?: boolean}}).connection
  const reduced = ref(motion.matches)
  const saveData = ref(!!connection?.saveData)
  const visible = ref(!document.hidden)
  function sync() {
    reduced.value = motion.matches
    saveData.value = !!connection?.saveData
    visible.value = !document.hidden
  }
  onMounted(() => {
    if (motion.addEventListener) motion.addEventListener('change', sync)
    else motion.addListener(sync)
    connection?.addEventListener?.('change', sync)
    document.addEventListener('visibilitychange', sync)
    sync()
  })
  onBeforeUnmount(() => {
    if (motion.removeEventListener) motion.removeEventListener('change', sync)
    else motion.removeListener(sync)
    connection?.removeEventListener?.('change', sync)
    document.removeEventListener('visibilitychange', sync)
  })
  return { reduced, saveData, visible }
}
