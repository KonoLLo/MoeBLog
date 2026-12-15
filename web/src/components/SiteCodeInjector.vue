<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { SITE_DEFAULTS, loadSiteConfig, siteFlag, useSiteConfig } from '@/lib/siteConfig'

const route = useRoute()
const router = useRouter()
const cfg = useSiteConfig()
const ready = ref(false)

const allowed = computed(
  () =>
    route.meta.chrome !== false &&
    route.meta.shell !== 'workspace' &&
    !route.path.startsWith('/admin'),
)

const ATTR = 'data-moeblog-code'
let appliedSig = ''

function mark<T extends Element>(el: T, key: string): T {
  el.setAttribute(ATTR, key)
  return el
}

function clearInjected() {
  document.querySelectorAll(`[${ATTR}]`).forEach((el) => el.remove())
}

function createScript(key: string, code: string): HTMLScriptElement {
  const s = document.createElement('script')
  mark(s, key)
  s.textContent = code
  return s
}

function appendHtml(target: HTMLElement, key: string, raw: string) {
  const code = raw.trim()
  if (!code) return
  if (!/<\/?[a-z][^>]*>/i.test(code)) {
    target.appendChild(createScript(key, code))
    return
  }
  const tpl = document.createElement('template')
  tpl.innerHTML = code
  for (const node of Array.from(tpl.content.childNodes)) {
    if (node.nodeType !== Node.ELEMENT_NODE) continue
    const el = node as Element
    if (el.tagName.toLowerCase() === 'script') {
      const script = document.createElement('script')
      mark(script, key)
      for (const attr of Array.from(el.attributes)) script.setAttribute(attr.name, attr.value)
      script.textContent = el.textContent || ''
      target.appendChild(script)
    } else {
      target.appendChild(mark(el.cloneNode(true) as Element, key))
    }
  }
}

function inject() {
  const c = cfg.value
  const customOn = siteFlag(c.custom_code_enabled, SITE_DEFAULTS.customCodeEnabled)
  const analyticsOn = siteFlag(c.analytics_enabled, SITE_DEFAULTS.analyticsEnabled)

  const verifies = [
    { key: 'site_verify_google', name: 'google-site-verification', code: 'verify_google' },
    { key: 'site_verify_bing', name: 'msvalidate.01', code: 'verify_bing' },
    { key: 'site_verify_baidu', name: 'baidu-site-verification', code: 'verify_baidu' },
  ] as const
  for (const v of verifies) {
    const content = (c[v.key] || '').trim()
    if (!content) continue
    const meta = mark(document.createElement('meta'), v.code)
    meta.setAttribute('name', v.name)
    meta.setAttribute('content', content)
    document.head.appendChild(meta)
  }

  if (customOn) {
    const css = (c.custom_css || '').trim()
    if (css) {
      const style = mark(document.createElement('style'), 'custom_css')
      style.textContent = css
      document.head.appendChild(style)
    }
    const js = (c.custom_js || '').trim()
    if (js) document.body.appendChild(createScript('custom_js', js))
  }

  if (analyticsOn) {
    appendHtml(document.head, 'analytics_head', c.analytics_head || '')
    appendHtml(document.body, 'analytics_body', c.analytics_body || '')
  }
}

function apply() {
  if (!ready.value || !allowed.value) {
    if (appliedSig) clearInjected()
    appliedSig = ''
    return
  }
  const c = cfg.value
  const sig = JSON.stringify([
    c.custom_code_enabled,
    c.analytics_enabled,
    c.custom_css,
    c.custom_js,
    c.analytics_head,
    c.analytics_body,
    c.site_verify_google,
    c.site_verify_bing,
    c.site_verify_baidu,
  ])
  if (sig === appliedSig) return
  clearInjected()
  appliedSig = sig
  inject()
}

watch([allowed, cfg], apply, { deep: true })
onMounted(async () => {
  await router.isReady()
  await loadSiteConfig()
  ready.value = true
  apply()
})
</script>

<template>
  <span class="hidden" aria-hidden="true"></span>
</template>
