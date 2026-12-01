import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 10 (T8): in the light theme the cost words (--m-cost-ink, #bf391f) read as an error: the same lightness as the
   error rose (--err-ink) and only 16° of hue from it. The coral is now more saturated and stands apart from the error
   rose, the brand orange's words and the account charge's orange (OKLab distance ≥ .07 from each, was .055–.059),
   still 4.5:1 or more on the paper. Reads the theme file itself.

   Round 14 (the owner, 12-01: 「原版的字体颜色比较淡，你的版本过深，对比度和饱和度过高」; 「黄色就黄色、红色就红色，不要土黄色、土红色」):
   the cost is a pure orange (H ≈ 47) at upstream's -600 step, between the error red (H ≈ 25) and the warning gold
   (H ≈ 80), apart from both; the account's own charge (A $…) is that same orange (--amt-account: var(--m-cost-ink)),
   no longer a deeper orange-700. Words at the -600 step read ≈ 4:1 on the paper (3.3:1 or more, at most ≈ 5:1). */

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
const hue = (h: string) => { const [, a, b] = oklab(h); return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 }
const chroma = (h: string) => { const [, a, b] = oklab(h); return Math.hypot(a, b) }

describe('light theme: the cost orange is not the error red (round 10, round 14)', () => {
  const cost = hex(light, '--m-cost-ink')

  it('stands apart from the error red, the warning gold and the brand blue words', () => {
    expect(distance(cost, hex(light, '--err-ink'))).toBeGreaterThanOrEqual(0.07)
    expect(distance(cost, hex(light, '--warn-ink'))).toBeGreaterThanOrEqual(0.07)
    expect(distance(cost, hex(light, '--brand-ink'))).toBeGreaterThanOrEqual(0.07)
  })

  it('is a pure orange, between the red and the gold by 15° or more each way, not an earthy one', () => {
    const h = hue(cost)
    expect(h).toBeGreaterThanOrEqual(38)
    expect(h).toBeLessThanOrEqual(58)
    expect(h - hue(hex(light, '--err-ink'))).toBeGreaterThanOrEqual(15)
    expect(hue(hex(light, '--warn-ink')) - h).toBeGreaterThanOrEqual(15)
    expect(chroma(cost)).toBeGreaterThanOrEqual(0.13)
  })

  it('writes the account\'s own charge in the same orange (round 14: one orange for money spent)', () => {
    expect(accents).toMatch(/--amt-account:\s*var\(--m-cost-ink\);/)
  })

  it('is a word colour at upstream\'s -600 step: 3.3:1 or more (at most ≈ 5:1) on the paper and the raised paper', () => {
    for (const surface of ['--surface-base', '--surface-raised', '--surface-elevated']) {
      expect(contrast(cost, hex(light, surface)), surface).toBeGreaterThanOrEqual(3.3)
      expect(contrast(cost, hex(light, surface)), surface).toBeLessThanOrEqual(5.2)
    }
  })
})
