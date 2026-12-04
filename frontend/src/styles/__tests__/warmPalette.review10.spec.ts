import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { hexOf } from './colourValue'

/* Round 10 (T1): the owner found the console "颜色过于暗调灰蒙，非常压抑" and asked for warm, bright, high-contrast,
   saturated colour. The contract the other lanes colour with (批6 共同规格 1): a brand orange for interaction (--brand,
   --brand-ink, --brand-soft, --on-brand), meaning colours at full chroma, words at 4.5:1 or more and dots and bars at
   3:1 or more on the paper.
   Round 11 (C2): the owner, with two reference screenshots, 「适当参考这类材质和风格。界面清爽一些。」 The neutrals turn
   from warm to cool-neutral: white cards on a very light cool grey page, neutral charcoal in dark (no brown); the status
   colours are brighter, and big figures have their own 3:1 tokens (--ok-display …).
   Round 11 (C3): 「整体还是以浅绿浅蓝色为主，不要这种土黄色或琥珀色」 — the interaction colour turns from the brand
   orange to a fresh sky leaning cyan, the warning from amber to a soft coral-orange, slow and degraded become a paler
   mint (--slow), information moves to cyan, and the dark theme is the cool charcoal of reference three. These read
   the theme files themselves; the browser-measured tables are in 设计规划/开发/C2/报告.md and C3/报告.md.
   Round 14 (12-01): the owner, 「原版的字体、边框颜色都比较淡，你的版本颜色过深，对比度和饱和度过高」, 「绿色就绿色，蓝色就蓝色，
   不要青蓝色。黄色就黄色、红色就红色，不要土黄色、土红色」 and 「渠道监控要有淡黄色和淡红色」. The interaction colour is a clean blue
   (H ≈ 257, no longer the sky at 228); the warning is yellow again (a lemon mark, gold words, never ochre), slow and
   degraded a light yellow, the error a pure red, information the same blue; coloured words step back to Tailwind's 600
   (3.3–5.1:1 on the paper in light) and dots and bars to its 400–500 (lighter than their words, no longer held to 3:1).
   Round 15 (the owner: the gold words read earthy): the light yellow words are an amber-gold (H 72–73 at the most chroma
   sRGB holds, upstream's text-amber-600), the marks lean with them (H 84–87); round 14's olive gold (#a87800, H 80 at
   L .60) now counts as earthy.
   Round 16 (the owner of dark: 「太亮了，会晃眼」; port upstream sub2api's mainline colours): the dark words are a pure
   Tailwind-400-level word (6.5:1 on the paper and the page, 6:1 on the sheet), the dots and bars the -500 level a step
   deeper than their words (4.8:1 on the paper), and the dark warning an amber yellow (H 78–96, upstream's amber), never
   a lemon. Light is unchanged. */

const here = dirname(fileURLToPath(import.meta.url))
const src = (p: string) => readFileSync(resolve(here, '..', '..', p), 'utf8')
const themes = {
  light: src('styles/theme/graphite-light.css'),
  dark: src('styles/theme/graphite-dark.css'),
} as const
const indexHtml = readFileSync(resolve(here, '..', '..', '..', 'index.html'), 'utf8')

