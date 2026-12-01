import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 11 (C4): the owner, 11-30, 「颜色尽量用浅色，亮色比较透的颜色，不要过深过脏」, then 「界面最好干净一些」.
   Every colour moves toward light, bright and clear:
   - a wash (a pill's, a tag's, the nav's current item) is a bright tone of its hue at a low alpha, not the darker mark
     at 8%: lighter and clearer in light; in dark a clear tinted glass, neither a muddy grey film nor a deep jewel block;
   - words are the lightest step of full chroma that still reads 4.5:1 on every real ground (paper, page, own wash,
     chosen wash); in dark they glow (real chroma), not pastel;
   - marks in dark are bright and saturated; 1× is a clean lavender (mintSky.review11c);
   - the primary button is the bright sky as a solid face with deep sky-navy words, in both themes;
   - lines are fainter, the paper has one faint shadow, the page wash is quieter, hover is a faint clean sky.
   Values are computed by 设计规划/开发/C4/_work/palette.mjs; the browser-measured table is in C4/报告.md. */

const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
const block = (css: string, head: string) => css.slice(css.indexOf(head), css.indexOf('\n}', css.indexOf(head)))
const light = tokens(block(strip(read('theme/graphite-light.css')), ':root[data-palette="graphite"]:not([data-theme="dark"]) {'))
const dark = tokens(block(strip(read('theme/graphite-dark.css')), ':root[data-palette="graphite"][data-theme="dark"] {'))
const category = strip(read('category.css'))
const catL = tokens(block(category, ':root {'))
const catD = { ...catL, ...tokens(block(category, ':root.dark {')) }

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const over = (fg: string, a: number, bg: string) => '#' + rgb(fg).map((c, i) => Math.round((c * a + rgb(bg)[i] * (1 - a)) * 255).toString(16).padStart(2, '0')).join('')
function oklch(h: string): [number, number, number] {
  const [r, g, b] = rgb(h).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360]
}
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
const alpha = (v: string) => Number(/,\s*([\d.]+)\)\s*$/.exec(v)![1])
/** A wash written as its own bright tone: color-mix(in oklab, #hex N%, transparent) → [hex, alpha]. */
const own = (v: string) => { const m = /^color-mix\(in oklab, (#[0-9a-f]{6}) (\d+)%, transparent\)$/.exec(v); expect(m, v).not.toBeNull(); return [m![1], Number(m![2]) / 100] as const }

const PAPER = { light: light['--surface-base'], dark: dark['--surface-base'] }
const PAGE = { light: light['--surface-recessed'], dark: dark['--surface-recessed'] }
const STATUS = ['ok', 'warn', 'err', 'info', 'slow']
const CATS = Object.keys(catL).filter((k) => /^--(plat-(?!grok|command_code|default)[a-z_]+|tier-\d|cat-\d)$/.test(k)).map((k) => k.slice(2))
type T = Record<string, string>
/** every coloured family: [name, mark, words, wash] per theme */
const families = (theme: 'light' | 'dark') => {
  const t: T = theme === 'light' ? light : dark, c: T = theme === 'light' ? catL : catD
  return [
    ...STATUS.map((n) => [n, t[`--${n}`], t[`--${n}-ink`], t[`--${n}-soft`]]),
    ['brand', t['--brand'], t['--brand-ink'], t['--brand-soft']],
    ...CATS.map((n) => [n, c[`--${n}`], c[`--${n}-ink`], c[`--${n}-soft`]]),
  ] as [string, string, string, string][]
}

describe('light, bright, clear washes (round 11, C4)', () => {
  it.each(families('light'))('light %s: the wash is a brighter tone than the mark, light (L ≥ .968 over the card) and not grey', (n, mark, _ink, soft) => {
    const [base, a] = own(soft)
    expect(oklch(base)[0], n).toBeGreaterThan(oklch(mark)[0] + 0.04)
    const comp = over(base, a, PAPER.light)
    expect(oklch(comp)[0], n).toBeGreaterThanOrEqual(0.968)
    expect(oklch(comp)[1], n).toBeGreaterThanOrEqual(n === 'tier-3' ? 0.008 : 0.012)
  })

  it.each(families('dark'))('dark %s: the wash reads as clear tinted glass — more colour than a grey film, never a deep block', (n, mark, _ink, soft) => {
    const [base, a] = own(soft)
    const comp = over(base, a, PAPER.dark)
    const [L, C, H] = oklch(comp)
    expect(C, n).toBeGreaterThanOrEqual(0.03)
    expect(C, n).toBeLessThanOrEqual(0.06)
    expect(L, n).toBeLessThanOrEqual(0.36)
    // near its own hue, but steered clear of the muddy zones a dark tint falls into: no olive (greens lean cool), no brown
    // (oranges lean coral-red); OpenCode Go's amber is a platform identity and keeps its hue
    expect(hueGap(H, oklch(mark)[2]), n).toBeLessThanOrEqual(25)
    expect(H > 95 && H < 150, `${n} olive ${H}`).toBe(false)
    if (n !== 'plat-opencode_go') expect(H > 40 && H < 90, `${n} brown ${H}`).toBe(false)
  })
})

describe('words: just over the line, full colour (round 11, C4)', () => {
  it.each(families('light'))('light %s: 4.5:1 on paper, page, own wash and chosen wash — and no darker than it needs to be', (n, mark, ink, soft) => {
    const [base, a] = own(soft)
    const sel = Number.parseFloat(catL['--sel-mix']) / 100
    const grounds = [PAPER.light, PAGE.light, over(base, a, PAPER.light), over(base, a, PAGE.light), over(mark, sel, PAPER.light), over(mark, sel, PAGE.light)]
    const min = Math.min(...grounds.map((g) => contrast(ink, g)))
    expect(min, n).toBeGreaterThanOrEqual(4.5)
    // the words were set (C4) to carry the plaza chip's hover when it was the mark at 15% over the page, the reason they
    // are this deep; since round 11 F2 that hover is the --sel-mix wash, so this bound records the calibration (the words
    // could now step lighter, a token change left to the lead)
    const hard = Math.min(min, contrast(ink, over(mark, 0.15, PAGE.light)))
    expect(hard, n).toBeGreaterThanOrEqual(4.5)
    expect(hard, n).toBeLessThanOrEqual(n === 'slow' ? 5 : 4.75)
  })

  it.each(families('dark'))('dark %s: the words glow (chroma ≥ .07, L .78–.9) and read 4.5:1 on paper, page, own wash and chosen wash', (n, mark, ink, soft) => {
    const [L, C] = oklch(ink)
    expect(L, n).toBeGreaterThanOrEqual(0.78)
    expect(L, n).toBeLessThanOrEqual(0.9)
    expect(C, n).toBeGreaterThanOrEqual(['tier-3', 'cat-6', 'plat-zhipu'].includes(n) ? 0.07 : 0.09)
    const [base, a] = own(soft)
    const sel = Number.parseFloat(catD['--sel-mix']) / 100
    for (const g of [PAPER.dark, PAGE.dark, dark['--surface-elevated'], over(base, a, PAPER.dark), over(mark, sel, PAPER.dark), over(mark, sel, PAGE.dark)]) expect(contrast(ink, g), `${n} on ${g}`).toBeGreaterThanOrEqual(4.5)
  })

  it('dark marks are bright and saturated: L ≥ .72, and the warm ones keep chroma .14 or more', () => {
    for (const n of ['ok', 'warn', 'err', 'info', 'brand', 'm-token', 'm-request', 'm-cost', 'm-cache']) {
      const [L, C, H] = oklch(dark[`--${n}`])
      expect(L, n).toBeGreaterThanOrEqual(0.72)
      if (H < 60 || H > 330) expect(C, n).toBeGreaterThanOrEqual(0.14)
    }
  })

  it('metric words in light are the lightest full-chroma step at 4.5:1 on the paper, the page and a hovered row', () => {
    for (const m of ['token', 'request', 'cost', 'cache']) {
      const ink = light[`--m-${m}-ink`]
      const c = Math.min(...[PAPER.light, PAGE.light, light['--surface-head']].map((g) => contrast(ink, g)))
      expect(c, m).toBeGreaterThanOrEqual(4.5)
      expect(contrast(ink, PAPER.light), m).toBeLessThanOrEqual(5.1)
    }
  })
})

describe('the primary button and the sky (round 11, C4)', () => {
  it('light: the bright sky as a solid face with deep sky-navy words (7:1 at rest, 6:1 under the pointer)', () => {
    const bg = light['--btn-primary-bg'], hov = light['--btn-primary-bg-hover']
    const [L, , H] = oklch(bg)
    expect(L).toBeGreaterThanOrEqual(0.74)
    expect(H).toBeGreaterThanOrEqual(218); expect(H).toBeLessThanOrEqual(236)
    expect(light['--btn-primary-ink']).toBe('var(--on-brand)')
    expect(contrast(light['--on-brand'], bg)).toBeGreaterThanOrEqual(7)
    expect(contrast(light['--on-brand'], hov)).toBeGreaterThanOrEqual(6)
    expect(oklch(light['--on-brand'])[1]).toBeGreaterThanOrEqual(0.04) // a deep sky-navy, not black
  })

  it('every solid sky face carries --on-brand at 4.5:1 or more (chips and dialogs paint bg-[--brand] text-[--on-brand])', () => {
    for (const t of [light, dark]) {
      expect(contrast(t['--on-brand'], t['--brand'])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t['--on-brand'], t['--btn-primary-bg'].startsWith('var(') ? t['--brand'] : t['--btn-primary-bg'])).toBeGreaterThanOrEqual(7)
    }
  })

  it('the chosen segment and page number are a pale solid sky, a step deeper than the nav wash', () => {
    const [Ls] = oklch(light['--seg-thumb-bg'])
    const [nb, na] = own(light['--brand-soft'])
    expect(Ls).toBeGreaterThanOrEqual(0.94)
    expect(Ls).toBeLessThan(oklch(over(nb, na, PAPER.light))[0])
    expect(contrast(light['--seg-thumb-ink'] === 'var(--brand-ink)' ? light['--brand-ink'] : light['--seg-thumb-ink'], light['--seg-thumb-bg'])).toBeGreaterThanOrEqual(4.5)
  })
})

describe('a cleaner frame (round 11, C4: 「界面最好干净一些」)', () => {
  it('draws fainter lines in a cool tone (no grey-heavy rules)', () => {
    expect(alpha(light['--line'])).toBeLessThanOrEqual(0.08)
    expect(alpha(light['--line-strong'])).toBeLessThanOrEqual(0.13)
    expect(alpha(light['--paper-line'])).toBeLessThanOrEqual(0.06)
    // Round 12 (A): the dark grounds went down a step (paper L .207), so the same alpha reads fainter; half a step up keeps
    // the paper edge clear (≈1.2:1) without a heavy rule (≤ 1.45:1)
    expect(alpha(dark['--line'])).toBeLessThanOrEqual(0.085)
    expect(alpha(dark['--line-strong'])).toBeLessThanOrEqual(0.14)
    const [r, g, b] = light['--line-rgb'].split(',').map(Number)
    expect(b - r).toBeGreaterThanOrEqual(30) // a cool slate, not a neutral grey
    expect(b).toBeGreaterThan(g)
  })

  it('gives the paper faint shadows only: in light a 1–2px close one under the edge and one faint spread (round 12, A2)', () => {
    // round 12 (A2): upstream sub2api's crisp card shadow (0 1px 3px / 0 1px 2px at 4–6%) is what made its cards read
    // clean; ours keeps a close 1px layer under the paper's edge and one faint spread, each 8% or less
    expect(dark['--paper-shadow'].split(/,(?![^(]*\))/)).toHaveLength(1)
    const layers = light['--paper-shadow'].split(/,(?![^(]*\))/).map((l) => l.trim())
    expect(layers.length).toBeLessThanOrEqual(2)
    for (const l of layers) expect(alpha(l)).toBeLessThanOrEqual(0.08)
    expect(Number(/^0 (\d+)px (\d+)px/.exec(layers[0])![2])).toBeLessThanOrEqual(3)
  })

  it('keeps the page wash quiet: the mint and sky fields sit within a hair of the page ground', () => {
    const d = (a: string, b: string) => { const [p, q] = [oklch(a), oklch(b)]; return Math.hypot(p[0] - q[0], p[1] * Math.cos((p[2] * Math.PI) / 180) - q[1] * Math.cos((q[2] * Math.PI) / 180), p[1] * Math.sin((p[2] * Math.PI) / 180) - q[1] * Math.sin((q[2] * Math.PI) / 180)) }
    for (const w of ['--wash-mint', '--wash-sky']) {
      expect(d(light[w], PAGE.light), w).toBeLessThanOrEqual(0.026)
      expect(d(dark[w], PAGE.dark), w).toBeLessThanOrEqual(0.018)
    }
  })

  it('hovers with a faint clean sky, not a grey film', () => {
    const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(light['--surface-hover'])!
    const [r, , b, a] = m.slice(1).map(Number)
    expect(b - r).toBeGreaterThanOrEqual(100)
    expect(a).toBeLessThanOrEqual(0.06)
  })
})
