import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 12, B (owner, on Windows, dark theme: 「字看着加粗了，没有原来的字体清晰」). Measured on Windows Server 2025 +
   Chrome 158 with ClearType on (设计规划/开发/R12B/报告.md):
   - Microsoft YaHei has Light, Regular and Bold only; Chrome takes the nearest face, so 500 draws Regular and 600 draws
     Bold (540 is still Regular, 560 already Bold). Names, badges and section titles at 13–15px came out in YaHei Bold.
   - Text loses ClearType (sub-pixel anti-aliasing) wherever a backdrop-filter reads the page behind it: the two frosted
     top bars turned every word on every page grey-scale; so did the fixed backdrop under a transparent content layer,
     the translucent sidebar, will-change on the segmented control's thumb and the frosted dialogs.
   These read the source files; the browser measurements are in the report. */
const here = dirname(fileURLToPath(import.meta.url))
const src = resolve(here, '../..')
const read = (p: string) => readFileSync(resolve(src, p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const tokens = (css: string) => Object.fromEntries([...strip(css).matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (name === 'node_modules' || name === '__tests__' || name === '__demo__') continue
    if (statSync(path).isDirectory()) files(path, out)
    else if (/\.(css|vue)$/.test(name)) out.push(path)
  }
  return out
}
/** The stylesheet text of a .css file, or the <style> blocks of a .vue file. */
function cssOf(path: string): string {
  const text = readFileSync(path, 'utf8')
  if (path.endsWith('.css')) return strip(text)
  return strip([...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n'))
}

/* Heavier than 550 is Bold in YaHei. Allowed only where no Chinese is drawn small: a Latin initial in a model icon,
   the chart readout pill (digits), and the home page's display name (28px and up). Everything else takes a token. */
const HEAVY_ALLOWED = new Set(['components/common/ModelIcon.vue .model-icon-fallback', 'components/viz/viz.css .xy-pill text', 'views/HomeView.vue .home-hero__name'])

describe('type that Windows draws crisply (round 12, B)', () => {
  it('caps emphasis below 16px at 500 and keeps 600 for titles; Tailwind’s semibold and bold follow', () => {
    const core = tokens(read('styles/theme/core.css'))
    expect(core['--fw-strong']).toBe('500')
    expect(core['--fw-bold']).toBe('600')
    const app = tokens(read('styles/tokens.css'))
    expect(app['--font-weight-semibold']).toBe('500')
    expect(app['--font-weight-bold']).toBe('600')
  })

  it('writes no literal weight above 550 outside the Latin-only exceptions', () => {
    const offenders: string[] = []
    for (const path of files(src)) {
      const css = cssOf(path)
      for (const m of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
        const heavy = /font-weight:\s*(\d{3}|bold|bolder)\b/.exec(m[2]) ?? /\bfont:\s*(\d{3}|bold)\s/.exec(m[2])
        if (!heavy) continue
        const w = heavy[1] === 'bold' || heavy[1] === 'bolder' ? 700 : Number(heavy[1])
        if (w <= 550) continue
        const key = `${relative(src, path)} ${m[1].trim().split(/\s*,\s*/)[0]}`
        if (![...HEAVY_ALLOWED].some((a) => key.startsWith(a))) offenders.push(`${key}: ${heavy[0]}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('sets no tracking on Chinese UI text (whole pixels on Windows make fractional tracking uneven)', () => {
    const typeset = tokens(read('styles/theme/fx-typeset.css'))
    expect(typeset['--tp-track-cjk']).toBe('0')
    expect(typeset['--track-title']).toBe('0')
  })

  it('keeps the desktop shell free of layers that cost the page its ClearType', () => {
    const crisp = strip(read('styles/theme/crisp-text.css'))
    const index = strip(read('styles/theme/index.css'))
    // loaded last in the theme layer, so it wins over the material layers' selectors
    expect(index.trim().split('\n').at(-1)).toMatch(/crisp-text\.css/)
    // the frosted top bars: no backdrop-filter at rest or stuck on the desktop shell
    expect(crisp).toMatch(/@media \(min-width: 821px\) \{\s*:root\[data-material\] \{ --bar-bg: var\(--surface-base\); --bar-rest-filter: none; \}/)
    expect(crisp).toMatch(/\.bars\.is-stuck :is\(\.cbar, \.tbar\) \{[^}]*backdrop-filter: none;/)
    // the fixed backdrop in the dark theme, the sidebar and its scroller, dialogs and drawers
    expect(crisp).toMatch(/:root\[data-theme="dark"\] \.app-bg \{ display: none; \}/)
    expect(crisp).toMatch(/\.sidebar__panel \{ background: var\(--shell-side, var\(--surface-recessed\)\); \}/)
    expect(crisp).toMatch(/:root:not\(\.sidebar-sliding\) \.sidebar__nav \{ background:/)
    expect(crisp).toMatch(/:is\(\.modal-content, \.drawer\) \{\s*background-color: var\(--surface-elevated\);\s*-webkit-backdrop-filter: none;\s*backdrop-filter: none;/)
    // the hover lift is a flat move: no 3D layer for as long as the pointer rests on a card
    expect(crisp).toMatch(/\[data-hover-float\]:hover \{ transform: translate\(0, var\(--float-lift\)\); \}/)
    // the segmented control's thumb is composited only while it moves
    const thumb = /\.seg__thumb \{([^}]*)\}/.exec(strip(read('styles/theme/kit.css')))![1]
    expect(thumb).not.toMatch(/will-change/)
  })
})
