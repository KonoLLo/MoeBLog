export const HOME_CARD_STYLES = ['journal', 'landscape', 'glow', 'plain', 'classic'] as const
export type HomeCardStyle = typeof HOME_CARD_STYLES[number]

export function homeCardStyle(raw: unknown): HomeCardStyle {
  return HOME_CARD_STYLES.find(style => style === raw) ?? 'journal'
}

export function siteFont(raw: unknown) {
  return raw === 'system' ? 'system' : 'wenkai'
}
