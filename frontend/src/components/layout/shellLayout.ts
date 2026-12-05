/**
 * Shell geometry shared by the layout code that sizes pages to the viewport (TablePageLayout, useTableRegion).
 *
 * Above the content sit the outer gutter, the floating bars and the hero space under them; below it the bottom padding.
 * All four are CSS custom properties (theme/core.css, halo.css, app.css), read here so a change there is the only change;
 * the bars' height is the measured one (--bars-h, written by AppHeader on the page's <main>) when there is one.
 */
export const RELAYOUT_EVENT = 'xy:relayout'

/** Fallbacks when the custom properties are not there (tests, no styles): the desktop values. */
const FALLBACK = { gutter: 12, barH: 48, heroSpace: 22, bottom: 24 }

function px(style: CSSStyleDeclaration, name: string, fallback: number) {
  const n = parseFloat(style.getPropertyValue(name))
  return Number.isFinite(n) ? n : fallback
}

/** The shell's vertical chrome in px: { top, bottom } around the page content. */
export function shellChrome(): { top: number; bottom: number } {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') {
    return { top: FALLBACK.gutter + FALLBACK.barH + FALLBACK.heroSpace, bottom: FALLBACK.bottom }
  }
  // The page's <main> (ShellFrame), where AppHeader writes --bars-h (round 20); the other properties are the root's,
  // inherited. Without it (tests), the document.
  const s = getComputedStyle(document.getElementById('main') ?? document.documentElement)
  return {
    // The bars' measured height (AppHeader: one row, or two when the title takes its own row), else one bar.
    top: px(s, '--gutter', FALLBACK.gutter) + px(s, '--bars-h', px(s, '--bar-h', FALLBACK.barH)) + px(s, '--hero-space', FALLBACK.heroSpace),
    bottom: px(s, '--shell-bottom', FALLBACK.bottom)
  }
}

/** The redesign's page key for a route path (<html data-page>): the last meaningful segment. */
export function pageKeyOf(path: string): string {
  const parts = path.split('/').filter(Boolean)
  if (parts[0] === 'admin') parts.shift()
  return parts[0] || 'home'
}
