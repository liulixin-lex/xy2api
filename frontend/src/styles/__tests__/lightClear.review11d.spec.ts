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
   Values are computed by 设计规划/开发/C4/_work/palette.mjs; the browser-measured table is in C4/报告.md.

   Round 14 (12-01) keeps light and clear but takes the depth out. The owner: 「原版的字体、边框颜色都比较淡，你的版本颜色过深，
   对比度和饱和度过高」; 「绿色就绿色，蓝色就蓝色，不要青蓝色……淡黄色、淡红色、淡蓝色、淡绿色、淡紫色之类很好」; 「各种边框不要过于明显」.
   - a light wash is a Tailwind 100–200 tone of the family's own hue at 34–55%: over the white card a light green, light
     yellow, light red, light blue, light violet (L ≈ .94–.98), with colour in it; a dark wash keeps its family's hue
     (yellow's is a low-chroma dark gold — allowed; greens do not drift to teal, reds do not drift to pink);
   - light words are upstream's Tailwind 600 step (L ≈ .55–.64, 3.4–5.1:1 on the card; the yellow words a clear gold,
     about 3.5:1, like upstream's text-yellow-600) instead of the deepest step that cleared 4.5:1; marks are Tailwind
     400–500, lighter than the words; dark words glow at 9:1 or more;
   - the interaction colour is a clean blue (H ≈ 257, no longer the sky at 228): a pale blue solid face with deep navy words. */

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

/** The yellow families: a lemon mark over gold words (round 14) */
const YELLOW = ['warn', 'slow', 'plat-opencode_go', 'cat-3']

describe('light, faint, pure washes (round 14; round 11 C4 made them bright and clear)', () => {
  it.each(families('light'))('light %s: the wash is a Tailwind 100–200 tone of its own hue at 34–55%%, a light tint over the card with colour in it', (n, mark, _ink, soft) => {
    const [base, a] = own(soft)
    const [Lb, Cb] = oklch(base)
    expect(Lb, n).toBeGreaterThan(oklch(mark)[0] + 0.04)
    expect(Lb, n).toBeGreaterThanOrEqual(0.86)
    expect(Lb, n).toBeLessThanOrEqual(0.965)
    expect(Cb, n).toBeGreaterThanOrEqual(0.045)
    expect(a, n).toBeGreaterThanOrEqual(0.34)
    expect(a, n).toBeLessThanOrEqual(0.55)
    const [L, C, H] = oklch(over(base, a, PAPER.light))
    expect(L, n).toBeGreaterThanOrEqual(0.94)
    expect(L, n).toBeLessThanOrEqual(0.985)
    expect(C, n).toBeGreaterThanOrEqual(0.015)
    // the family's own hue: Tailwind's orange-200 is itself a peach some 24° yellower than orange-500, so orange may sit
    // further from its mark, but never a cream (76° or less)
    const orange = oklch(mark)[2] >= 35 && oklch(mark)[2] <= 60
    if (orange) expect(H, n).toBeLessThanOrEqual(76)
    expect(hueGap(H, oklch(mark)[2]), n).toBeLessThanOrEqual(orange ? 30 : 15)
  })

  it.each(families('dark'))('dark %s: the wash reads as clear tinted glass in its own hue — more colour than a grey film, never a deep block', (n, mark, _ink, soft) => {
    const [base, a] = own(soft)
    expect(a, n).toBeGreaterThanOrEqual(0.09)
    expect(a, n).toBeLessThanOrEqual(0.23)
    const comp = over(base, a, PAPER.dark)
    const [L, C, H] = oklch(comp)
    // round 14 (batch 2) eased the orange glass (its base #c95b09 from 23% to 16%: a warm orange block read heavy on
    // the dark paper), so orange keeps a little less colour (.018 or more) — still a tint of its hue, not a grey film
    const orange = oklch(mark)[2] >= 35 && oklch(mark)[2] <= 60
    expect(C, n).toBeGreaterThanOrEqual(orange ? 0.018 : 0.025)
    expect(C, n).toBeLessThanOrEqual(0.06)
    expect(L, n).toBeLessThanOrEqual(0.32)
    // round 14: the base is solved per hue so the glass keeps the family's hue (greens do not drift to teal, reds not to
    // pink); yellow's glass is a low-chroma dark gold (H ≈ 96), so round 12's "no olive 95–150" no longer covers yellow,
    // and the other families stay out of the olive zone
    expect(hueGap(H, oklch(mark)[2]), n).toBeLessThanOrEqual(15)
    if (!YELLOW.includes(n)) expect(H > 100 && H < 135, `${n} olive ${H}`).toBe(false)
  })
})

describe('words: lighter, Tailwind 600 (round 14; round 11 C4 had the deepest step just over 4.5:1)', () => {
  it.each(families('light'))('light %s: upstream\'s -600 step — no deeper than 5.1:1 on the card, clear on the paper, the page, its own wash and the chosen wash', (n, mark, ink, soft) => {
    const [base, a] = own(soft)
    const sel = Number.parseFloat(catL['--sel-mix']) / 100
    const [L, , H] = oklch(ink)
    expect(L, n).toBeGreaterThanOrEqual(0.54)
    expect(L, n).toBeLessThanOrEqual(0.645)
    expect(contrast(ink, PAPER.light), n).toBeGreaterThanOrEqual(3.4)
    expect(contrast(ink, PAPER.light), n).toBeLessThanOrEqual(5.1)
    const grounds = [PAPER.light, PAGE.light, over(base, a, PAPER.light), over(base, a, PAGE.light), over(mark, sel, PAPER.light), over(mark, sel, PAGE.light)]
    const min = Math.min(...grounds.map((g) => contrast(ink, g)))
    // the gold words (about 3.5:1 on the card) are the floor; every other colour's words 3.3:1 or more on any of its grounds
    expect(min, n).toBeGreaterThanOrEqual(YELLOW.includes(n) ? 3 : 3.3)
    // the mark is the lighter step of the same colour (the gold words sit a little warmer than their lemon mark)
    expect(oklch(mark)[0], n).toBeGreaterThanOrEqual(L + 0.04)
    expect(hueGap(H, oklch(mark)[2]), n).toBeLessThanOrEqual(YELLOW.includes(n) ? 15 : 4)
  })

  it.each(families('dark'))('dark %s: the words glow (chroma ≥ .085, L .78–.87), 9:1 on the paper and 7:1 or more on the page, the sheet, the own wash and the chosen wash', (n, mark, ink, soft) => {
    const [L, C] = oklch(ink)
    expect(L, n).toBeGreaterThanOrEqual(0.78)
    expect(L, n).toBeLessThanOrEqual(0.87)
    expect(C, n).toBeGreaterThanOrEqual(0.085)
    expect(contrast(ink, PAPER.dark), n).toBeGreaterThanOrEqual(9)
    const [base, a] = own(soft)
    const sel = Number.parseFloat(catD['--sel-mix']) / 100
    for (const g of [PAGE.dark, dark['--surface-elevated'], over(base, a, PAPER.dark), over(mark, sel, PAPER.dark), over(mark, sel, PAGE.dark)]) expect(contrast(ink, g), `${n} on ${g}`).toBeGreaterThanOrEqual(7)
  })

  it('dark marks are bright and saturated: L ≥ .70, chroma ≥ .12, 6:1 or more on the paper', () => {
    for (const n of ['ok', 'warn', 'err', 'info', 'brand', 'm-token', 'm-request', 'm-cost', 'm-cache']) {
      const [L, C] = oklch(dark[`--${n}`])
      expect(L, n).toBeGreaterThanOrEqual(0.7)
      expect(C, n).toBeGreaterThanOrEqual(0.12)
      expect(contrast(dark[`--${n}`], PAPER.dark), n).toBeGreaterThanOrEqual(6)
    }
  })

  // Round 14 (batch 2, the owner: "cache read is blue everywhere"): cache moved to the blue and requests to indigo, whose
  // -600 step is naturally the deepest of the four (Tailwind's own indigo-600 is 6.3:1); ours stays under 5.5:1
  it('metric words in light are Tailwind\'s -600 step: 3.5:1 or more on the paper, the page and a hovered row, no deeper than 5.5:1', () => {
    for (const m of ['token', 'request', 'cost', 'cache']) {
      const ink = light[`--m-${m}-ink`]
      const c = Math.min(...[PAPER.light, PAGE.light, light['--surface-head']].map((g) => contrast(ink, g)))
      expect(c, m).toBeGreaterThanOrEqual(3.5)
      expect(contrast(ink, PAPER.light), m).toBeLessThanOrEqual(5.5)
      // the metric's mark (a bar, a dot) is the lighter step of the same hue
      expect(oklch(light[`--m-${m}`])[0], m).toBeGreaterThan(oklch(ink)[0])
      expect(hueGap(oklch(light[`--m-${m}`])[2], oklch(ink)[2]), m).toBeLessThanOrEqual(6)
    }
  })
})

describe('the primary button and the interaction blue (round 14; round 11 C4 had the sky)', () => {
  it('light: a pale blue solid face (H 248–265, no cyan) with deep navy words (7:1 at rest, 6:1 under the pointer)', () => {
    const bg = light['--btn-primary-bg'], hov = light['--btn-primary-bg-hover']
    const [L, , H] = oklch(bg)
    expect(L).toBeGreaterThanOrEqual(0.74)
    expect(H).toBeGreaterThanOrEqual(248); expect(H).toBeLessThanOrEqual(265)
    expect(light['--btn-primary-ink']).toBe('var(--on-brand)')
    expect(contrast(light['--on-brand'], bg)).toBeGreaterThanOrEqual(7)
    expect(contrast(light['--on-brand'], hov)).toBeGreaterThanOrEqual(6)
    expect(oklch(light['--on-brand'])[1]).toBeGreaterThanOrEqual(0.04) // a deep navy, not black
    expect(hueGap(oklch(light['--on-brand'])[2], H)).toBeLessThanOrEqual(15)
  })

  it('the primary button carries --on-brand at 7:1 or more in both themes', () => {
    for (const t of [light, dark]) expect(contrast(t['--on-brand'], t['--btn-primary-bg'].startsWith('var(') ? t['--brand'] : t['--btn-primary-bg'])).toBeGreaterThanOrEqual(7)
  })

  it('every solid --brand face carries --on-brand at 4.5:1 or more (chips and dialogs paint bg-[--brand] text-[--on-brand])', () => {
    // ConfirmDialog, GroupsView, ScheduledTestsPanel, VersionBadge … write text-sm labels on bg-[var(--brand)]
    for (const [name, t] of [['light', light], ['dark', dark]] as const) expect(contrast(t['--on-brand'], t['--brand']), name).toBeGreaterThanOrEqual(4.5)
  })

  it('the chosen segment and page number are a pale solid blue, a step deeper than the nav wash, its blue words 4:1 or more', () => {
    const [Ls, , Hs] = oklch(light['--seg-thumb-bg'])
    const [nb, na] = own(light['--brand-soft'])
    expect(Ls).toBeGreaterThanOrEqual(0.93)
    expect(Ls).toBeLessThan(oklch(over(nb, na, PAPER.light))[0])
    expect(hueGap(Hs, oklch(light['--brand'])[2])).toBeLessThanOrEqual(8)
    // round 14: the brand words are the lighter -600 step (5:1 on the card), so on the pale thumb they read about 4.2:1
    expect(contrast(light['--seg-thumb-ink'] === 'var(--brand-ink)' ? light['--brand-ink'] : light['--seg-thumb-ink'], light['--seg-thumb-bg'])).toBeGreaterThanOrEqual(4)
  })
})

describe('a cleaner frame (round 11, C4: 「界面最好干净一些」)', () => {
  it('draws fainter lines in a cool tone (no grey-heavy rules)', () => {
    // round 14, the owner: 「各种边框不要过于明显、高对比度和粗线框，淡化边框」 — a step fainter again (8 / 13 / 6% → 7 / 11 / 5%)
    expect(alpha(light['--line'])).toBeLessThanOrEqual(0.07)
    expect(alpha(light['--line-strong'])).toBeLessThanOrEqual(0.11)
    expect(alpha(light['--paper-line'])).toBeLessThanOrEqual(0.05)
    // an input's edge is lighter at the top than at the bottom in light, like the paper's (light from above)
    expect(alpha(light['--input-line'])).toBeLessThan(alpha(light['--input-line-bottom']))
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
