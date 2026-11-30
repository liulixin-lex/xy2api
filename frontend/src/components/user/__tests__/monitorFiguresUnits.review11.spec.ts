import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import MonitorFigures from '../monitor/MonitorFigures.vue'

/* Review 11 (G1 #5): the status card's large figures take their band's bright display colour (large type, 3:1 is
   enough), and the 13px unit after them took it too: "%" at 3.04:1 and "ms" at 3.02:1 on the white card. The figure
   keeps its display colour; the unit is small text and takes its band's small ink (≥ 4.5:1). Each unit's size and its
   contrast are judged together, on the card's paper and the admin drawer's raised paper, in both themes. */

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key }),
}))

const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '../../..', p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
const block = (css: string, head: string) => css.slice(css.indexOf(head), css.indexOf('\n}', css.indexOf(head)))
const THEMES = {
  light: tokens(block(strip(read('styles/theme/graphite-light.css')), ':root[data-palette="graphite"]:not([data-theme="dark"]) {')),
  dark: tokens(block(strip(read('styles/theme/graphite-dark.css')), ':root[data-palette="graphite"][data-theme="dark"] {')),
}
const core = tokens(strip(read('styles/theme/core.css')))
const desk = strip(read('components/user/monitor/monitorDesk.css'))

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const hex = (t: Record<string, string>, name: string): string => {
  const v = t[name]
  expect(v, name).toBeDefined()
  return v.startsWith('var(') ? hex(t, /var\((--[a-z0-9-]+)/.exec(v)![1]) : v
}
/** A literal for a RegExp source: every metacharacter, the backslash among them, escaped. */
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A rule's declaration in monitorDesk.css, resolved through the core tokens (font-size: var(--fs-small) → 13px). */
const decl = (selector: string, prop: string) => {
  const body = new RegExp(`(?:^|\\n)${escapeRe(selector)} \\{([^}]*)\\}`).exec(desk)![1]
  const value = new RegExp(`${prop}:\\s*([^;]+);`).exec(body)![1].trim()
  const m = /^var\((--[a-z0-9-]+)/.exec(value)
  return m ? core[m[1]] : value
}
/** The colour token a figure's class names (text-(--err-display) → --err-display); none: the plain ink. */
const inkOf = (classes: string[]) => classes.map((c) => /^text-\((--[a-z0-9-]+)\)$/.exec(c)?.[1]).find(Boolean) ?? '--ink-1'

// Healthy availability (painted), a failing response time and ping (painted), and a slow pair.
const CASES = [
  { availabilityValue: 99.9, latencyMs: 12000, pingMs: 1200 },
  { availabilityValue: 97.5, latencyMs: 4000, pingMs: 500 },
  { availabilityValue: 80, latencyMs: 900, pingMs: 40 },
]

describe('status card units: small text in their band’s small ink (review 11, G1 #5)', () => {
  it.each(CASES)('each unit is ≥ 4.5:1 at its 13px on the card and the drawer, in both themes (%o)', (props) => {
    const wrapper = mount(MonitorFigures, { props: { availabilityLabel: 'availability', ...props } })
    const unitPx = parseFloat(decl('.mf-u', 'font-size'))
    const unitWeight = Number(decl('.mf-u', 'font-weight'))
    // small text: under 18.66px bold or 24px regular, so 4.5:1 applies
    expect(unitPx < 18.66 || (unitPx < 24 && unitWeight < 700)).toBe(true)
    for (const cell of wrapper.findAll('.mf-v')) {
      const unit = cell.find('.mf-u')
      if (!unit.exists()) continue
      // the unit's own ink when it names one, else the figure's colour it inherits
      const unitInk = unit.classes().some((c) => c.startsWith('text-(')) ? inkOf(unit.classes()) : inkOf(cell.classes())
      for (const [theme, t] of Object.entries(THEMES)) {
        for (const ground of ['--surface-base', '--surface-elevated']) {
          const ratio = contrast(hex(t, unitInk), hex(t, ground))
          expect(ratio, `${theme} ${cell.attributes('data-testid')} unit ${unitInk} on ${ground} at ${unitPx}px`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
    wrapper.unmount()
  })

  it('keeps the large figure in its band’s bright display colour', () => {
    const wrapper = mount(MonitorFigures, { props: { availabilityLabel: 'availability', availabilityValue: 99.9, latencyMs: 12000, pingMs: 1200 } })
    expect(wrapper.get('[data-testid="monitor-availability"]').classes()).toContain('text-(--ok-display)')
    expect(wrapper.get('[data-testid="monitor-latency"]').classes()).toContain('text-(--err-display)')
    expect(wrapper.get('[data-testid="monitor-ping"]').classes()).toContain('text-(--err-display)')
    expect(wrapper.get('[data-testid="monitor-availability"] .mf-u').classes()).toContain('text-(--ok-ink)')
    expect(wrapper.get('[data-testid="monitor-latency"] .mf-u').classes()).toContain('text-(--err-ink)')
    wrapper.unmount()
  })
})
