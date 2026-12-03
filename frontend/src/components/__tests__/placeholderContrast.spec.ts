import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { hexOf } from '@/styles/__tests__/colourValue'

const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', '..', p), 'utf8')
const light = read('styles/theme/graphite-light.css')
const dark = read('styles/theme/graphite-dark.css')
const palette = read('components/layout/CommandPalette.vue')
const select = read('components/common/Select.vue')

/** A token's own value in a theme file (the first declaration). */
function token(css: string, name: string): string {
  const m = new RegExp(`${name}:\\s*([^;]+);`).exec(css)
  expect(m, name).not.toBeNull()
  return m![1].trim()
}
/** Follow var() references inside the same file down to a hex colour. */
function hex(css: string, name: string): string {
  let v = token(css, name)
  for (let k = 0; k < 4 && v.startsWith('var('); k++) v = token(css, v.slice(4, -1).trim())
  v = hexOf(v) // round 17: the dark theme's oklch() values as painted (styles/__tests__/colourValue.ts)
  expect(v).toMatch(/^#[0-9a-f]{6}$/i)
  return v
}
function luminance(h: string): number {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

/* Review #12: the light palette's 15px placeholder was ink-4, 3.05:1 even on pure white.
   Round 14 (the owner: 「原版的字体颜色比较淡，你的版本过深」): the light inks step out a little and the placeholder is the fourth
   ink again — now #7b82… at ≈ 3.9:1 on white, far above round 10's 3.05 and upstream's gray-400 (2.5:1). Light holds 3.5:1
   or more on the palette's grounds; dark keeps 4.5:1. */
describe('input placeholders', () => {
  it('the command palette and the select search use the placeholder token', () => {
    expect(palette).toMatch(/\.cp-input__in::placeholder \{\s*color: var\(--ink-placeholder\);/)
    expect(select).toMatch(/\.select-search-input::placeholder \{\s*color: var\(--ink-placeholder\);/)
  })

  it.each([
    ['light', light, 3.5],
    ['dark', dark, 4.5]
  ] as const)('%s: the placeholder reads at %s:1 or more on the palette’s solid and page-coloured backgrounds', (_n, css, floor) => {
    const ph = hex(css, '--ink-placeholder')
    for (const bg of ['--surface-elevated', '--surface-base', '--surface-recessed']) {
      expect(contrast(ph, hex(css, bg)), `${ph} on ${bg}`).toBeGreaterThanOrEqual(floor)
    }
    // Still quieter than typed text.
    expect(contrast(ph, hex(css, '--surface-elevated'))).toBeLessThan(contrast(hex(css, '--ink-1'), hex(css, '--surface-elevated')))
  })
})
