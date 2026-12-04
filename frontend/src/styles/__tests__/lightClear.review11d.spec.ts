import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { hexTokens } from './colourValue'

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
   - the interaction colour is a clean blue (H ≈ 257, no longer the sky at 228): a pale blue solid face with deep navy words.

   Round 15 (12-02), the owner of dark: 「不要过于深过于沉过于高对比度，也不要过于亮。淡色、纯色即可」. A capsule's dark wash (platforms,
   rate bands, categories, and the status pills' --tone-*-fill) is no longer a faint film (L ≈ .25, chroma ≈ .03) but a clear
   tint of its family's pure hue: over the paper L .34–.37, chroma .075 or more (teal and cyan .055, yellow .07: sRGB holds
   no more at that lightness), within 10° of the pure hue; the chosen wash is the mark mixed into it (--sel-into), a step
   brighter. The status --*-soft stay the faint washes of banners and panels. Words keep 9:1 on the paper, 6:1 on the
   wash and 5:1 on the chosen wash (round 14: 7:1). In light the green words on green washes are #009242 (4.05:1) and the
   yellow marks lean amber (H 84–87) over amber-gold words.

   Round 16 (12-02), the owner of dark: 「在暗色模式下太亮了，会晃眼」, then with upstream sub2api's mainline screenshots
   「参考这类配色……可以直接移植或略微更改」. Dark follows upstream's formula: a capsule is a wash close to the page (upstream's
   -900/20; over the paper L .245–.27, chroma .035 or more, its own hue) with a pure Tailwind-400-level word (L .70–.84,
   chroma .12–.185; 6.5:1 on the paper, 6:1 on the wash, 5.2:1 on the chosen wash), and a mark at the -500 level, a step
   deeper than its word (L .62–.82, 4.8:1 on the paper). Light is unchanged.

   Round 17 (12-03, 「方案二」, chosen by the owner from a live preview: dark still a little bright, colour only an accent):
   every dark word one notch calmer, L −.06 and chroma ×.68 (floor L .62), the greens (word and mark) L −.06, chroma ×.70:
   the words are L .655–.765, chroma .085–.13, 5.3:1 or more on the paper, the page and the head, 4.9:1 on the sheets.
   The washes and the non-green marks stay, so a word on its wash reads 4.6–4.9:1 or more, and the capsule's chosen wash
   (the mark mixed in at --sel-into 9%) 4.35:1 — under the 4.5 line on the hover of a few violet, pink and red capsules,
   recorded as it is. Light is unchanged. */

const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
const block = (css: string, head: string) => css.slice(css.indexOf(head), css.indexOf('\n}', css.indexOf(head)))
const light = tokens(block(strip(read('theme/graphite-light.css')), ':root[data-palette="graphite"]:not([data-theme="dark"]) {'))
// Round 17: the dark theme's oklch() values read as the browser paints them (colourValue.ts)
const dark = hexTokens(tokens(block(strip(read('theme/graphite-dark.css')), ':root[data-palette="graphite"][data-theme="dark"] {')))
const category = strip(read('category.css'))
const catL = tokens(block(category, ':root {'))
const catD = { ...catL, ...hexTokens(tokens(block(category, ':root.dark {'))) }
const accents = strip(read('theme/accents.css'))
const accL = tokens(block(accents, '\n:root {'))
const accD = tokens(block(accents, '\n.dark {'))
/** Round 16: accents.css's second .dark block, the dark ink ladder that the Tailwind -200 / -300 / -400 steps take in dark. */
const accRampD = tokens(block(accents.slice(accents.indexOf('\n.dark {') + 1), '\n.dark {'))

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
/** A wash written as its own bright tone, color-mix(in oklab, #hex N%, transparent), or (round 15, some dark washes) as an
    opaque hex → [hex, alpha]. */
