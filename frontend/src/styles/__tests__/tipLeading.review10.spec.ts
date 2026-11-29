import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 10 (T8): the shared tip (utils/tip.ts, styles/schedQuality.css) set 13px text on a 16px line; a tip of several
   lines (an ⓘ's paragraphs in the account dialog) read cramped. A paragraph tip is now on a 20px line (about 1.5), a
   card's data lines on 18px. */
const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(here, '../schedQuality.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (sel: string) => {
  const m = new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)
  expect(m, sel).not.toBeNull()
  return m![2]
}
const px = (body: string, prop: string) => {
  const m = new RegExp(`${prop}:\\s*([^;]+);`).exec(body)
  expect(m, prop).not.toBeNull()
  const v = m![1].trim()
  return v === 'var(--fs-small)' ? 13 : parseFloat(v)
}

describe('tip leading (round 10)', () => {
  it('a paragraph tip: 13px text on a line of 1.45 or more', () => {
    const tip = rule('.sq-tip')
    expect(px(tip, 'font-size')).toBe(13)
    expect(px(tip, 'line-height') / px(tip, 'font-size')).toBeGreaterThanOrEqual(1.45)
  })

  it('a tip card: data lines of 1.35 or more', () => {
    expect(px(rule('.sq-tip--card'), 'line-height') / 13).toBeGreaterThanOrEqual(1.35)
  })
})
