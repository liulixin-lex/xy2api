import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 10 (T8): placeholder text reads at 4.5:1 or more in both themes. The global rule already used
   --ink-placeholder, but local rules still drew it lighter: Tailwind's placeholder:text-gray-400 (#a49d97, about
   2.6:1 on the light paper) in five inputs, and the ops log search on --ink-4 (3.1:1). They all use the token now. */

const here = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(here, '../..')
const theme = (t: string) => readFileSync(resolve(here, `../theme/graphite-${t}.css`), 'utf8')
const token = (css: string, name: string): string => {
  let v = new RegExp(`\\s${name}:\\s*([^;]+);`).exec(css)![1].trim()
  for (let k = 0; k < 4 && v.startsWith('var('); k++) v = new RegExp(`\\s${v.slice(4, -1).trim()}:\\s*([^;]+);`).exec(css)![1].trim()
  return v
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

describe('placeholder text contrast (round 10)', () => {
  it.each(['light', 'dark'])('%s: --ink-placeholder is 4.5:1 or more on every input surface', (t) => {
    const css = theme(t)
    const ph = token(css, '--ink-placeholder')
    for (const s of ['--surface-base', '--surface-raised', '--surface-elevated', '--surface-recessed']) {
      expect(contrast(ph, token(css, s)), `${t} ${s}`).toBeGreaterThanOrEqual(4.5)
    }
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
