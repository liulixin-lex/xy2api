import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { hexOf } from './colourValue'

/* Review 11 (G1 #9): a probe's degraded check is the light mint on its strip, but its tip card drew the state dot in the
   observing grey (rgb 135,138,141). The tip now has a slow tone: the dot the light mint of the block, the word the slow
   ink, each pulled toward the tip's text so it reads on the tip (dark in the light theme, light in the dark one). Measured
   on both tip grounds: the dot ≥ 3:1 (a mark), the word ≥ 4.5:1 (small text), the dot in the slow mint's hue. The other
   businesses' observing state keeps its grey.
   Round 17 (the owner: tooltips follow the theme): the dark theme's tip is dark (#1f2630) and writes the slow word and dot
   in the dark theme's own slow ink and mark (schedQuality.css, the dark .sq-tip rule), read here as the cascade gives
   them to the tip. */

const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
// Round 17: the dark theme's oklch() values (「方案二」) read as the browser paints them, #rrggbb (colourValue.ts)
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], hexOf(m[2].trim())]))
const block = (css: string, head: string) => css.slice(css.indexOf(head), css.indexOf('\n}', css.indexOf(head)))
const sq = strip(read('schedQuality.css'))
const tip = tokens(block(sq, '.sq-tip {'))
const base = tokens(strip(read('tokens.css')))
const THEMES = {
  light: { ...base, ...tip, ...tokens(block(strip(read('theme/graphite-light.css')), ':root[data-palette="graphite"]:not([data-theme="dark"]) {')) },
  dark: {
    ...base, ...tip, ...tokens(block(strip(read('theme/graphite-dark.css')), ':root[data-palette="graphite"][data-theme="dark"] {')),
    // round 17: the dark tip's own rule (unlayered, beside the tip's), its words the dark inks
    ...tokens(block(sq, ':root[data-palette="graphite"][data-theme="dark"] .sq-tip {')),
  },
}

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const unlin = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)
const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
function oklab(h: string): number[] {
  const [r, g, b] = rgb(h).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function fromOklab([L, A, B]: number[]): string {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, unlin(v))) * 255).toString(16).padStart(2, '0')).join('')
}
const hue = (h: string) => { const [, a, b] = oklab(h); return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 }
/** A token's colour: a hex, a var() to another, or color-mix(in oklab, X N%, Y). */
function colour(t: Record<string, string>, value: string): string {
  value = value.trim()
  if (value.startsWith('#')) return value
  const v = /^var\((--[a-z0-9-]+)\)$/.exec(value)
  if (v) return colour(t, t[v[1]])
  const mix = /^color-mix\(in oklab, (.+?) (\d+)%, (.+)\)$/.exec(value)
  expect(mix, value).not.toBeNull()
  const p = Number(mix![2]) / 100
  const [x, y] = [oklab(colour(t, mix![1])), oklab(colour(t, mix![3]))]
  return fromOklab(x.map((c, i) => c * p + y[i] * (1 - p)))
}

describe('the tip’s slow tone (review 11, G1 #9)', () => {
  it('has its own word colour and dot, and the observing state keeps its grey dot', () => {
    expect(sq).toMatch(/\.sq-tip__tone--slow \{ color: var\(--tip-slow\); \}/)
    expect(sq).toMatch(/\.sq-tip__tone--slow \.sq-tip__dot \{ background: var\(--tip-slow-dot\); \}/)
    expect(sq).toMatch(/\.sq-tip__tone--observe \.sq-tip__dot \{ background: var\(--tip-observe\); \}/)
  })

  it.each(Object.entries(THEMES))('%s: the dot ≥ 3:1 and the word ≥ 4.5:1 on the tip, the dot in the slow mint’s hue', (_theme, t) => {
    const ground = colour(t, t['--color-tooltip-bg'])
    const dot = colour(t, t['--tip-slow-dot'])
    const word = colour(t, t['--tip-slow'])
    expect(contrast(dot, ground)).toBeGreaterThanOrEqual(3)
    expect(contrast(word, ground)).toBeGreaterThanOrEqual(4.5)
    expect(Math.abs(hue(dot) - hue(t['--slow']))).toBeLessThan(8)
    // a mint, not the observing grey it was
    const [, a, b] = oklab(dot)
    expect(Math.hypot(a, b)).toBeGreaterThan(0.06)
  })
})