/** A token's own value in a theme file (the first declaration, in the palette's own block). */
function token(css: string, name: string): string {
  const m = new RegExp(`\\s${name}:\\s*([^;]+);`).exec(css)
  expect(m, name).not.toBeNull()
  return m![1].trim()
}
/** Follow var() references inside the same file down to a hex colour. */
function hex(css: string, name: string): string {
  let v = token(css, name)
  for (let k = 0; k < 4 && v.startsWith('var('); k++) v = token(css, v.slice(4, -1).trim())
  v = hexOf(v) // round 17: the dark theme's oklch() values as painted (colourValue.ts)
  expect(v, name).toMatch(/^#[0-9a-f]{6}$/i)
  return v
}
const channels = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const linear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
function luminance(h: string): number {
  const [r, g, b] = channels(h).map(linear)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
/** OKLCH of an sRGB hex: [L, C, H°]. */
function oklch(h: string): [number, number, number] {
  const [r, g, b] = channels(h).map(linear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360]
}
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

const SURFACES = ['--surface-recessed', '--surface-base', '--surface-raised', '--surface-elevated']
const INKS = ['--ink-1', '--ink-2', '--ink-3', '--ink-4']
const WORDS = ['--ink-1', '--ink-2', '--ink-3', '--brand-ink', '--slow-ink', '--m-token-ink', '--m-request-ink', '--m-cost-ink', '--m-cache-ink', '--ok-ink', '--warn-ink', '--err-ink', '--info-ink']
const MARKS = ['--brand', '--m-token', '--m-request', '--m-cost', '--m-cache', '--ok', '--warn', '--err', '--info']
/** Round 15: an earthy yellow: a yellow-to-amber hue (60°–110°) with real colour, not a light step (L ≥ .78), that is
    either dull (chroma under .11: a mustard, ochre or khaki) or a dark olive (H 78 or more below L .70, as round 14's
    #a87800). Round 14 had called every hue under 76° ochre; the amber-gold words (H 68–76, chroma .125 or more) are not.
    Round 17 (「方案二」, the owner's pick from a live preview): dark's amber word is one notch calmer, L .766, chroma .109,
    so in dark the dull line is chroma .105. */
const isEarthyYellow = (h: string, dull = 0.11) => {
  const [L, C, H] = oklch(h)
  return C >= 0.05 && H >= 60 && H <= 110 && L < 0.78 && (C < dull || (H >= 78 && L < 0.7))
}
/** A mark (dot, bar) and the words of the same meaning colour */
const PAIRS = [['--brand', '--brand-ink'], ['--m-token', '--m-token-ink'], ['--m-request', '--m-request-ink'], ['--m-cost', '--m-cost-ink'], ['--m-cache', '--m-cache-ink'], ['--ok', '--ok-ink'], ['--warn', '--warn-ink'], ['--err', '--err-ink'], ['--info', '--info-ink'], ['--slow', '--slow-ink']]

describe.each(Object.entries(themes))('%s theme', (name, css) => {
  it('the neutrals are cool (hue 230–290 wherever they carry colour, chroma at most .022 in light, .026 in dark): no beige, no brown', () => {
    // Round 11 (C2) replaces round 10's warm neutrals (hue 45–90): the reference look is white on a faint cool grey;
    // C3 gives the dark theme the cool charcoal of reference three (chroma about .015 at hue 262).
    for (const t of [...SURFACES, ...INKS]) {
      const [, C, H] = oklch(hex(css, t))
      // round 12 (A2): the dark steps lean a touch toward upstream sub2api's slate (its dark-950 / 900 carry chroma .04);
      // .026 keeps them a clean blue-black, never its deep navy. Round 14: the lighter light inks (#232932 …, upstream's
      // gray-800 / 600 / 500 steps) carry the slate's hue a little more (chroma ≈ .018, upstream's grays are .02–.03);
      // the light surfaces stay all but neutral
      expect(C, t).toBeLessThanOrEqual(name === 'dark' ? 0.026 : SURFACES.includes(t) ? 0.008 : 0.022)
      if (C >= 0.003) {
        expect(H, t).toBeGreaterThanOrEqual(230)
        expect(H, t).toBeLessThanOrEqual(290)
      }
    }
  })

  it('has a 3:1 token for big figures in each status colour (availability, KPI numbers)', () => {
    for (const s of ['--ok-display', '--warn-display', '--err-display', '--info-display']) {
      expect(contrast(hex(css, s), hex(css, '--surface-base')), s).toBeGreaterThanOrEqual(3)
    }
  })

  it('has the interaction blue (round 14: a clean blue, H 250–265, no longer round 11\'s sky leaning cyan), and the accent and the primary button are it', () => {
    // round 14, the owner: 「蓝色就蓝色，不要青蓝色」
    const [, C, H] = oklch(hex(css, '--brand'))
    expect(H).toBeGreaterThanOrEqual(250)
    expect(H).toBeLessThanOrEqual(265)
    // round 17: dark's mark one notch calmer (chroma ×.68: .095)
    expect(C).toBeGreaterThanOrEqual(name === 'dark' ? 0.09 : 0.11)
    for (const t of ['--brand-ink', '--brand-soft', '--on-brand', '--brand-strong']) token(css, t)
    expect(token(css, '--accent')).toBe('var(--brand)')
    expect(token(css, '--accent-ink')).toBe('var(--brand-ink)')
    expect(token(css, '--btn-primary-ink')).toBe('var(--on-brand)')
    expect(token(css, '--focus-ring')).toBe('var(--brand)')
    // the button is a lighter step of the same blue (a pale solid face carrying deep navy words, in both themes)
    const [Lb, , Hb] = oklch(hex(css, '--btn-primary-bg'))
    expect(hueGap(Hb, H)).toBeLessThanOrEqual(8)
    expect(Lb).toBeGreaterThan(oklch(hex(css, '--brand'))[0])
  })

  it('the primary button reads at 4.5:1 or more', () => {
    expect(contrast(hex(css, '--on-brand'), hex(css, '--btn-primary-bg'))).toBeGreaterThanOrEqual(4.5)
  })

  it('the focus ring and the selected outline read at 3:1 or more on the paper and the page', () => {
    for (const bg of ['--surface-base', '--surface-recessed']) {
      expect(contrast(hex(css, '--focus-ring'), hex(css, bg)), bg).toBeGreaterThanOrEqual(3)
      expect(contrast(hex(css, '--brand-ring'), hex(css, bg)), bg).toBeGreaterThanOrEqual(3)
    }
  })

  it('has no earthy yellow among the interaction, status and big-figure colours, and only the warning and slow tones are yellow (round 15)', () => {
    // the rule itself: round 14's olive gold words were earthy, round 15's amber-gold ones are not
    expect(isEarthyYellow('#a87800'), 'round 14\'s olive gold').toBe(true)
    expect(isEarthyYellow('#b28100'), 'round 14\'s gold word').toBe(true)
    // round 11 (C3) banned yellow outright; round 14 brings it back for the warning and for slow and degraded (「淡黄色……很好」,
    // 「渠道监控要有淡黄色」) and bans only the earthy kind (「不要土黄色」): a mark is a lemon or a clear yellow, words a clear gold
    for (const t of ['--brand', '--brand-ink', '--ok', '--ok-ink', '--slow', '--slow-ink', '--warn', '--warn-ink', '--err', '--err-ink', '--info', '--info-ink', '--ok-display', '--warn-display', '--err-display', '--info-display']) {
      const [, C, H] = oklch(hex(css, t))
      expect(isEarthyYellow(hex(css, t), name === 'dark' ? 0.105 : 0.11), t).toBe(false)
      const yellowish = C >= 0.05 && H >= 60 && H <= 110
      expect(yellowish, t).toBe(/^--(warn|slow)/.test(t))
    }
  })

  it('the warning is yellow with amber-gold words (round 15), kept apart from the error red and the cost orange; information is the interaction blue (round 14: no cyan)', () => {
    const [, , warn] = oklch(hex(css, '--warn'))
    const err = oklch(hex(css, '--err'))[2]
    // the mark: a yellow, H 82–96 in light; in dark (round 16) upstream's amber level, H 78–96, still never a lemon
    expect(warn).toBeGreaterThanOrEqual(name === 'dark' ? 78 : 82)
    expect(warn).toBeLessThanOrEqual(96)
    // light words (round 15): an amber-gold, H 68–76 and chroma .125 or more (upstream's text-amber-600), 15° or less from
    // the mark; dark words a light gold (H 76–96)
    const [, warnInkC, warnInk] = oklch(hex(css, '--warn-ink'))
    if (name === 'light') {
      expect(warnInk).toBeGreaterThanOrEqual(68)
      expect(warnInk).toBeLessThanOrEqual(76)
      expect(warnInkC).toBeGreaterThanOrEqual(0.125)
      // the big-figure warning is the same amber-gold, a step lighter (3:1 or more, checked above)
      const [Ld, Cd, Hd] = oklch(hex(css, '--warn-display'))
      expect(Hd).toBeGreaterThanOrEqual(68)
      expect(Hd).toBeLessThanOrEqual(76)
      expect(Cd).toBeGreaterThanOrEqual(0.125)
      expect(Ld).toBeGreaterThan(oklch(hex(css, '--warn-ink'))[0])
    } else {
      expect(warnInk).toBeGreaterThanOrEqual(76)
      expect(warnInk).toBeLessThanOrEqual(96)
    }
    expect(hueGap(warn, warnInk)).toBeLessThanOrEqual(15)
    // the warning word stands apart from the cost orange (oklab .07 or more) and from the error red's word (40° or more)
    const lab = (h: string) => { const [L, C, H] = oklch(h); return [L, C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180)] }
    const apart = Math.hypot(...lab(hex(css, '--warn-ink')).map((v, i) => v - lab(hex(css, '--m-cost-ink'))[i]))
    expect(apart, 'warning word vs cost word').toBeGreaterThanOrEqual(0.07)
    expect(hueGap(warnInk, oklch(hex(css, '--err-ink'))[2]), 'warning word vs error word').toBeGreaterThanOrEqual(40)
    // the error is a pure red (H 18–32), neither round 11's rose nor an earthy red-brown
    expect(err).toBeGreaterThanOrEqual(18)
    expect(err).toBeLessThanOrEqual(32)
    expect(hueGap(warn, err)).toBeGreaterThanOrEqual(50)
    // information is the same clean blue as the interaction colour (round 11 had a cyan at 205, apart from the sky)
    const info = oklch(hex(css, '--info'))[2]
    expect(info).toBeGreaterThanOrEqual(250)
    expect(info).toBeLessThanOrEqual(265)
    expect(hueGap(info, oklch(hex(css, '--brand'))[2])).toBeLessThanOrEqual(8)
  })

  it('slow and degraded are a light yellow, paler than the warning, with gold words of their own, well apart from healthy green (round 14)', () => {
    // round 14, the owner: 「渠道监控的黄色与红色不见了，剩下了全部的绿色。要有淡黄色和淡红色」 (round 11 had made slow a paler mint)
    const [Lwarn, , Hwarn] = oklch(hex(css, '--warn'))
    const [Lslow, Cslow, Hslow] = oklch(hex(css, '--slow'))
    expect(Lslow).toBeGreaterThanOrEqual(Lwarn)
    expect(Cslow).toBeGreaterThanOrEqual(0.12)
    expect(hueGap(Hslow, Hwarn)).toBeLessThanOrEqual(12)
    expect(Hslow).toBeGreaterThanOrEqual(85)
    expect(Hslow).toBeLessThanOrEqual(105)
    // the words: amber-gold in light (round 15: upstream's text-amber-600, about 3.9:1 — the owner's lighter words; H 68–76),
    // bright in dark
    if (name === 'light') {
      const [, Ci, Hi] = oklch(hex(css, '--slow-ink'))
      expect(Hi).toBeGreaterThanOrEqual(68)
      expect(Hi).toBeLessThanOrEqual(76)
      expect(Ci).toBeGreaterThanOrEqual(0.125)
    }
    // round 17: dark's gold words one notch calmer, 8.4:1 or more (round 16: 9)
    for (const bg of ['--surface-base', '--surface-recessed']) {
      expect(contrast(hex(css, '--slow-ink'), hex(css, bg)), bg).toBeGreaterThanOrEqual(name === 'dark' ? 8.4 : 3.2)
    }
    // a slow pill reads apart from a healthy one: yellow words against green words
    expect(hueGap(oklch(hex(css, '--slow-ink'))[2], oklch(hex(css, '--ok-ink'))[2])).toBeGreaterThanOrEqual(50)
  })

  it('the neutral words read at 4.5:1 or more on the paper and the page; the coloured words are lighter (round 14) but still clear', () => {
    for (const w of WORDS) for (const bg of ['--surface-base', '--surface-elevated', '--surface-recessed']) {
      const c = contrast(hex(css, w), hex(css, bg))
      // body text keeps 4.5:1; coloured words in light are Tailwind's -600 step (upstream's text-<colour>-600), 3.4:1 or
      // more and the gold of the warning and slow words 3.2:1 or more (about 3.5:1 on the card) — the owner found the 4.5:1
      // words of rounds 10–13 too deep (「对比度和饱和度过高」); dark words (round 16: upstream's -400 level, 6.5:1 on the paper
      // and the page, 6:1 on the sheet; rounds 14–15 glowed at 8:1; round 17, 「方案二」, one notch calmer: 5.5:1 on the paper
      // and the page, 4.9:1 on the sheet — the red, 5.50 / 4.96)
      const min = /^--ink-/.test(w) ? 4.5 : name === 'dark' ? (bg === '--surface-elevated' ? 4.9 : 5.5) : /^--(warn|slow)-/.test(w) ? 3.2 : 3.4
      expect(c, `${w} on ${bg}`).toBeGreaterThanOrEqual(min)
    }
    // and in light no coloured word is deeper than Tailwind's -600 step: 5.1:1 or less on the paper (the indigo request
    // word, round 14 batch 2, 5.5:1 or less: indigo's own -600 is the deepest of Tailwind's ramps, 6.3:1)
    if (name === 'light') for (const w of WORDS.filter((x) => !/^--ink-/.test(x))) expect(contrast(hex(css, w), hex(css, '--surface-base')), w).toBeLessThanOrEqual(w === '--m-request-ink' ? 5.5 : 5.1)
  })

  it('every dot and bar colour is its words\' hue, a step lighter than the words in light (Tailwind 400–500), in dark no more than .045 over its words (round 16: upstream\'s -500 under a -400 word; round 17 calmer words)', () => {
    // round 11 C3 held every mark to 3:1 on the paper; round 14 takes upstream's lighter marks: a green dot is about 2.3:1,
    // a yellow one about 1.9:1, still visible (1.5:1 or more), and the state never rests on the dot alone (a word or a
    // figure goes with it)
    for (const [m, w] of PAIRS) {
      const [Lm, , Hm] = oklch(hex(css, m))
      const [Lw, , Hw] = oklch(hex(css, w))
      expect(hueGap(Hm, Hw), m).toBeLessThanOrEqual(/^--(warn|slow)$/.test(m) ? 15 : 6)
      if (name === 'light') {
        expect(Lm, m).toBeGreaterThanOrEqual(Lw + 0.04)
        expect(contrast(hex(css, m), hex(css, '--surface-base')), m).toBeGreaterThanOrEqual(1.5)
      } else {
        // round 16: the -500 level under a -400 word (rounds 14–15: lighter marks, 6:1 on the paper). Round 17 (「方案二」):
        // the words came down a notch and of the marks only the greens and the interaction blue, so the yellow, blue and
        // orange marks sit level with their words or a little over them (slow +.044, info +.041)
        expect(Lm, `${m} no more than .045 over its words`).toBeLessThanOrEqual(Lw + 0.045)
        expect(contrast(hex(css, m), hex(css, '--surface-base')), m).toBeGreaterThanOrEqual(4.8)
        expect(contrast(hex(css, m), hex(css, '--surface-elevated')), `${m} on the sheet`).toBeGreaterThanOrEqual(4.4)
      }
    }
  })

  it('the warm colours (cost orange, warning yellow, error red) stand well apart from the interaction blue', () => {
    const brand = oklch(hex(css, '--brand'))[2]
    for (const t of ['--m-cost', '--err', '--warn']) expect(hueGap(oklch(hex(css, t))[2], brand), t).toBeGreaterThanOrEqual(90)
  })

  // Round 14 (the owner: "contrast and saturation too high"): the marks keep real colour (each .12 or more, mean .14 or
  // more — round 9's calmed dark set averaged .136) but none is neon: at most Tailwind's own -500 chroma softened to
  // 92% (.21 or less; Tailwind's red-500 is .218)
  it('the meaning colours are saturated but not neon (round 9 had calmed the dark ones; mean chroma .136 there)', () => {
    const marks = MARKS.filter((m) => m !== '--brand' && m !== '--info')
    const chroma = marks.map((m) => oklch(hex(css, m))[1])
    // Round 19: the approved dark Token line uses the softer brand blue (C .105).
    marks.forEach((m, i) => {
      if (name === 'dark' && m === '--m-token') expect(chroma[i], m).toBeCloseTo(0.105, 2)
      else expect(chroma[i], m).toBeGreaterThanOrEqual(0.12)
    })
    marks.forEach((m, i) => expect(chroma[i], m).toBeLessThanOrEqual(0.21))
    expect(chroma.reduce((x, y) => x + y, 0) / chroma.length).toBeGreaterThanOrEqual(0.14)
  })
})

describe('dark theme', () => {
  it('is a clean blue-black (round 12, A), with ink-3 at 6:1 or more on the paper (round 17; 7:1 before)', () => {
    // round 11's charcoal (page .205, paper .246, sheet .305) sat in the mid greys; round 12 lowers the black point the way
    // Primer (#0d1117 / #151b23) and shadcn (.145 / .205) do, a touch of blue, steps by lightness only
    const [L, C] = oklch(hex(themes.dark, '--surface-recessed'))
    expect(L).toBeGreaterThanOrEqual(0.15)
    expect(L).toBeLessThanOrEqual(0.19)
    expect(C).toBeGreaterThanOrEqual(0.012)
    const ladder = ['--surface-recessed', '--surface-sunk', '--surface-base', '--surface-raised', '--surface-elevated'].map((t) => oklch(hex(themes.dark, t))[0])
    for (let i = 1; i < ladder.length; i++) expect(ladder[i]).toBeGreaterThan(ladder[i - 1])
    expect(ladder[4]).toBeLessThanOrEqual(0.26)
    for (const t of SURFACES) {
      const [, c, h] = oklch(hex(themes.dark, t))
      expect(c, t).toBeLessThanOrEqual(0.026)
      expect(h, t).toBeGreaterThanOrEqual(245)
      expect(h, t).toBeLessThanOrEqual(275)
    }
    // round 17 (「方案二」): the inks one notch calmer, ink-3 at L .675: 6:1 or more (round 12 A to 16: 7)
    expect(contrast(hex(themes.dark, '--ink-3'), hex(themes.dark, '--surface-base'))).toBeGreaterThanOrEqual(6)
  })
})

describe('light theme (round 11, C2)', () => {
  it('lays white cards on a very light cool grey page', () => {
    expect(hex(themes.light, '--surface-base').toLowerCase()).toBe('#ffffff')
    const [L, C, H] = oklch(hex(themes.light, '--surface-recessed'))
    expect(L).toBeGreaterThanOrEqual(0.965)
    expect(L).toBeLessThanOrEqual(0.986) // round 12 (A2): upstream sub2api's gray-50 page is L .985
    expect(C).toBeLessThanOrEqual(0.008)
    expect(H).toBeGreaterThanOrEqual(230)
    expect(H).toBeLessThanOrEqual(270)
  })
})

describe('first frame', () => {
  it('index.html paints each theme’s page ground before the styles load, in a layer below every app style', () => {
    const block = /<style>\s*@layer first-frame \{([\s\S]*?)\}\s*<\/style>/.exec(indexHtml)
    expect(block).not.toBeNull()
    const light = /html \{ background: (#[0-9a-f]{6});/.exec(block![1])
    const dark = /html\.dark \{ background: (#[0-9a-f]{6});/.exec(block![1])
    expect(light?.[1]).toBe(hex(themes.light, '--surface-recessed'))
    expect(dark?.[1]).toBe(hex(themes.dark, '--surface-recessed'))
  })
})
