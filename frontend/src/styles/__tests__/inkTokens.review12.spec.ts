/**
 * Round 12 (A, batch 2): words on the app's neutral surfaces take the ink tokens, never pure white or near-white.
 * The dark theme's first ink is #e2e7eb on purpose (high-contrast pure white on a dark ground reads bold and glowy, the
 * owner's "text looks bold"); a page that writes dark:text-white bypassed it. So:
 * - no dark:text-white, dark:text-gray-50 / -100 or text-black anywhere: words on a surface use text-fg-primary (the
 *   --ink-1 token through Tailwind's theme) or the other fg-* steps;
 * - a plain text-white is only allowed on a solid fill written in the same class list (a solid badge, a coloured tile,
 *   a dark code panel), or on the few glyphs that sit on a parent's fill (listed below with their reason);
 * - fixed dark bubbles (tooltips, code panels drawn dark in both themes) take text-dark-50, the dark theme's --ink-1 step.
 * Round 12 review (Astra, suggestion 1): "a solid fill" is now resolved, not pattern-matched. The fill must be written
 * unprefixed in the same class list (a dark:-only fill leaves the light theme white on white), it is resolved to its
 * colour through the theme's ramps (a translucent fill is composited over white, the worst ground for white), and white
 * must read at 3:1 or more on it (the glyph floor; the words that stay white on a fill read 4.5:1 or more, listed in
 * the report). Standalone stylesheets are scanned too: their @apply lists, and any color: white.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(__dirname, '../..')
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (n === '__tests__' || n === '__demo__') return []
    return statSync(p).isDirectory() ? files(p) : /\.(vue|ts)$/.test(n) ? [p] : []
  })
const SOURCES = files(SRC).map((f) => ({ file: relative(SRC, f), lines: readFileSync(f, 'utf8').split('\n') }))

/** The quoted class list around a match on its line. */
function classList(line: string, at: number, end: number): string {
  const start = Math.max(line.lastIndexOf('"', at), line.lastIndexOf("'", at), line.lastIndexOf('`', at))
  const quote = start >= 0 ? line[start] : '"'
  const close = line.indexOf(quote, end)
  return line.slice(start + 1, close > 0 ? close : line.length)
}

/** Glyphs (icons, check marks, a spinner option) drawn white on a fill their parent paints: not words on a surface. */
const GLYPHS_ON_PARENT_FILL: Record<string, number> = {
  'components/admin/account/AccountTestModal.vue': 2, // the play glyph on its tile; the eye over an image preview
  'components/admin/account/ReAuthAccountModal.vue': 1, // the sparkles glyph on its tile
  'components/account/ReAuthAccountModal.vue': 1,
  'components/account/OAuthAuthorizationFlow.vue': 1, // the link glyph on its tile
  'components/admin/user/UserAllowedGroupsModal.vue': 2, // the check mark inside a ticked box
  'components/common/LoadingSpinner.vue': 1, // the spinner's "white" option, used on solid buttons
}

