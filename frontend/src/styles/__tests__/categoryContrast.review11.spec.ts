import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { hexOf } from './colourValue'

/* Round 11 (C1): the category colours (platforms, rate bands, generic categories, probe records) are fresh and bright,
   and still read. Washes are composited over the paper the way the browser does (sRGB alpha); the browser-measured table
   for the production build is in 设计规划/开发/C1/报告.md.
   Round 14 (the owner, 12-01: 「原版的字体、边框颜色都比较淡，你的版本颜色过深，对比度和饱和度过高」; 「淡黄色、淡红色、淡蓝色、
   淡绿色、淡紫色之类很好」): in light the words step back to upstream's Tailwind 600 (3.4–5.1:1 on the paper, the yellow a
   clear gold at about 3.5:1, like upstream's text-yellow-600) and the marks to Tailwind 400–500 — lighter than their
   words, in the same hue, visible but no longer held to 3:1 (a yellow dot is about 1.8:1). Dark keeps its glowing words
   (9:1 or more on the paper) and its bright marks (6:1 or more).
   Round 15 (the owner of dark: 「不要过于深过于沉过于高对比度……淡色、纯色即可」): a dark wash is a clear tint of its hue (some written
   as an opaque hex) and the chosen wash is the mark mixed into it (--sel-into), so the words keep 6:1 on the wash and 5:1 on
   the chosen wash (round 14: 7:1 on both). Light is unchanged: the chosen wash is the mark at --sel-mix over the ground.
   Round 16 (the owner: dark 「太亮了，会晃眼」; port upstream sub2api's mainline colours: a -900/20 wash near the page, a
   -400 word over a -500 bar): the dark words are a pure -400-level word (L .70–.84, chroma .12–.185; 6.5:1 on the paper,
   6:1 on the wash, 5.2:1 on the chosen wash) and the mark a step deeper (L .62–.82, 4.8:1 on the paper, 4.4:1 on the sheet
   and a hovered row, 3:1 on every row state); rounds 14–15 had a lighter mark (6:1) under glowing words (9:1).
   Round 17 (「方案二」, the owner's pick from a live preview): the dark words one notch calmer, L −.06 and chroma ×.68 (the
   greens ×.70): L .655–.77, chroma .08–.13, 5.5:1 on the paper, 4.9:1 on the wash, 4.35:1 on the chosen wash (the hover
   of a few violet, pink and red capsules sits under the 4.5 line, recorded as it is). Only the green marks came down
   with them, so the other marks now sit level with their words or up to .015 lighter, no longer a step deeper. */
const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', '..', p), 'utf8')
const category = read('styles/category.css')
const light = read('styles/theme/graphite-light.css')
const dark = read('styles/theme/graphite-dark.css')

const block = (css: string, head: string) => css.slice(css.indexOf(head), css.indexOf('\n}', css.indexOf(head)))
// Round 17: the dark theme's oklch() values (「方案二」) read as the browser paints them, #rrggbb (colourValue.ts)
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], hexOf(m[2].trim())]))
const lightTokens = tokens(block(category, ':root {'))
const darkTokens = { ...lightTokens, ...tokens(block(category, ':root.dark {')) }
const paper = { light: tokens(light)['--surface-base'], dark: tokens(dark)['--surface-base'] }
const themeTokens = { light: tokens(light), dark: tokens(dark) }
/** A category token's colour, following var(--…) into the theme file (round 11 C3: the slow record is var(--slow)). */
const resolveIn = (t: Record<string, string>, theme: 'light' | 'dark', n: string) => {
  let v = t[n]
  for (let k = 0; k < 3 && v?.startsWith('var('); k++) { const ref = v.slice(4, -1).trim(); v = t[ref] ?? themeTokens[theme][ref] }
  return v
}
const page = { light: tokens(light)['--surface-recessed'], dark: tokens(dark)['--surface-recessed'] }
/** The dark sheet (a drawer, a popover) a mark may sit on. */
const sheetDark = tokens(dark)['--surface-elevated']

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const over = (fg: string, a: number, bg: string) => '#' + rgb(fg).map((c, i) => Math.round((c * a + rgb(bg)[i] * (1 - a)) * 255).toString(16).padStart(2, '0')).join('')
const pct = (v: string) => parseFloat(v) / 100

