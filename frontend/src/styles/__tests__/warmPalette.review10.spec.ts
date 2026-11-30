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
   colours are brighter, and big figures have their own 3:1 tokens (--ok-display …). These read the theme files
   themselves; the browser-measured table on the production build is in 设计规划/开发/C2/报告.md. */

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

describe.each(Object.entries(themes))('%s theme', (name, css) => {
  it('the neutrals are cool-neutral (hue 230–290 wherever they carry colour, chroma at most .016): no beige, no brown', () => {
    // Round 11 (C2) replaces round 10's warm neutrals (hue 45–90): the reference look is white on a faint cool grey.
    for (const t of [...SURFACES, ...INKS]) {
      const [, C, H] = oklch(hex(css, t))
      expect(C, t).toBeLessThanOrEqual(0.016)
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

  it('has the brand orange, and the accent and the primary button are it', () => {
    const [, C, H] = oklch(hex(css, '--brand'))
    expect(H).toBeGreaterThanOrEqual(40)
    expect(H).toBeLessThanOrEqual(60)
    expect(C).toBeGreaterThanOrEqual(0.15)
    for (const t of ['--brand-ink', '--brand-soft', '--on-brand']) token(css, t)
    expect(token(css, '--accent')).toBe('var(--brand)')
    expect(token(css, '--accent-ink')).toBe('var(--brand-ink)')
    expect(token(css, '--btn-primary-bg')).toBe('var(--brand)')
    expect(token(css, '--btn-primary-ink')).toBe('var(--on-brand)')
    expect(token(css, '--focus-ring')).toBe('var(--brand)')
  })

  it('the primary button reads at 4.5:1 or more', () => {
    expect(contrast(hex(css, '--on-brand'), hex(css, '--brand'))).toBeGreaterThanOrEqual(4.5)
  })

  it('every word token reads at 4.5:1 or more on the paper and the page', () => {
    for (const w of WORDS) for (const bg of ['--surface-base', '--surface-elevated', '--surface-recessed']) {
      expect(contrast(hex(css, w), hex(css, bg)), `${w} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('every dot and bar colour reads at 3:1 or more on the paper', () => {
    // Round 11: the owner asked for a fresh, bright amber. The light warning mark is a deliberate exception at 2:1:
    // a warning always comes with words (the pill's label, the readout, the tip), and its text uses --warn-ink.
    for (const m of MARKS) {
      expect(contrast(hex(css, m), hex(css, '--surface-base')), m).toBeGreaterThanOrEqual(m === '--warn' ? 2 : 3)
    }
  })

  it('the cost coral and the error rose stand apart from the brand orange', () => {
    const brand = oklch(hex(css, '--brand'))[2]
    expect(hueGap(oklch(hex(css, '--m-cost'))[2], brand)).toBeGreaterThanOrEqual(18)
    expect(hueGap(oklch(hex(css, '--err'))[2], brand)).toBeGreaterThanOrEqual(30)
    expect(hueGap(oklch(hex(css, '--warn'))[2], brand)).toBeGreaterThanOrEqual(25)
  })

  it('the meaning colours are saturated (round 9 had calmed the dark ones; mean chroma .136 there)', () => {
    const marks = MARKS.filter((m) => m !== '--brand' && m !== '--info')
    const chroma = marks.map((m) => oklch(hex(css, m))[1])
    marks.forEach((m, i) => expect(chroma[i], m).toBeGreaterThanOrEqual(0.12))
    expect(chroma.reduce((x, y) => x + y, 0) / chroma.length).toBeGreaterThanOrEqual(0.15)
  })
})

describe('dark theme', () => {
  it('is neutral charcoal one step brighter than dead black, with ink-3 at 7:1 or more on the paper', () => {
    expect(oklch(hex(themes.dark, '--surface-recessed'))[0]).toBeGreaterThanOrEqual(0.165)
    // neutral: hardly any chroma (round 10's warm charcoal had .005–.008 at hue 56–67, read as brown in the screenshots)
    for (const t of SURFACES) expect(oklch(hex(themes.dark, t))[1], t).toBeLessThanOrEqual(0.006)
    expect(contrast(hex(themes.dark, '--ink-3'), hex(themes.dark, '--surface-base'))).toBeGreaterThanOrEqual(7)
  })
})

describe('light theme (round 11, C2)', () => {
  it('lays white cards on a very light cool grey page', () => {
    expect(hex(themes.light, '--surface-base').toLowerCase()).toBe('#ffffff')
    const [L, C, H] = oklch(hex(themes.light, '--surface-recessed'))
    expect(L).toBeGreaterThanOrEqual(0.965)
    expect(L).toBeLessThanOrEqual(0.98)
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
