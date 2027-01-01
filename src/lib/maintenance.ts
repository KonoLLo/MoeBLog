import type { Bindings } from './types'
import { SITE_DEFAULTS, getPublicSiteConfig, siteEnabled } from './site'

interface MaintenanceConfig {
  enabled: boolean
  title: string
  message: string
  siteName: string
  publicConfig?: Record<string, string>
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function maintenanceMessage(raw?: string): string {
  return raw?.trim() || SITE_DEFAULTS.maintenance_message
}

export function maintenanceApiResponse(message?: string): Response {
  return new Response(JSON.stringify({ error: maintenanceMessage(message), maintenance: true }), {
    status: 503,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

export async function readMaintenance(env: Bindings): Promise<MaintenanceConfig> {
  const publicConfig = await getPublicSiteConfig(env).catch(() => undefined)
  const raw = publicConfig ?? {}
  const title = (raw?.maintenance_title || SITE_DEFAULTS.maintenance_title).trim() || SITE_DEFAULTS.maintenance_title
  const message = maintenanceMessage(raw.maintenance_message)
  return {
    publicConfig,
    enabled: siteEnabled(raw?.maintenance_enabled, false),
    title,
    message,
    siteName: (raw?.site_name || 'MoeBLog').trim() || 'MoeBLog',
  }
}

export function renderMaintenanceHtml(cfg: MaintenanceConfig): string {
  const value = Number(cfg.publicConfig?.default_hue || '165')
  const hue = Number.isFinite(value) && value >= 0 && value <= 360 ? value : 165
  const title = escapeHtml(cfg.title)
  const message = escapeHtml(cfg.message)
  const siteName = escapeHtml(cfg.siteName)
  const systemFont = cfg.publicConfig?.site_font === 'system'
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${title} · ${siteName}</title>
${systemFont ? '' : '<link rel="stylesheet" href="/fonts/wenkai-1.7.0/lxgwwenkaigbscreen.css">'}
<style>
  *{box-sizing:border-box}
  :root{--hue:${hue};--page:oklch(97.5% .012 var(--hue));--paper:#fffefa;--ink:oklch(33% .032 var(--hue));--accent:oklch(44% .095 var(--hue));--wash:oklch(93% .033 var(--hue))}
  @media(prefers-color-scheme:dark){
    :root{--page:oklch(23% .018 var(--hue));--paper:oklch(28% .021 var(--hue));--ink:#f2f7f4;--accent:oklch(82% .098 var(--hue));--wash:oklch(36% .044 var(--hue))}
  }
  body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;
    font-family:${systemFont ? '' : '"LXGW WenKai Screen",'}system-ui,sans-serif;color:var(--ink);background:var(--page)}
  .box{width:min(560px,100%);padding:42px 32px;text-align:center;border-radius:18px;overflow-wrap:anywhere;
    background:var(--paper);border:1px solid var(--wash);box-shadow:0 3px 0 var(--wash)}
  .icon{display:inline-grid;place-items:center;width:56px;height:56px;margin-bottom:18px;border-radius:18px;
    color:var(--accent);background:var(--wash)}
  .site{margin:0 0 6px;font-size:13px;font-weight:700;letter-spacing:.08em;color:var(--accent)}
  h1{margin:0 0 12px;font-size:clamp(24px,4vw,32px);line-height:1.3;
    display:inline-block;background:linear-gradient(-2deg,transparent 8%,var(--wash) 9% 25%,transparent 26%)}
  .msg{margin:0;white-space:pre-line;font-size:15px;line-height:1.8}
  @media (max-width:480px){.box{padding:32px 20px;border-radius:20px}}
</style>
</head>
<body>
<main class="box">
  <div class="icon" aria-hidden="true"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.4 2.4-2.6-.4-.4-2.6z"/></svg></div>
  <p class="site">${siteName}</p>
  <h1>${title}</h1>
  <p class="msg">${message}</p>
</main>
</body>
</html>`
}
