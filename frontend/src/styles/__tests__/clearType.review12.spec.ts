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

  /* Batch 2, also measured on Windows (the compositor's own per-layer reason, cc's lcd_text_disallowed_reason):
     a layer keeps ClearType only if its background colour is opaque and every text run in it lies inside a rect known to
     be opaque; a rounded background counts only its inner rect (rounded corners inset all round) and a border shrinks
     it too, so full-width blocks fell out of it. An outer shadow or ring inside the layer did the same. Hence square
     opaque panels, rounded by clip-path, ringed inside, their shadow on a sibling. */
  const crisp = strip(read('styles/theme/crisp-text.css'))

  it('loads the ClearType layer last in the theme layer, so it wins over the material layers', () => {
    expect(strip(read('styles/theme/index.css')).trim().split('\n').at(-1)).toMatch(/crisp-text\.css/)
  })

  it('paints the ambient wash on the root, fixed to the viewport, and drops the fixed backdrop layer', () => {
    expect(crisp).toMatch(/:root\[data-fx~="space"\] \.app-bg \{ display: none; \}/)
    const root = /:root\[data-fx~="space"\] \{\s*background:([^}]*)\}/.exec(crisp)![1]
    expect(root).toMatch(/var\(--sp-wash\) fixed/)
    expect(root).toMatch(/var\(--wash-mint\)[\s\S]*fixed/)
    expect(root).toMatch(/var\(--wash-sky\)[\s\S]*fixed/)
    expect(root.trim().endsWith('var(--sp-air);') || root.trim().endsWith('var(--sp-air)')).toBe(true)
  })

  it('makes the sticky bars opaque acrylic: no filter, a square fill rounded by clip-path, an inner ring, the ground behind', () => {
    const bars = crisp.slice(crisp.indexOf('@media (min-width: 821px)'), crisp.indexOf('/* 1.') > 0 ? crisp.indexOf('/* 1.') : undefined)
    expect(bars).toMatch(/--bar-rest-filter: none;/)
    expect(bars).toMatch(/\.bars \{\s*background: var\(--sp-wash\)[^;]*, var\(--sp-air\);/)
    const bar = /:root\[data-material\] \.bars\.is-stuck :is\(\.cbar, \.tbar\) \{([^}]*)\}/.exec(bars)![1]
    expect(bar).toMatch(/border: 0;/)
    expect(bar).toMatch(/border-radius: 0;/)
    expect(bar).toMatch(/clip-path: inset\(0 round var\(--bar-radius\)\);/)
    expect(bar).toMatch(/backdrop-filter: none;/)
    expect(bar).toMatch(/box-shadow: inset 0 0 0 1px var\(--bar-border\)/)
    expect(bar).not.toMatch(/rgba\([^)]*\)\s*0\s+\d+px\s+\d+px(?!\s*inset)/)
  })

  it('gives dialogs and drawers an opaque panel layer of their own, their shadow on a sibling', () => {
    for (const panel of ['.modal-content', '.drawer']) {
      const body = new RegExp(`:root\\[data-material\\] \\${panel} \\{([^}]*)\\}`).exec(crisp)![1]
      expect(body).toMatch(/background-color: var\(--surface-elevated\);/)
      expect(body).toMatch(/border-radius: 0;/)
      expect(body).toMatch(/clip-path: inset\(0 round var\(--r-(dialog|struct)\)\);/)
      expect(body).toMatch(/box-shadow: inset 0 0 0 1px/)
      expect(body).toMatch(/backdrop-filter: none;/)
    }
    expect(crisp).toMatch(/:where\(\.modal-overlay\) \.modal-content \{ transform: translateZ\(0\); \}/)
    expect(crisp).toMatch(/\.drawer-host\.is-open \.drawer \{ transform: translateZ\(0\); \}/)
    expect(crisp).toMatch(/\.modal-shade \{\s*display: block;[^}]*box-shadow: var\(--drawer-shadow\);/)
    expect(crisp).toMatch(/\.drawer-shade \{\s*display: block;[^}]*box-shadow: var\(--drawer-shadow\);/)
    expect(crisp).toMatch(/\.modal-enter-from \.modal-shade \{ transform: translate3d\(0, 8px, 0\) scale\(0\.98\); opacity: 0; \}/)
    expect(read('components/common/BaseDialog.vue')).toMatch(/<div :class="\['modal-frame'[^>]*>\s*<div class="modal-shade" aria-hidden="true"><\/div>/)
    expect(read('components/ui/UiDrawer.vue')).toMatch(/class="drawer-shade"/)
  })

  it('keeps the sidebar solid, the hover lift flat and the segmented thumb out of will-change', () => {
    expect(crisp).toMatch(/\.sidebar__panel \{ background: var\(--shell-side, var\(--surface-recessed\)\); \}/)
    expect(crisp).toMatch(/:root:not\(\.sidebar-sliding\) \.sidebar__nav \{ background:/)
    expect(crisp).toMatch(/\[data-hover-float\]:hover \{ transform: translate\(0, var\(--float-lift\)\); \}/)
    const thumb = /\.seg__thumb \{([^}]*)\}/.exec(strip(read('styles/theme/kit.css')))![1]
    expect(thumb).not.toMatch(/will-change/)
  })

  /* Batch 3: a composited sticky header counts as overlapping everything it could reach while scrolling, so every
     positioned box painted after it became a layer of its own: the paper's two decoration layers (as big as the paper)
     and the pager, whose text then lost ClearType (Windows, reason codes in the report). */
  it('keeps the papers under a sticky header flat: their edge on the border, no decoration layers, the table painted last', () => {
    const papers = String.raw`.paper:is(.table-scroll-container, .ux-list, .ld-layout)`
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    expect(crisp).toMatch(new RegExp(esc(papers) + String.raw` \{\s*border-color: var\(--paper-edge-top, var\(--sp-edge\)\) var\(--paper-edge-side`))
    expect(crisp).toMatch(new RegExp(esc(papers) + '::before,\\s*:root\\[data-fx~="space"\\] ' + esc(papers) + '::after \\{ content: none; \\}'))
    expect(crisp).toMatch(/\.paper\.table-scroll-container \{ overflow: clip !important; \}/)
    expect(crisp).toMatch(new RegExp(esc(papers) + ' \\.table-wrapper \\{ z-index: 1; \\}'))
    expect(crisp).toMatch(/\.paper\.ux-list\.ux-list--joined > \.ux-list__head \{\s*background-image: linear-gradient/)
    // the table already isolates itself, so its z-index orders it without changing what is inside
    expect(read('components/common/DataTable.vue')).toMatch(/\.table-wrapper \{[^}]*position: relative;[^}]*isolation: isolate;/)
  })

  it('cuts the frozen cells’ round corners with clip-path instead of painting a rounded fill', () => {
    const dt = strip(read('components/common/DataTable.vue'))
    expect(dt).toMatch(/\.table-wrapper\.is-scrollable :deep\(tbody > tr > td\.sticky-col:first-child\) \{\s*border-radius: 0;\s*clip-path: inset\(0 -24px 0 0 round var\(--r-inner\) 0 0 var\(--r-inner\)\);/)
    expect(dt).toMatch(/\.table-wrapper\.is-scrollable :deep\(tbody > tr > td\.sticky-col:last-child\) \{\s*border-radius: 0;\s*clip-path: inset\(0 0 0 -24px round 0 var\(--r-inner\) var\(--r-inner\) 0\);/)
  })

  it('sets interface text in the system stack, as upstream sub2api and v0.6.15 did; numbers keep Inter Tight', () => {
    const core = tokens(read('styles/theme/core.css'))
    expect(core['--font-system']).toBe('system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, var(--cjk)')
    expect(tokens(read('styles/theme/fx-typeset.css'))['--tp-word']).toBe('var(--font-system)')
    expect(tokens(read('styles/theme/fx-typeset.css'))['--font-display']).toBe('var(--font-system)')
    expect(tokens(read('styles/theme/fx-typeset.css'))['--tp-num']).toMatch(/^"Inter Tight"/)
  })
})
