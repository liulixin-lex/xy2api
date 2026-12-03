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
    for (const panel of ['.modal-frame > .modal-content', '.drawer']) {
      const body = new RegExp(`:root\\[data-material\\] ${panel.replace(/[.>]/g, (c) => (c === '.' ? '\\.' : c))} \\{([^}]*)\\}`).exec(crisp)![1]
      expect(body).toMatch(/background-color: var\(--surface-elevated\);/)
      expect(body).toMatch(/border-radius: 0;/)
      expect(body).toMatch(/clip-path: inset\(0 round var\(--r-(dialog|struct)\)\);/)
      expect(body).toMatch(/box-shadow: inset 0 0 0 1px/)
      expect(body).toMatch(/backdrop-filter: none;/)
    }
    expect(crisp).toMatch(/:where\(\.modal-overlay\) \.modal-frame > \.modal-content \{ transform: translateZ\(0\); \}/)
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

  /* Review fixes (round 12, Astra). */
  it('keeps the refresh progress line inside the bar it is clipped to (review item 2)', () => {
    // the bars are cut by clip-path from 821px; the line used to hang 1px below the bar (on the old border) and vanished
    const wide = crisp.slice(crisp.indexOf('@media (min-width: 821px)'))
    const bars = wide.slice(0, wide.indexOf('\n}') + 2)
    expect(bars).toMatch(/clip-path: inset\(0 round var\(--bar-radius\)\);/)
    expect(bars).toMatch(/:root\[data-material\] \.cbar__progress \{ bottom: 0; left: var\(--bar-radius\); right: var\(--bar-radius\); \}/)
    const line = /\.cbar__progress \{([^}]*)\}/.exec(strip(read('styles/theme/shell.css')))![1]
    expect(line).toMatch(/height: 1px;/)
    expect(line).toMatch(/position: absolute;/)
    // the one place the line is drawn, for every page with a refresh button
    expect(read('components/layout/AppHeader.vue')).toMatch(/<div[^>]*class="cbar"[\s\S]*<span class="cbar__progress" aria-hidden="true"><\/span>\s*<\/div>/)
  })

  it('cuts only framed panels, whose shadow is a sibling; the command palette keeps its own shadow and frost (review suggestion 3)', () => {
    const loosePanels = [...crisp.matchAll(/([^{};]+)\{/g)].map((m) => m[1].trim()).filter((sel) => sel.includes('.modal-content') && !sel.includes('.modal-frame >'))
    expect(loosePanels).toEqual([])
    expect(crisp).toMatch(/:root\[data-material\] \.modal-frame > \.modal-content \{[^}]*clip-path: inset\(0 round var\(--r-dialog\)\);/)
    const palette = read('components/layout/CommandPalette.vue')
    expect(palette).not.toMatch(/modal-frame/)
    expect(palette).toMatch(/\.cp-panel \{[^}]*box-shadow: 0 0 0 1px var\(--acrylic-line, var\(--line-strong\)\), var\(--drawer-shadow\)/)
    // every other desktop panel with the dialog class sits in a frame with its shadow beside it
    const loose: string[] = []
    for (const path of files(src).filter((f) => f.endsWith('.vue'))) {
      const text = readFileSync(path, 'utf8')
      const template = text.slice(0, text.indexOf('<script') > 0 ? text.indexOf('<script') : undefined)
      for (const m of template.matchAll(/<(div|form)\s[^>]*class="modal-content[ "][^>]*>/g)) {
        const before = template.slice(Math.max(0, m.index! - 400), m.index)
        if (!/class="modal-frame[^"]*">\s*(<!--[^]*?-->\s*)?<div class="modal-shade" aria-hidden="true"><\/div>\s*$/.test(before)) loose.push(relative(src, path))
      }
    }
    expect(loose.filter((p) => !p.endsWith('CommandPalette.vue'))).toEqual([])
  })

  /* Review item 8: no Chinese under 16px at 600 or tracked. The check reads every rule of every stylesheet (and the
     .vue style blocks), resolves the weight, size and tracking tokens to every value any theme gives them, and fails a
     rule that is heavier than 550 or tracked while its size is under 16px or not set in the rule — unless the selector
     only ever holds Latin letters or digits, or its size is set elsewhere (listed with the reason). Utility classes in the
     templates are checked the same way: a small text class never meets font-bold. The browser census (report, batch-3
     review section) checked the computed styles on every route in both themes with a Chinese site name. */
  const allTokens = (() => {
    const defs = new Map<string, Set<string>>()
    for (const p of ['styles/tokens.css', ...readdirSync(resolve(src, 'styles/theme')).filter((f) => f.endsWith('.css')).map((f) => 'styles/theme/' + f)]) {
      for (const m of strip(read(p)).matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)) {
        const set = defs.get(m[1]) ?? new Set<string>()
        set.add(m[2].replace(/\s*!important$/, '').trim())
        defs.set(m[1], set)
      }
    }
    return defs
  })()
  /** Every value an expression can take: var() through all the token's definitions (and its fallback), else itself. */
  const values = (expr: string, depth = 0): string[] => {
    const v = expr.replace(/\s*!important$/, '').trim()
    const m = /^var\((--[a-z0-9_-]+)\s*(?:,\s*(.+))?\)$/.exec(v)
    if (!m || depth > 4) return [v]
    // the fallback counts only where the token is not defined at all
    const defs = [...(allTokens.get(m[1]) ?? [])]
    if (defs.length) return defs.flatMap((d) => values(d, depth + 1))
    return m[2] !== undefined ? values(m[2], depth + 1) : [v]
  }
  const sizesPx = (expr: string): number[] | null => {
    const out: number[] = []
    for (const v of values(expr)) {
      const clamp = /^clamp\(\s*([\d.]+)px/.exec(v)
      const px = /^([\d.]+)px$/.exec(v)
      if (clamp) out.push(Number(clamp[1]))
      else if (px) out.push(Number(px[1]))
      else return null
    }
    return out
  }
  const weightOf = (expr: string): number[] => values(expr).map((v) => (v === 'bold' || v === 'bolder' ? 700 : Number(v))).filter((n) => !Number.isNaN(n))
  const tracked = (expr: string): boolean => values(expr).some((v) => !/^(0|0em|0px|normal|inherit|-?0?\.0+em)$/.test(v))
  /* selector (first of the list) → why it may be heavy or tracked although small or sized elsewhere */
  const SMALL_OK: Record<string, string> = {
    '.model-icon-fallback': 'a Latin initial',
    '.pub-prose strong': 'emphasis the author asked for, inside running text',
    '.markdown-body strong': 'emphasis the author asked for, inside running text',
    '.pub-prose :is(h1, h2, h3, h4)': 'sizes per level: h1 24, h2 18, h3 16; h4 (15px) resets to 500 and no tracking',
    '.markdown-body h1': 'h1–h3 are 17px and up; h4 (15px) resets its tracking',
    '.markdown-page-content h1': 'h1–h3 are 17px and up; h4 (15px) resets its tracking',
    '.cd-code__t': 'codes: Latin letters and digits',
    '.kd-key__v': 'round 14: the API keys list\'s key column, a masked key (sk-…): Latin letters and digits',
    '.au-input--code.input': 'a verification code: digits (the placeholder resets its tracking)',
    '.pf-code-in': 'a verification code: digits (the placeholder resets its tracking)',
    '.rd-input': 'a redeem code: Latin letters and digits (the placeholder resets its tracking)',
    '.ac-platform': 'a platform key (anthropic, openai, …)',
    '.mc-tl__ends': 'PAST / NOW in every locale',
    '.px-proto': 'a proxy protocol (HTTP, SOCKS5)',
    '.pd-top__cur': 'a currency code (CNY, USD)',
    '.setup-step__n': 'a step number',
    ':root[data-fx~="typeset"] .t-hero': 'the hero figure, 42px and up (.t-hero)',
    ':root[data-fx~="typeset"] .t-hero .u.kpi__of': 'half the hero figure, 21px and up',
    ':root[data-fx~="typeset"] .aseg__v.t-num2': 'a count at the .t-num2 size (22px and up)',
    ':root[data-type="sage-type"] .t-num2': 'a count at the .t-num2 size (22px and up)',
    '.nf-code em': 'part of the 404 figure (120px and up)',
    '.avatar--latin': 'round 17 T1: the account square’s initials, set only when they are printable ASCII (AppHeader latinInitials)',
  }
  it('draws no text under 16px heavier than 500 or tracked, unless it only ever holds Latin letters or digits (review item 8)', () => {
    const offenders: string[] = []
    for (const path of files(src)) {
      for (const m of cssOf(path).matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
        const body = m[2]
        const fw = /font-weight:\s*([^;]+)/.exec(body)
        const ls = /letter-spacing:\s*([^;]+)/.exec(body)
        const heavy = !!fw && weightOf(fw[1]).some((w) => w > 550)
        const track = !!ls && tracked(ls[1])
        if (!heavy && !track) continue
        const fs = /font-size:\s*([^;]+)/.exec(body)
        const sizes = fs ? sizesPx(fs[1]) : null
        if (sizes && sizes.length && Math.min(...sizes) >= 16) continue
        const selector = m[1].trim().replace(/\s+/g, ' ').split(/,(?![^(]*\))\s*/)[0]
        if (Object.keys(SMALL_OK).some((k) => selector === k || selector.startsWith(k + ' ') || selector.startsWith(k + ':'))) continue
        offenders.push(`${relative(src, path)} ${selector}: ${heavy ? `weight ${fw![1].trim()}` : ''}${track ? ` tracking ${ls![1].trim()}` : ''} at ${fs ? fs[1].trim() : 'an inherited size'}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('never pairs a small text utility with font-bold in a template (review item 8)', () => {
    const offenders: string[] = []
    for (const path of files(src).filter((f) => f.endsWith('.vue'))) {
      for (const m of readFileSync(path, 'utf8').matchAll(/class="([^"]*)"/g)) {
        if (/\bfont-(bold|extrabold|black)\b/.test(m[1]) && /\btext-(xs|sm|\[1[0-5]px\])\b/.test(m[1])) offenders.push(`${relative(src, path)}: ${m[1]}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('names the site in 15px at 500 without tracking, in the shell and on the public pages; public docs keep h3 at 16px', () => {
    const shell = /\.brand__name \{([^}]*)\}/.exec(strip(read('styles/theme/shell.css')))![1]
    expect(shell).toMatch(/font-size: 15px;/)
    expect(shell).toMatch(/font-weight: var\(--fw-strong\);/)
    expect(shell).toMatch(/letter-spacing: 0;/)
    expect(strip(read('styles/theme/fx-typeset.css'))).not.toMatch(/\.brand__name \{/)
    const pub = strip(read('components/public/public.css'))
    expect(/\.site-brand__name \{([^}]*)\}/.exec(pub)![1]).toMatch(/font-size: 15px;[^}]*font-weight: var\(--fw-strong\);[^}]*letter-spacing: 0;/)
    expect(pub).toMatch(/\.site-brand--lg \.site-brand__name \{ font-size: 18px; font-weight: var\(--fw-bold\);/)
    const prose = strip(read('components/public/prose.css'))
    expect(prose).toMatch(/\.pub-prose h3 \{ font-size: 16px;/)
    expect(prose).toMatch(/\.pub-prose h4 \{ font-size: 15px;[^}]*font-weight: var\(--fw-strong\); letter-spacing: 0; \}/)
    expect(tokens(read('styles/theme/fx-typeset.css'))['--track-mono']).toBe('0')
  })
})
