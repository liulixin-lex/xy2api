/**
 * Platform colours (round 11, C1): every platform's colour is a token in styles/category.css — --plat-<id> for a dot,
 * a bar or an icon, --plat-<id>-ink for words, --plat-<id>-soft for a wash — in both themes; elements styled in CSS
 * take the same tokens through data-pf="<id>" (theme/accents.css). The class helpers below are the ones the pages use;
 * each class is written out in full so Tailwind finds it. Platforms registered only on the server (see
 * constants/platformCatalog) take the neutral --plat-default tokens.
 */

import { getPlatformSpec } from '@/constants/platformCatalog'

export type Platform =
  | 'anthropic'
  | 'openai'
  | 'antigravity'
  | 'gemini'
  | 'grok'
  | 'kimi'
  | 'zhipu'
  | 'deepseek'
  | 'minimax'
  | 'opencode_go'
  | 'typesafe'
  | 'command_code'
  | 'cline'
  | 'composite'

const PLATFORMS: readonly Platform[] = ['anthropic', 'openai', 'antigravity', 'gemini', 'grok', 'kimi', 'zhipu', 'deepseek', 'minimax', 'opencode_go', 'typesafe', 'command_code', 'cline', 'composite']

function isPlatform(p: string): p is Platform {
  return (PLATFORMS as readonly string[]).includes(p)
}

/** The platform's token id: its own id when it has colours, otherwise 'default' (var(--plat-<id>…)). */
export function platformToken(p: string): Platform | 'default' {
  return isPlatform(p) ? p : 'default'
}

// ── Light badge: the platform's wash and words ─────────────────────
const BADGE_LIGHT: Record<Platform, string> = {
  anthropic: 'bg-(--plat-anthropic-soft) text-(--plat-anthropic-ink)',
  openai: 'bg-(--plat-openai-soft) text-(--plat-openai-ink)',
  antigravity: 'bg-(--plat-antigravity-soft) text-(--plat-antigravity-ink)',
  gemini: 'bg-(--plat-gemini-soft) text-(--plat-gemini-ink)',
  grok: 'bg-(--plat-grok-soft) text-(--plat-grok-ink)',
  kimi: 'bg-(--plat-kimi-soft) text-(--plat-kimi-ink)',
  zhipu: 'bg-(--plat-zhipu-soft) text-(--plat-zhipu-ink)',
  deepseek: 'bg-(--plat-deepseek-soft) text-(--plat-deepseek-ink)',
  minimax: 'bg-(--plat-minimax-soft) text-(--plat-minimax-ink)',
  opencode_go: 'bg-(--plat-opencode_go-soft) text-(--plat-opencode_go-ink)',
  typesafe: 'bg-(--plat-typesafe-soft) text-(--plat-typesafe-ink)',
  command_code: 'bg-(--plat-command_code-soft) text-(--plat-command_code-ink)',
  cline: 'bg-(--plat-cline-soft) text-(--plat-cline-ink)',
  composite: 'bg-(--plat-composite-soft) text-(--plat-composite-ink)',
}
const BADGE_LIGHT_DEFAULT = 'bg-(--plat-default-soft) text-(--plat-default-ink)'

// ── Text: words in the platform's ink (a price, a label) ───────────
const TEXT: Record<Platform, string> = {
  anthropic: 'text-(--plat-anthropic-ink)',
  openai: 'text-(--plat-openai-ink)',
  antigravity: 'text-(--plat-antigravity-ink)',
  gemini: 'text-(--plat-gemini-ink)',
  grok: 'text-(--plat-grok-ink)',
  kimi: 'text-(--plat-kimi-ink)',
  zhipu: 'text-(--plat-zhipu-ink)',
  deepseek: 'text-(--plat-deepseek-ink)',
  minimax: 'text-(--plat-minimax-ink)',
  opencode_go: 'text-(--plat-opencode_go-ink)',
  typesafe: 'text-(--plat-typesafe-ink)',
  command_code: 'text-(--plat-command_code-ink)',
  cline: 'text-(--plat-cline-ink)',
  composite: 'text-(--plat-composite-ink)',
}
const TEXT_DEFAULT = 'text-(--plat-default-ink)'

export function platformBadgeLightClass(p: string): string {
  return isPlatform(p) ? BADGE_LIGHT[p] : BADGE_LIGHT_DEFAULT
}

export function platformTextClass(p: string): string {
  return isPlatform(p) ? TEXT[p] : TEXT_DEFAULT
}

/** 平台展示名：来自平台清单（后端 domain/platforms.go），新登记的平台同样适用。 */
export function platformLabel(p: string): string {
  if (p === 'composite') return 'Composite'
  return getPlatformSpec(p)?.display_name ?? (p || 'API')
}
