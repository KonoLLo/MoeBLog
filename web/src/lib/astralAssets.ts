import { publicAssetUrl } from '@/lib/assets'

const astralUrl = (file: string) => publicAssetUrl('/deco/astral/' + file)

export const astralAssets = {
  sceneDesktop: astralUrl('astral-scene-desktop.webp'),
  sceneMobile: astralUrl('astral-scene-mobile.webp'),
  stardust: astralUrl('stardust-overlay.png'),
  ring: astralUrl('astrolabe-ring.png'),
  gate: astralUrl('moon-gate.png'),
  guide: astralUrl('guide-girl.png'),
  emblem: astralUrl('astral-emblem.png'),
  portalLight: astralUrl('portal-light.png'),
} as const

export const astralBackgroundStyle = {
  '--astral-scene-desktop': `url("${astralAssets.sceneDesktop}")`,
  '--astral-scene-mobile': `url("${astralAssets.sceneMobile}")`,
  '--astral-stardust': `url("${astralAssets.stardust}")`,
} as const