const NAMES = Object.keys(lightTokens).filter((k) => /^--(plat-(?!grok|command_code|default)[a-z_]+|tier-\d|cat-\d)$/.test(k))
/** The yellow families (OpenCode Go, generic category 3): a light-yellow mark over gold words, the two a few degrees apart. */
const isYellow = (n: string) => n === '--plat-opencode_go' || n === '--cat-3'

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
/** A wash as [hex, alpha]: color-mix(in oklab, #hex N%, transparent), or an opaque hex (round 15's teal, cyan and sky). */
const washOf = (v: string, mark: string, softMix: string): [string, number] => {
  if (/^#[0-9a-f]{6}$/.test(v)) return [v, 1]
  const m = /^color-mix\(in oklab, (#[0-9a-f]{6}) (\d+)%, transparent\)$/.exec(v)
  return m ? [m[1], pct(m[2])] : [mark, pct(softMix)]
}
/** color-mix(in oklab, mark p, wash) premultiplied, as the browser mixes it → [hex, alpha] (round 15's dark chosen wash). */
const mixInto = (mark: string, p: number, [wash, a]: [string, number]): [string, number] => {
  const out = p + (1 - p) * a
  const [x, y] = [oklab(mark), oklab(wash)]
  return [fromOklab(x.map((v, i) => (v * p + y[i] * a * (1 - p)) / out)), out]
}
/** The dark table row states (tokens.css: the paper with a breath of the interaction blue, opaque, mixed in oklab): a
    hovered row, the target row, a ticked row, a ticked row under the pointer. */
const rowsDark = ['--color-bg-row-hover', '--color-bg-target', '--color-bg-selected', '--color-bg-selected-hover'].map((n) => {
  const m = new RegExp(`${n}: color-mix\\(in oklab, var\\(--surface-base\\) ([\\d.]+)%, var\\(--(?:brand|accent)\\)\\);`).exec(read('styles/tokens.css'))
  if (!m) throw new Error(`no ${n} in tokens.css`)
  const p = pct(m[1]), [x, y] = [oklab(paper.dark), oklab(tokens(dark)['--brand'])]
  return [n, fromOklab(x.map((v, i) => v * p + y[i] * (1 - p)))] as const
})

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

describe.each([['light', lightTokens, paper.light, page.light], ['dark', darkTokens, paper.dark, page.dark]] as const)('%s theme', (_theme, t, bg, pageBg) => {
  it('defines the whole set: 12 coloured platforms, 5 rate bands, 8 categories, each with -ink and -soft', () => {
    expect(NAMES.filter((n) => n.startsWith('--plat-'))).toHaveLength(12)
    expect(NAMES.filter((n) => n.startsWith('--tier-'))).toHaveLength(5)
    expect(NAMES.filter((n) => n.startsWith('--cat-'))).toHaveLength(8)
    for (const n of NAMES) for (const s of ['', '-ink']) expect(t[n + s], n + s).toMatch(/^#[0-9a-f]{6}$/)
  })

  it.each(NAMES)('%s (round 16; round 17 dark): a mark and its words in one hue, the mark lighter in light and level with the words or deeper in dark; the words clear on the paper, the wash and the chosen wash', (n) => {
    const mark = t[n], ink = t[`${n}-ink`]
    const wash = washOf(t[`${n}-soft`], mark, t['--soft-mix'])
    // the chosen wash: light, the mark at --sel-mix over the ground; dark (round 15), the mark mixed into the wash at --sel-into
    const chosen: [string, number] = _theme === 'light' ? [mark, pct(t['--sel-mix'])] : mixInto(mark, pct(t['--sel-into']), wash)
    // the words and the mark are one colour: the amber-gold words of a yellow sit a little warmer than its lemon mark
    expect(hueGap(oklch(mark)[2], oklch(ink)[2]), 'hue').toBeLessThanOrEqual(isYellow(n) ? 15 : 4)
    // chips sit on the paper and on the page ground (the plaza's filters): both count
    const washes = [bg, pageBg].map((ground) => over(wash[0], wash[1], ground))
    const chosens = [bg, pageBg].map((ground) => over(chosen[0], chosen[1], ground))
    const grounds = [...washes, ...chosens]
    if (_theme === 'light') {
      // the mark is Tailwind 400–500 (a dot, a bar, a ring): lighter than the words, still visible on the paper
      expect(oklch(mark)[0], 'mark lighter than the words').toBeGreaterThanOrEqual(oklch(ink)[0] + 0.04)
      expect(contrast(mark, bg), 'mark').toBeGreaterThanOrEqual(1.5)
      // the words are Tailwind 600 (upstream's text-<colour>-600): no deeper than 5.1:1 on the paper, the gold 3.4:1 or more
      expect(contrast(ink, bg), 'words').toBeGreaterThanOrEqual(3.4)
      expect(contrast(ink, bg), 'words').toBeLessThanOrEqual(5.1)
      for (const g of grounds) expect(contrast(ink, g), `words on ${g}`).toBeGreaterThanOrEqual(isYellow(n) ? 3 : 3.3)
    } else {
      // round 16: the mark (a dot, a bar, a ring) at upstream's -500 level, a step deeper than the -400 word, still
      // saturated and clear on the paper, the sheet, a hovered row and every row state
      const [mL, mC] = oklch(mark), [L, C] = oklch(ink)
      expect(mL, 'mark L').toBeGreaterThanOrEqual(0.62)
      expect(mL, 'mark L').toBeLessThanOrEqual(0.82)
      expect(mC, 'mark chroma').toBeGreaterThanOrEqual(0.12)
      // round 17: the words came down a notch, the non-green marks stayed: a mark is at most .02 lighter than its words
      expect(mL, 'mark no lighter than the words (+.02)').toBeLessThanOrEqual(L + 0.02)
      expect(contrast(mark, bg), 'mark').toBeGreaterThanOrEqual(4.8)
      expect(contrast(mark, sheetDark), 'mark on the sheet').toBeGreaterThanOrEqual(4.4)
      expect(contrast(mark, rowsDark[0][1]), 'mark on a hovered row').toBeGreaterThanOrEqual(4.4)
      for (const [row, g] of rowsDark) expect(contrast(mark, g), `mark on ${row}`).toBeGreaterThanOrEqual(3)
      // round 16: a pure -400-level word — neither round 15's pastel (L .82, chroma .105) nor neon (L .70–.84, chroma
      // .12–.185, 6.5:1 on the paper). Round 17: one notch calmer (L −.06, chroma ×.68): L .655–.77, chroma .08–.13, 5.5:1
      expect(L, 'words L').toBeGreaterThanOrEqual(0.655)
      expect(L, 'words L').toBeLessThanOrEqual(0.77)
      expect(C, 'words chroma').toBeGreaterThanOrEqual(0.08)
      expect(C, 'words chroma').toBeLessThanOrEqual(0.13)
      expect(contrast(ink, bg), 'words').toBeGreaterThanOrEqual(5.5)
      // round 15 took the floors to 6:1 on the wash and 5:1 on the chosen wash; round 16 kept 6:1 on the wash near the
      // page and 5.2:1 on the chosen wash; round 17's calmer words read 4.9:1 on the wash (red 4.93) and 4.35:1 on the
      // chosen wash (MiniMax 4.36, the red band 4.37, Zhipu and indigo 4.39, Kimi and pink 4.40)
      for (const g of washes) expect(contrast(ink, g), `words on the wash ${g}`).toBeGreaterThanOrEqual(4.9)
      for (const g of chosens) expect(contrast(ink, g), `words on the chosen wash ${g}`).toBeGreaterThanOrEqual(4.35)
      // the chosen wash is the brighter one, so the words read a little softer on it than on the wash
      for (const [i, g] of chosens.entries()) expect(contrast(ink, g), 'chosen under the wash').toBeLessThan(contrast(ink, washes[i]))
    }
  })

  it('draws the probe records in light green, light yellow and light red (round 14: 「渠道监控要有淡黄色和淡红色」), light exceptions in light, marks clear in dark (round 16: 4.8:1)', () => {
    // Round 14: the owner, 「渠道监控的黄色与红色不见了，剩下了全部的绿色。要有淡黄色和淡红色」 — round 11 had made a slow record
    // a paler mint. In light all three are deliberate exceptions to 3:1 (about 1.9 / 1.5 / 2.7:1 on the white card):
    // colour is not the only cue, a record's state is also its height (full, about 60%, about 35%) and a tap or focus
    // reads its time, state and latency; no words are drawn on the probe colours (readings use -ink or -display tokens).
    expect(t['--probe-slow']).toBe('var(--slow)')
    const want = { '--probe-ok': [140, 160], '--probe-slow': [85, 105], '--probe-fail': [15, 35] } as const
    // dark: the records are marks at upstream's -500 level (round 16; rounds 14–15 asked 6 / 6 / 5.5:1 of brighter ones)
    const min = _theme === 'light' ? { '--probe-ok': 1.7, '--probe-slow': 1.4, '--probe-fail': 2.4 } : { '--probe-ok': 4.8, '--probe-slow': 4.8, '--probe-fail': 4.8 }
    for (const [n, m] of Object.entries(min)) {
      const v = resolveIn(t, _theme, n)
      expect(v, n).toMatch(/^#[0-9a-f]{6}$/)
      expect(contrast(v, bg), n).toBeGreaterThanOrEqual(m)
      // light, not deep: the light ones stay under 3:1 on the white card
      if (_theme === 'light') expect(contrast(v, bg), n).toBeLessThan(3)
      const [, C, H] = oklch(v)
      expect(C, n).toBeGreaterThanOrEqual(0.12)
      expect(H, n).toBeGreaterThanOrEqual(want[n as keyof typeof want][0])
      expect(H, n).toBeLessThanOrEqual(want[n as keyof typeof want][1])
    }
  })
})