const own = (v: string) => {
  if (/^#[0-9a-f]{6}$/.test(v)) return [v, 1] as const
  const m = /^color-mix\(in oklab, (#[0-9a-f]{6}) (\d+)%, transparent\)$/.exec(v)
  expect(m, v).not.toBeNull()
  return [m![1], Number(m![2]) / 100] as const
}
function oklab(h: string): number[] {
  const [r, g, b] = rgb(h).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function fromOklab([L, A, B]: number[]): string {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const enc = (x: number) => { const v = Math.min(1, Math.max(0, x)); return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055 }
  return '#' + [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((v) => Math.round(enc(v) * 255).toString(16).padStart(2, '0')).join('')
}
/** oklch(L% C H) → hex (the accents ramps). */
const oklchHex = (v: string) => { const [L, C, H] = /oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)/.exec(v)!.slice(1).map(Number); return fromOklab([L / 100, C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180)]) }
/** color-mix(in oklab, <mark> p, <wash>) as the browser mixes it (premultiplied by alpha) → [hex, alpha]: round 15's dark
    chosen wash, the mark mixed into the wash. */
const mixInto = (mark: string, p: number, [wash, a]: readonly [string, number]) => {
  const out = p + (1 - p) * a
  const [m, w] = [oklab(mark), oklab(wash)]
  return [fromOklab(m.map((x, i) => (x * p + w[i] * a * (1 - p)) / out)), out] as const
}
/** The pure hue of each family (round 15), and the family each capsule colour and pill tone belongs to. */
const PURE = { green: 150, blue: 258, yellow: 88, red: 25, violet: 293, purple: 305, orange: 54, pink: 352, indigo: 277, teal: 182, rose: 12, cyan: 215, sky: 242 }
const FAMILY: Record<string, keyof typeof PURE> = {
  'tier-1': 'green', 'tier-2': 'blue', 'tier-3': 'violet', 'tier-4': 'orange', 'tier-5': 'red',
  'cat-1': 'blue', 'cat-2': 'violet', 'cat-3': 'yellow', 'cat-4': 'pink', 'cat-5': 'orange', 'cat-6': 'indigo', 'cat-7': 'green', 'cat-8': 'red',
  'plat-openai': 'green', 'plat-anthropic': 'orange', 'plat-gemini': 'blue', 'plat-antigravity': 'purple', 'plat-kimi': 'pink',
  'plat-zhipu': 'indigo', 'plat-deepseek': 'teal', 'plat-minimax': 'rose', 'plat-composite': 'cyan', 'plat-opencode_go': 'yellow',
  'plat-typesafe': 'sky', 'plat-cline': 'violet',
  ok: 'green', warn: 'yellow', slow: 'yellow', err: 'red', info: 'blue', exempt: 'violet',
}
/** The dark capsule wash over the paper. Round 15: a clear tint at L .34–.37. Round 16 (the owner: dark "too bright, it
    dazzles"; port upstream's colours): upstream's wash close to the page (-900/20) — L .245–.27, still a tint of its own
    hue (within 10° of the family's pure hue) with colour in it (chroma .035 or more). */
const expectCalmTint = (n: string, wash: readonly [string, number]) => {
  const [L, C, H] = oklch(over(wash[0], wash[1], PAPER.dark))
  const family = FAMILY[n]
  expect(family, n).toBeDefined()
  expect(L, `${n} L`).toBeGreaterThanOrEqual(0.245)
  expect(L, `${n} L`).toBeLessThanOrEqual(0.27)
  expect(C, `${n} chroma`).toBeGreaterThanOrEqual(0.035)
  expect(hueGap(H, PURE[family]), `${n} H ${H.toFixed(1)} vs ${family}`).toBeLessThanOrEqual(10)
}

const PAPER = { light: light['--surface-base'], dark: dark['--surface-base'] }
const PAGE = { light: light['--surface-recessed'], dark: dark['--surface-recessed'] }
/** The dark table row states (tokens.css: the paper with a breath of the interaction blue, opaque), mixed in oklab as the
    browser mixes them: a hovered row, the target row, a ticked row, a ticked row under the pointer. */
const tokensCss = strip(read('tokens.css'))
const ROWS_DARK = ['--color-bg-row-hover', '--color-bg-target', '--color-bg-selected', '--color-bg-selected-hover'].map((n) => {
  const m = new RegExp(`${n}: color-mix\\(in oklab, var\\(--surface-base\\) ([\\d.]+)%, var\\((--brand|--accent)\\)\\);`).exec(tokensCss)
  expect(m, n).not.toBeNull()
  const tint = dark[m![2]].startsWith('var(') ? dark[dark[m![2]].slice(4, -1)] : dark[m![2]]
  const p = Number(m![1]) / 100
  return [n, fromOklab(oklab(PAPER.dark).map((x, i) => x * p + oklab(tint)[i] * (1 - p)))] as const
})
const ROW_HOVER_DARK = ROWS_DARK[0][1]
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

describe('light, faint, pure washes; dark capsules on calm tints near the page (round 16; round 15 clear tints, round 14 pure, round 11 C4 bright and clear)', () => {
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
    // further from its mark, but never a cream (76° or less). Round 15 moved the yellow marks toward amber (H 84–87, over
    // amber-gold words), so the lemon wash (Tailwind yellow-200, H ≈ 99) sits up to 16° from them, within 12° of yellow
    const orange = oklch(mark)[2] >= 35 && oklch(mark)[2] <= 60
    if (orange) expect(H, n).toBeLessThanOrEqual(76)
    if (YELLOW.includes(n)) expect(hueGap(H, PURE.yellow), `${n} a lemon wash`).toBeLessThanOrEqual(12)
    expect(hueGap(H, oklch(mark)[2]), n).toBeLessThanOrEqual(orange ? 30 : YELLOW.includes(n) ? 16 : 15)
  })

  // A capsule's dark wash (platforms, rate bands, categories): round 15 a clear tint, round 16 upstream's wash near the page
  it.each(families('dark').filter(([n]) => CATS.includes(n)))('dark %s (round 16): the capsule wash is a tint of its pure hue close to the page, L .245–.27 over the paper, with colour in it', (n, _mark, _ink, soft) => {
    expectCalmTint(n, own(soft))
  })

  it.each(['ok', 'warn', 'slow', 'err', 'info', 'exempt'])('dark --tone-%s-fill (round 16): a status pill\'s wash is the same tint near the page, beside the faint --*-soft kept for banners', (n) => {
    expectCalmTint(n, own(accD[`--tone-${n}-fill`]))
    // in light the pills keep the status washes (exempt its own violet at 12%), and slow has a pill token of its own
    expect(accL[`--tone-${n}-fill`], n).toBe(n === 'exempt' ? 'color-mix(in oklab, var(--color-violet-500) 12%, transparent)' : `var(--${n}-soft)`)
    if (n === 'exempt') return
    // the pill's words: 6:1 or more on its wash over the paper and the page, 5.4:1 over a hovered row (round 15: 6:1).
    // Round 17: the calmer words read 4.9:1 or more on the wash (the red, 4.93; green and yellow 7:1), 4.75:1 over a hovered row
    for (const ground of [PAPER.dark, PAGE.dark]) expect(contrast(dark[`--${n}-ink`], over(...own(accD[`--tone-${n}-fill`]), ground)), `${n} words`).toBeGreaterThanOrEqual(4.9)
    expect(contrast(dark[`--${n}-ink`], over(...own(accD[`--tone-${n}-fill`]), ROW_HOVER_DARK)), `${n} words over a hovered row`).toBeGreaterThanOrEqual(4.75)
    // round 15 kept the pill a clear step brighter than the faint banner wash; round 16 brings the pill down beside it:
    // within ±.03 in lightness of the banner's wash (its hue is checked above)
    const banner = oklch(over(...own(dark[`--${n}-soft`]), PAPER.dark))[0], pill = oklch(over(...own(accD[`--tone-${n}-fill`]), PAPER.dark))[0]
    expect(Math.abs(pill - banner), `${n} pill L ${pill.toFixed(4)} vs banner L ${banner.toFixed(4)}`).toBeLessThanOrEqual(0.03)
  })

  it('dark exempt pill (round 16): the dark violet-300 word (the console\'s dark ladder, accents.css) reads 6:1 or more on the violet wash', () => {
    expect(accD['--tone-exempt-ink']).toBe('var(--color-violet-300)')
    // in dark violet-300 is the dark ladder's -300 step (a step lighter and softer than -400), not the light ramp's
    expect(accRampD['--color-violet-300'], 'a dark violet-300').toMatch(/^oklch\(/)
    const ink = oklchHex(accRampD['--color-violet-300'])
    const [L, C] = oklch(ink), [L4, C4] = oklch(oklchHex(accRampD['--color-violet-400']))
    expect(L).toBeGreaterThan(L4)
    expect(C).toBeLessThan(C4)
    for (const ground of [PAPER.dark, PAGE.dark]) expect(contrast(ink, over(...own(accD['--tone-exempt-fill']), ground))).toBeGreaterThanOrEqual(6)
  })

  it.each(families('dark').filter(([n]) => !CATS.includes(n)))('dark %s: the status and nav wash stays clear tinted glass in its own hue — more colour than a grey film, never a deep block', (n, mark, _ink, soft) => {
    const [base, a] = own(soft)
    if (n === 'warn' || n === 'slow') {
      // round 16: the yellow banners are the yellow pill and capsule wash (a dark gold base solved for the navy paper at a
      // high alpha, as the yellow capsules since round 15); round 14's L .30, H 96 gold was the brightest, olive-leaning
      // block on the page. The composited checks below still hold
      expect(soft, n).toBe(accD[`--tone-${n}-fill`])
      expect(soft, n).toBe(catD['--cat-3-soft'])
    } else {
      expect(a, n).toBeGreaterThanOrEqual(0.09)
      expect(a, n).toBeLessThanOrEqual(0.23)
    }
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

  // Round 16 (the owner: dark "too bright, it dazzles"; port upstream's colours): the coloured words in dark are a pure
  // Tailwind-400-level word, as upstream writes them (dark:text-<hue>-400), neither round 15's pastel (L .82 at chroma
  // .105) nor neon. Rounds 14–15 had them glow (L .78–.87, chroma .085 or more, 9:1 on the paper).
  // Round 17 (「方案二」): one notch calmer, L −.06 and chroma ×.68 (greens ×.70): L .655–.77, chroma .08–.13; 5.3:1 on the
  // paper, the page, the sunk ground and the head, 4.9:1 on the sheets, 5.2:1 on a hovered row; 4.9:1 on a capsule or pill
  // wash (4.6:1 on a banner wash), 4.35:1 on the chosen wash, 4.4:1 on the wash over a hovered row (round 16: 6.5 / 6 / 6 /
  // 6 / 5.5 / 5.2 / 5.4).
  it.each(families('dark').filter(([n]) => n !== 'brand'))('dark %s (round 17): a calm word (L .655–.77, chroma .08–.13), 5.3:1 on the paper, the page, the sunk ground and the head, 4.9:1 on the sheets, 5.2:1 on a hovered row, 4.9:1 on a capsule or pill wash (4.6:1 on a banner wash), 4.35:1 on the chosen wash, 4.4:1 on the wash over a hovered row', (n, mark, ink, soft) => {
    const [L, C] = oklch(ink)
    expect(L, n).toBeGreaterThanOrEqual(0.655)
    expect(L, n).toBeLessThanOrEqual(0.77)
    expect(C, n).toBeGreaterThanOrEqual(0.08)
    expect(C, n).toBeLessThanOrEqual(0.13)
    const floors: Record<string, number> = { '--surface-base': 5.3, '--surface-recessed': 5.3, '--surface-sunk': 5.3, '--surface-head': 5.3, '--surface-raised': 4.9, '--surface-elevated': 4.9 }
    for (const [g, min] of Object.entries(floors)) expect(contrast(ink, dark[g]), `${n} on ${g}`).toBeGreaterThanOrEqual(min)
    expect(contrast(ink, ROW_HOVER_DARK), `${n} on a hovered row`).toBeGreaterThanOrEqual(5.2)
    // the own washes, with their floors: a capsule's tint (4.9:1); a state's faint banner wash (--*-soft: a banner is not
    // a capsule, 4.6:1) and its pill's tint (--tone-*-fill, 4.9:1)
    const washes = STATUS.includes(n)
      ? [[...own(soft), 4.6], [...own(accD[`--tone-${n}-fill`]), 4.9]] as const
      : [[...own(soft), 4.9]] as const
    // the chosen wash: a capsule's is the mark mixed into its wash at --sel-into (round 15); a state's and the nav's,
    // the mark at --sel-mix over the ground, as before
    const chosen = CATS.includes(n) ? [mixInto(mark, Number.parseFloat(catD['--sel-into']) / 100, own(soft))] : [[mark, Number.parseFloat(catD['--sel-mix']) / 100] as const]
    for (const ground of [PAPER.dark, PAGE.dark]) {
      for (const [w, a, min] of washes) expect(contrast(ink, over(w, a, ground)), `${n} on its wash ${w} ${a} over ${ground}`).toBeGreaterThanOrEqual(min)
      for (const [w, a] of chosen) expect(contrast(ink, over(w, a, ground)), `${n} on the chosen wash over ${ground}`).toBeGreaterThanOrEqual(4.35)
    }
    for (const [w, a] of washes) expect(contrast(ink, over(w, a, ROW_HOVER_DARK)), `${n} on its wash over a hovered row`).toBeGreaterThanOrEqual(4.4)
  })

  // The interaction blue is not a meaning colour and round 16 left it as it was: its words kept round 14's glow. Round 17
  // (「方案二」) brings them down with every other word: L −.06, chroma ×.68 (L .759, chroma .062, 8.3:1 on the paper)
  it('dark brand (round 17): the interaction words a calm pale blue (chroma ≥ .055, L .74–.80), 8:1 on the paper, 7:1 on the page and the sheet, 6:1 on the nav wash, 5:1 on the chosen wash', () => {
    const [, mark, ink, soft] = families('dark').find(([n]) => n === 'brand')!
    const [L, C] = oklch(ink)
    expect(L).toBeGreaterThanOrEqual(0.74)
    expect(L).toBeLessThanOrEqual(0.8)
    expect(C).toBeGreaterThanOrEqual(0.055)
    expect(contrast(ink, PAPER.dark)).toBeGreaterThanOrEqual(8)
    for (const g of [PAGE.dark, dark['--surface-elevated']]) expect(contrast(ink, g), `on ${g}`).toBeGreaterThanOrEqual(7)
    for (const ground of [PAPER.dark, PAGE.dark]) {
      expect(contrast(ink, over(...own(soft), ground)), `on the nav wash over ${ground}`).toBeGreaterThanOrEqual(6)
      expect(contrast(ink, over(mark, Number.parseFloat(catD['--sel-mix']) / 100, ground)), `on the chosen wash over ${ground}`).toBeGreaterThanOrEqual(5)
    }
  })

  // Round 15: the owner found the deep greens heavy. A green word on a green wash (a state, the OpenAI platform, the cheap
  // band, category 7) is #009242; a green figure standing on the row (a paid amount, input tokens, a
  // good latency) is upstream's green-600 step, lighter still; dark's state green is its own, apart from the category green
  // (round 16: upstream's green-400 level, a touch lighter and more saturated than the category green's word)
  it('greens (round 15; round 16 dark): the words on green washes at L ≈ .578 (4:1 on the card), the standalone figures at upstream\'s green-600, dark\'s state green a touch more saturated than the category green', () => {
    const tiers = strip(read('inkTiers.css'))
    const tiersL = tokens(block(tiers, ':root {'))
    for (const [n, v] of [['--ok-ink', light['--ok-ink']], ...['plat-openai', 'tier-1', 'cat-7'].map((c) => [`--${c}-ink`, catL[`--${c}-ink`]])]) {
      const [L, , H] = oklch(v)
      expect(L, n).toBeGreaterThanOrEqual(0.57)
      expect(L, n).toBeLessThanOrEqual(0.59)
      expect(hueGap(H, PURE.green), n).toBeLessThanOrEqual(4)
      expect(contrast(v, PAPER.light), n).toBeGreaterThanOrEqual(4)
    }
    for (const [n, v] of [['--amt-paid', accL['--amt-paid']], ['--tok-in-ink', tiersL['--tok-in-ink']], ['--lat-good', tiersL['--lat-good']]]) {
      const [L, , H] = oklch(v)
      expect(L, n).toBeGreaterThanOrEqual(0.6)
      expect(L, n).toBeLessThanOrEqual(0.63)
      expect(hueGap(H, PURE.green), n).toBeLessThanOrEqual(4)
      expect(contrast(v, PAPER.light), n).toBeGreaterThanOrEqual(3.5)
      expect(L, `${n} lighter than the words on green washes`).toBeGreaterThan(oklch(light['--ok-ink'])[0])
    }
    // dark: a charge or a state (success, paid, a good latency, input tokens) reads its own green, apart from the
    // category greens it may sit beside (the OpenAI name next to a paid total). Round 15 kept them .025 apart; round 16
    // brings both to upstream's -400 level, so the state green is a touch more saturated (.005 or more chroma) and the
    // two stay two colours (.01 or more apart in oklab), one hue
    const apart = (x: string, y: string) => Math.hypot(...oklab(x).map((v, i) => v - oklab(y)[i]))
    for (const c of ['plat-openai', 'tier-1', 'cat-7']) {
      const cat = catD[`--${c}-ink`]
      expect(dark['--ok-ink'], c).not.toBe(cat)
      expect(oklch(dark['--ok-ink'])[1], `${c}: the state green more saturated`).toBeGreaterThanOrEqual(oklch(cat)[1] + 0.005)
      expect(apart(dark['--ok-ink'], cat), c).toBeGreaterThanOrEqual(0.01)
      expect(hueGap(oklch(dark['--ok-ink'])[2], oklch(cat)[2]), c).toBeLessThanOrEqual(4)
    }
    expect(accD['--amt-paid'], 'a paid amount in dark is the state green').toBe('var(--ok-ink)')
  })

  it('round 19: Token marks and words take the brand blue family on both papers', () => {
    for (const [theme, palette] of [['light', light], ['dark', dark]] as const) {
      for (const suffix of ['', '-ink']) {
        const token = palette[`--m-token${suffix}`]
        const brand = palette[`--brand${suffix}`]
        expect(hueGap(oklch(token)[2], oklch(brand)[2])).toBeLessThanOrEqual(2)
        if (theme === 'light') expect(token).toBe(brand)
      }
      for (const ground of [PAPER[theme], PAGE[theme]]) {
        expect(contrast(palette['--m-token-ink'], ground)).toBeGreaterThanOrEqual(theme === 'light' ? 4 : 7)
      }
    }
  })

  // Round 16 (upstream's -500 bar under a -400 word): a dark mark (dot, bar, line) is at the -500 level, a step deeper
  // than its words, L .62–.82, and still clear: 4.8:1 on the paper, 4.4:1 on the sheet and a hovered row, 3:1 on every
  // row state. Rounds 14–15 had them lighter (L .70 or more, 6:1 on the paper).
  // Round 17 (「方案二」): the words came down a notch and of the marks only the greens and the interaction blue did (L −.06,
  // chroma ×.70 / ×.68), so the yellow, blue and orange marks now sit level with their words or a little lighter (slow
  // +.044, info +.041), no longer a step deeper; the interaction blue's mark is chroma .095
  it('dark marks (round 16; round 17) stay saturated: L .62–.82, chroma ≥ .09, no more than .045 lighter than their words, 4.8:1 on the paper, 4.4:1 on the sheet and a hovered row, 3:1 on every row', () => {
    for (const n of ['ok', 'warn', 'slow', 'err', 'info', 'brand', 'm-token', 'm-request', 'm-cost', 'm-cache']) {
      const mark = dark[`--${n}`]
      const [L, C] = oklch(mark)
      expect(L, n).toBeGreaterThanOrEqual(0.62)
      expect(L, n).toBeLessThanOrEqual(0.82)
      expect(C, n).toBeGreaterThanOrEqual(0.09)
      expect(L, `${n} at most .045 lighter than its words`).toBeLessThanOrEqual(oklch(dark[`--${n}-ink`])[0] + 0.045)
      expect(contrast(mark, PAPER.dark), n).toBeGreaterThanOrEqual(4.8)
      expect(contrast(mark, dark['--surface-elevated']), `${n} on the sheet`).toBeGreaterThanOrEqual(4.4)
      expect(contrast(mark, ROW_HOVER_DARK), `${n} on a hovered row`).toBeGreaterThanOrEqual(4.4)
      for (const [row, g] of ROWS_DARK) expect(contrast(mark, g), `${n} on ${row}`).toBeGreaterThanOrEqual(3)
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
