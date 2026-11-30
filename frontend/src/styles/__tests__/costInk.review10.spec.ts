import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 10 (T8): in the light theme the cost words (--m-cost-ink, #bf391f) read as an error: the same lightness as the
   error rose (--err-ink) and only 16° of hue from it. The coral is now more saturated and stands apart from the error
   rose, the brand orange's words and the account charge's orange (OKLab distance ≥ .07 from each, was .055–.059),
   still 4.5:1 or more on the paper. Reads the theme file itself. */

const here = dirname(fileURLToPath(import.meta.url))
const light = readFileSync(resolve(here, '../theme/graphite-light.css'), 'utf8')
const accents = readFileSync(resolve(here, '../theme/accents.css'), 'utf8')
const hex = (css: string, name: string) => {
  const m = new RegExp(`\\s${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(css)
  expect(m, name).not.toBeNull()
  return m![1]
}
const ch = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const lum = (h: string) => { const [r, g, b] = ch(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
function oklab(h: string): [number, number, number] {
  const [r, g, b] = ch(h).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
const distance = (a: string, b: string) => { const p = oklab(a), q = oklab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) }
/** accents.css: --amt-account is the orange-700 step, an oklch() value. */
function accountInk(): [number, number, number] {
  const m = /--color-orange-700:\s*oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)/.exec(accents)!
  const [L, C, H] = [parseFloat(m[1]) / 100, parseFloat(m[2]), (parseFloat(m[3]) * Math.PI) / 180]
  return [L, C * Math.cos(H), C * Math.sin(H)]
}

describe('light theme: the cost coral is not the error red (round 10)', () => {
  const cost = hex(light, '--m-cost-ink')

  it('stands apart from the error rose and the brand orange words', () => {
    expect(distance(cost, hex(light, '--err-ink'))).toBeGreaterThanOrEqual(0.07)
    expect(distance(cost, hex(light, '--brand-ink'))).toBeGreaterThanOrEqual(0.07)
  })

  it('stands apart from the account charge orange', () => {
    const p = oklab(cost)
    const q = accountInk()
    expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])).toBeGreaterThanOrEqual(0.07)
  })

  it('is a word colour: 4.5:1 or more on the paper and the raised paper', () => {
    for (const surface of ['--surface-base', '--surface-raised', '--surface-elevated']) {
      expect(contrast(cost, hex(light, surface)), surface).toBeGreaterThanOrEqual(4.5)
    }
  })
})
