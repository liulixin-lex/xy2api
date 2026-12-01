import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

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
   the theme files themselves; the browser-measured tables are in 设计规划/开发/C2/报告.md and C3/报告.md. */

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
const WORDS = ['--ink-1', '--ink-2', '--ink-3', '--brand-ink', '--m-token-ink', '--m-request-ink', '--m-cost-ink', '--m-cache-ink', '--ok-ink', '--warn-ink', '--err-ink', '--info-ink']
const MARKS = ['--brand', '--m-token', '--m-request', '--m-cost', '--m-cache', '--ok', '--warn', '--err', '--info']
/** Hues that read as amber, earthy yellow or yellow (oklch): none of the meaning colours may sit here (round 11, C3). */
const isAmberOrYellow = (h: string) => {
  const [, C, H] = oklch(h)
  return C >= 0.06 && H >= 60 && H <= 115
}

describe.each(Object.entries(themes))('%s theme', (name, css) => {
  it('the neutrals are cool (hue 230–290 wherever they carry colour, chroma at most .016 in light, .026 in dark): no beige, no brown', () => {
    // Round 11 (C2) replaces round 10's warm neutrals (hue 45–90): the reference look is white on a faint cool grey;
    // C3 gives the dark theme the cool charcoal of reference three (chroma about .015 at hue 262).
    for (const t of [...SURFACES, ...INKS]) {
      const [, C, H] = oklch(hex(css, t))
      // round 12 (A2): the dark steps lean a touch toward upstream sub2api's slate (its dark-950 / 900 carry chroma .04);
      // .026 keeps them a clean blue-black, never its deep navy
      expect(C, t).toBeLessThanOrEqual(name === 'dark' ? 0.026 : 0.016)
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

  it('has the interaction sky (round 11, C3: sky leaning cyan, no longer the brand orange), and the accent and the primary button are it', () => {
    const [, C, H] = oklch(hex(css, '--brand'))
    expect(H).toBeGreaterThanOrEqual(218)
    expect(H).toBeLessThanOrEqual(236)
    expect(C).toBeGreaterThanOrEqual(0.11)
    for (const t of ['--brand-ink', '--brand-soft', '--on-brand', '--brand-strong']) token(css, t)
    expect(token(css, '--accent')).toBe('var(--brand)')
    expect(token(css, '--accent-ink')).toBe('var(--brand-ink)')
    expect(token(css, '--btn-primary-ink')).toBe('var(--on-brand)')
    expect(token(css, '--focus-ring')).toBe('var(--brand)')
    // the button is the sky itself or one step deeper of the same hue (light: white words need the deeper step)
    expect(hueGap(oklch(hex(css, '--btn-primary-bg'))[2], H)).toBeLessThanOrEqual(4)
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

  it('has no amber and no earthy yellow among the interaction, status and big-figure colours (round 11, C3)', () => {
    for (const t of ['--brand', '--brand-ink', '--ok', '--ok-ink', '--slow', '--slow-ink', '--warn', '--warn-ink', '--err', '--err-ink', '--info', '--info-ink', '--ok-display', '--warn-display', '--err-display', '--info-display']) {
      expect(isAmberOrYellow(hex(css, t)), t).toBe(false)
    }
  })

  it('the warning is a soft coral-orange leaning red, kept apart from the error rose; information is cyan, apart from the sky', () => {
    const warn = oklch(hex(css, '--warn'))[2]
    const err = oklch(hex(css, '--err'))[2]
    expect(warn).toBeGreaterThanOrEqual(30)
    expect(warn).toBeLessThanOrEqual(52)
    expect(hueGap(warn, err)).toBeGreaterThanOrEqual(24)
    expect(hueGap(oklch(hex(css, '--info'))[2], oklch(hex(css, '--brand'))[2])).toBeGreaterThanOrEqual(15)
  })

  it('slow and degraded are a paler mint of the healthy mint (reference three), with words of their own at 4.5:1', () => {
    const [Lok, , Hok] = oklch(hex(css, '--ok'))
    const [Lslow, , Hslow] = oklch(hex(css, '--slow'))
    expect(Lslow).toBeGreaterThan(Lok + 0.05)
    expect(hueGap(Hslow, Hok)).toBeLessThanOrEqual(12)
    for (const bg of ['--surface-base', '--surface-recessed']) {
      expect(contrast(hex(css, '--slow-ink'), hex(css, bg)), bg).toBeGreaterThanOrEqual(4.5)
    }
    // the slow words lean a little toward cyan, so a slow pill reads apart from a healthy one (主控 11-30)
    expect(oklch(hex(css, '--slow-ink'))[2] - oklch(hex(css, '--ok-ink'))[2]).toBeGreaterThanOrEqual(10)
  })

  it('every word token reads at 4.5:1 or more on the paper and the page', () => {
    for (const w of WORDS) for (const bg of ['--surface-base', '--surface-elevated', '--surface-recessed']) {
      expect(contrast(hex(css, w), hex(css, bg)), `${w} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('every dot and bar colour reads at 3:1 or more on the paper (round 11 C3: the amber exception is gone)', () => {
    for (const m of MARKS) {
      expect(contrast(hex(css, m), hex(css, '--surface-base')), m).toBeGreaterThanOrEqual(3)
    }
  })

  it('the warm colours (cost coral, warning, error) stand well apart from the interaction sky', () => {
    const brand = oklch(hex(css, '--brand'))[2]
    for (const t of ['--m-cost', '--err', '--warn']) expect(hueGap(oklch(hex(css, t))[2], brand), t).toBeGreaterThanOrEqual(90)
  })

  it('the meaning colours are saturated (round 9 had calmed the dark ones; mean chroma .136 there)', () => {
    const marks = MARKS.filter((m) => m !== '--brand' && m !== '--info')
    const chroma = marks.map((m) => oklch(hex(css, m))[1])
    marks.forEach((m, i) => expect(chroma[i], m).toBeGreaterThanOrEqual(0.12))
    expect(chroma.reduce((x, y) => x + y, 0) / chroma.length).toBeGreaterThanOrEqual(0.15)
  })
})

describe('dark theme', () => {
  it('is a clean blue-black (round 12, A), with ink-3 at 7:1 or more on the paper', () => {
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
    expect(contrast(hex(themes.dark, '--ink-3'), hex(themes.dark, '--surface-base'))).toBeGreaterThanOrEqual(7)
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
