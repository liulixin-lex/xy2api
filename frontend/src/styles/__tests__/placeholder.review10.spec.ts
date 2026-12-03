import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { hexOf } from './colourValue'

/* Round 10 (T8): placeholder text reads at 4.5:1 or more in both themes. The global rule already used
   --ink-placeholder, but local rules still drew it lighter: Tailwind's placeholder:text-gray-400 (#a49d97, about
   2.6:1 on the light paper) in five inputs, and the ops log search on --ink-4 (3.1:1). They all use the token now.
   Round 14 (the owner, 12-01: 「原版的字体颜色比较淡，你的版本过深，对比度过高」): in light the placeholder is the fourth ink
   again (graphite-light.css: 「输入提示：同四级」), ≈ 3.9:1 on the card — lighter than typed text and the third ink, still well
   above upstream's placeholder (gray-400, 2.5:1), so 3.5:1 or more on every input surface. Dark keeps 4.5:1. */

const here = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(here, '../..')
const theme = (t: string) => readFileSync(resolve(here, `../theme/graphite-${t}.css`), 'utf8')
const token = (css: string, name: string): string => {
  let v = new RegExp(`\\s${name}:\\s*([^;]+);`).exec(css)![1].trim()
  for (let k = 0; k < 4 && v.startsWith('var('); k++) v = new RegExp(`\\s${v.slice(4, -1).trim()}:\\s*([^;]+);`).exec(css)![1].trim()
  return hexOf(v) // round 17: the dark theme's oklch() values as painted (colourValue.ts)
}
const ch = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const lum = (h: string) => { const [r, g, b] = ch(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (n === '__tests__') return []
    return statSync(p).isDirectory() ? files(p) : /\.(vue|css)$/.test(n) ? [p] : []
  })
}

describe('placeholder text contrast (round 10, round 14)', () => {
  it.each([['light', 3.5], ['dark', 4.5]] as const)('%s: --ink-placeholder is %s:1 or more on every input surface', (t, floor) => {
    const css = theme(t)
    const ph = token(css, '--ink-placeholder')
    for (const s of ['--surface-base', '--surface-raised', '--surface-elevated', '--surface-recessed']) {
      expect(contrast(ph, token(css, s)), `${t} ${s}`).toBeGreaterThanOrEqual(floor)
      // round 14: never as faint as upstream's light gray-400 placeholder (#9ca3af)
      if (t === 'light') expect(contrast(ph, token(css, s)), `${t} ${s}`).toBeGreaterThan(contrast('#9ca3af', token(css, s)))
    }
  })

  it('light: the placeholder is the fourth ink (round 14), quieter than the third', () => {
    const css = theme('light')
    expect(token(css, '--ink-placeholder')).toBe(token(css, '--ink-4'))
    expect(contrast(token(css, '--ink-placeholder'), '#ffffff')).toBeLessThan(contrast(token(css, '--ink-3'), '#ffffff'))
  })

  it('dark is not weakened: it stays the fourth ink', () => {
    expect(theme('dark')).toMatch(/--ink-placeholder:\s*var\(--ink-4\)/)
  })

  it('no input draws its placeholder in a lighter grey than the token', () => {
    const offenders: string[] = []
    for (const f of files(SRC)) {
      const text = readFileSync(f, 'utf8')
      if (/placeholder:text-gray-[1-4]00|placeholder:text-dark-[3-6]00/.test(text)) offenders.push(`${relative(SRC, f)}: placeholder:text-gray`)
      for (const m of text.matchAll(/::placeholder\s*\{[^}]*color:\s*var\(--ink-4\)/g)) offenders.push(`${relative(SRC, f)}: ${m[0].slice(0, 40)}`)
    }
    expect(offenders).toEqual([])
  })
})