/* ---- resolving a fill to its colour ---- */
const read = (p: string) => readFileSync(resolve(SRC, p), 'utf8')
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const unlin = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)
const rgbOf = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lum = (h: string) => { const [r, g, b] = rgbOf(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
function fromOklch(L: number, C: number, H: number): string {
  const h = (H * Math.PI) / 180, A = C * Math.cos(h), B = C * Math.sin(h)
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, unlin(v))) * 255).toString(16).padStart(2, '0')).join('')
}
/** Every --color-<ramp>-<step> the app defines (accents.css retunes the hues in oklch; style.css writes the rest in hex). */
const RAMP: Record<string, string> = { white: '#ffffff', black: '#000000' }
for (const css of [read('styles/theme/accents.css'), read('style.css')]) {
  for (const m of css.matchAll(/--color-([a-z]+-\d+):\s*([^;]+);/g)) {
    if (RAMP[m[1]]) continue
    const v = m[2].trim(), ok = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/.exec(v)
    if (ok) RAMP[m[1]] = fromOklch(Number(ok[1]) / 100, Number(ok[2]), Number(ok[3]))
    else if (/^#[0-9a-f]{6}$/i.test(v)) RAMP[m[1]] = v.toLowerCase()
  }
}
const over = (fg: string, a: number, bg: string) => '#' + rgbOf(fg).map((v, i) => Math.round((v * a + rgbOf(bg)[i] * (1 - a)) * 255).toString(16).padStart(2, '0')).join('')

/** The colour a class list paints under its words (unprefixed bg-* only; a hover: word looks at hover:bg-* first), or why
 *  it has none. Translucent fills are composited over white, the worst ground for white words. */
function fillOf(list: string, hover: boolean): { colour?: string; why?: string } {
  const tokens = list.split(/\s+/)
  const pick = (prefix: string) => tokens.find((t) => t.startsWith(prefix + 'bg-') && !t.slice(prefix.length + 3).includes(':'))
  const tok = (hover && pick('hover:')) || pick('')
  if (!tok) return { why: tokens.some((t) => /(^|:)bg-/.test(t)) ? 'only a theme- or state-variant fill' : 'no fill' }
  const v = tok.replace(/^hover:/, '').slice(3)
  const hex = /^\[(#[0-9a-f]{6})\]$/i.exec(v)
  if (hex) return { colour: hex[1].toLowerCase() }
  const m = /^([a-z]+(?:-\d+)?)(?:\/(\d+))?$/.exec(v)
  if (!m || !RAMP[m[1]]) return { why: `unresolved fill ${tok}` }
  return { colour: m[2] ? over(RAMP[m[1]], Number(m[2]) / 100, '#ffffff') : RAMP[m[1]] }
}
/** Verdict for one white word or glyph in a class list: ok, or the reason it is not. */
function whiteVerdict(list: string, hover = false): string {
  const f = fillOf(list, hover)
  if (!f.colour) return f.why!
  const c = contrast('#ffffff', f.colour)
  return c >= 3 ? 'ok' : `white reads ${c.toFixed(2)}:1 on ${f.colour}`
}

/** Standalone stylesheets: each rule block with its @apply lists joined, and its own declarations. */
const cssFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (n === '__tests__') return []
    return statSync(p).isDirectory() ? cssFiles(p) : n.endsWith('.css') ? [p] : []
  })
const CSS_BLOCKS = cssFiles(SRC).flatMap((f) => {
  const css = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ file: relative(SRC, f), selector: m[1].trim(), body: m[2] }))
})
function cssOffenders(blocks: { file: string; selector: string; body: string }[]): string[] {
  const out: string[] = []
  for (const b of blocks) {
    const applied = [...b.body.matchAll(/@apply\s+([^;]+);/g)].map((m) => m[1]).join(' ')
    for (const m of applied.matchAll(/(?<![\w:/-])(hover:)?text-white(?![\w/-])/g)) {
      const v = whiteVerdict(applied, !!m[1])
      if (v !== 'ok') out.push(`${b.file} ${b.selector}: ${v}`)
    }
    if (/(?:^|[;\s])color:\s*(?:#fff\b|#ffffff\b|white\b)/i.test(b.body)) out.push(`${b.file} ${b.selector}: color white`)
  }
  return out
}

describe('words on neutral surfaces take the ink tokens (round 12, A batch 2)', () => {
  it('writes no pure white or near-white dark-theme words and no pure black', () => {
    const offenders: string[] = []
    for (const { file, lines } of SOURCES) {
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/(?<![\w-])(?:dark:(?:hover:|group-hover:|focus:)?text-(?:white|gray-50|gray-100)|(?:dark:|hover:)?text-black)(?![\w/-])/g)) {
          offenders.push(`${file}:${i + 1} ${m[0]}`)
        }
      })
    }
    expect(offenders).toEqual([])
  })

  it('keeps a plain text-white only on a resolved solid fill (white at 3:1 or more) in the same class list, or on a listed glyph', () => {
    const loose: Record<string, number> = {}
    const offenders: string[] = []
    for (const { file, lines } of SOURCES) {
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/(?<![\w:/-])(hover:)?text-white(?![\w/-])/g)) {
          const v = whiteVerdict(classList(line, m.index!, m.index! + m[0].length), !!m[1])
          if (v === 'ok') continue
          loose[file] = (loose[file] ?? 0) + 1
          if ((loose[file] ?? 0) > (GLYPHS_ON_PARENT_FILL[file] ?? 0)) offenders.push(`${file}:${i + 1} ${v}`)
        }
      })
    }
    expect(offenders).toEqual([])
  })

  it('scans the standalone stylesheets too: their @apply lists and any color: white', () => {
    expect(CSS_BLOCKS.length).toBeGreaterThan(100)
    expect(cssOffenders(CSS_BLOCKS)).toEqual([])
  })

  it('refuses white on white, on a translucent tint, on a theme-variant-only fill and in a stylesheet (review negatives)', () => {
    expect(whiteVerdict('rounded bg-white/10 px-1 text-white')).not.toBe('ok')
    expect(whiteVerdict('bg-blue-500/5 text-white')).not.toBe('ok')
    expect(whiteVerdict('dark:bg-blue-600 text-white')).toBe('only a theme- or state-variant fill')
    expect(whiteVerdict('bg-white text-white')).not.toBe('ok')
    expect(whiteVerdict('bg-[var(--brand)] text-white')).toMatch(/^unresolved/)
    expect(whiteVerdict('text-gray-300 hover:bg-white/10 hover:text-white', true)).not.toBe('ok')
    expect(cssOffenders([{ file: 'x.css', selector: '.chip', body: '@apply bg-white/10 text-white;' }])).toHaveLength(1)
    expect(cssOffenders([{ file: 'x.css', selector: '.chip', body: '@apply text-white; @apply dark:bg-blue-600;' }])).toHaveLength(1)
    expect(cssOffenders([{ file: 'x.css', selector: '.chip', body: 'color: #fff;' }])).toHaveLength(1)
    // and lets the real solid fills through
    expect(whiteVerdict('bg-blue-600 text-white')).toBe('ok')
    expect(whiteVerdict('bg-gray-900 text-xs text-white')).toBe('ok')
    expect(whiteVerdict('bg-[#635bff] text-white')).toBe('ok')
    expect(whiteVerdict('bg-black/50 text-white')).toBe('ok')
    expect(cssOffenders([{ file: 'x.css', selector: '.chip', body: '@apply bg-red-600 text-white;' }])).toEqual([])
  })

  it('never puts white on the light 400 / 500 fills (sky, cyan, teal, green, emerald, lime: white reads under 3:1 there)', () => {
    // round 12 (A, batch 3): such tiles take upstream sub2api's stat-icon form instead, a -100 tile with a -600 glyph
    // (dark: -900/30 with -400), 4.0:1 and more in light, 6.4:1 and more in dark
    const offenders: string[] = []
    for (const { file, lines } of SOURCES) {
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/(?<![\w:/-])(?:hover:)?text-white(?![\w/-])/g)) {
          if (/(?<![\w:-])bg-(?:sky|cyan|teal|green|emerald|lime)-[45]00(?![\w/])/.test(classList(line, m.index!, m.index! + m[0].length))) offenders.push(`${file}:${i + 1}`)
        }
      })
    }
    expect(offenders).toEqual([])
  })

  it('maps text-fg-primary to --ink-1, which is not pure white in dark, and the fixed dark bubbles to the same step', () => {
    const config = readFileSync(resolve(SRC, '../tailwind.config.js'), 'utf8')
    expect(config).toMatch(/primary: 'var\(--color-text-primary\)'/)
    expect(readFileSync(resolve(SRC, 'styles/tokens.css'), 'utf8')).toMatch(/--color-text-primary: var\(--ink-1\);/)
    const dark = readFileSync(resolve(SRC, 'styles/theme/graphite-dark.css'), 'utf8')
    const ink1 = /--ink-1: (#[0-9a-f]{6});/.exec(dark)![1]
    expect(ink1).not.toBe('#ffffff')
    expect(readFileSync(resolve(SRC, 'style.css'), 'utf8')).toMatch(new RegExp(`--color-dark-50: ${ink1};`))
  })
})
