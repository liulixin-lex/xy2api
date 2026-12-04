import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { UserMonitorView } from '@/api/channelMonitor'
import MonitorFigures from '../monitor/MonitorFigures.vue'
import MonitorRow from '../monitor/MonitorRow.vue'

/* Review 11 (G1 #5): the status card's large figures took their band's bright display colour, and the 13px unit after
   them took it too: "%" at 3.04:1 and "ms" at 3.02:1 on the white card. The unit is small text and must read at its
   size.

   Round 14 (the owner: "the original sub2api's words are light; ours are too deep"): the small inks moved up to
   Tailwind's -600 step, about 3.5–5:1 on white; a coloured small word reads at 3.3:1 or more in light, 4.5:1 in dark.

   Round 17 (the owner's layout 「A」 and colour decision 「丙」): the readings no longer use the display colours. The
   availability is a plain figure; a response time is always in its band's small ink (green under 10 s, amber to 30 s,
   red from 30 s); a ping only when slow or failing. The unit (% or ms) belongs to the figure and inherits its ink (no
   colour of its own), so it can never be fainter than the figure. Round 18 (the owner's layout 「B」): a status row lays
   the three figures in columns of their own under the panel's header (their words for assistive tech, shown small and
   muted before the figure when the row stacks on a phone); the admin drawer keeps the stack. Both (the row's cells, the
   drawer's stack) are judged on the row's paper and the drawer's raised paper, in both themes. */

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'en' } }),
}))
vi.mock('@/utils/featureFlags', () => ({ isChannelMonitorQuotaVisible: () => false }))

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

/** A colour's linear sRGB (#rrggbb or oklch(L% C H): the palette writes both). */
function linear(value: string): [number, number, number] {
  const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  if (value.startsWith('#')) return [1, 3, 5].map((i) => lin(parseInt(value.slice(i, i + 2), 16) / 255)) as [number, number, number]
  const m = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)/.exec(value)
  expect(m, `a colour the test reads: ${value}`).not.toBeNull()
  const L = Number(m![1]) / (m![2] ? 100 : 1)
  const C = Number(m![3])
  const h = (Number(m![4]) * Math.PI) / 180
  const [a, b] = [C * Math.cos(h), C * Math.sin(h)]
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const clamp = (x: number) => Math.min(1, Math.max(0, x))
  return [
    clamp(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s),
  ]
}
const lum = (v: string) => { const [r, g, b] = linear(v); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const colour = (t: Record<string, string>, name: string): string => {
  const v = t[name]
  expect(v, name).toBeDefined()
  return v.startsWith('var(') ? colour(t, /var\((--[a-z0-9-]+)/.exec(v)![1]) : v
}
/** A literal for a RegExp source: every metacharacter, the backslash among them, escaped. */
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A rule's declaration in monitorDesk.css, resolved through the core tokens (font-size: var(--fs-micro) → 12px). */
const decl = (selector: string, prop: string, resolveCore = true) => {
  const body = new RegExp(`(?:^|\\n)${escapeRe(selector)} \\{([^}]*)\\}`).exec(desk)![1]
  const value = new RegExp(`(?:^|[\\s;])${prop}:\\s*([^;]+);`).exec(body)![1].trim()
  const m = /^var\((--[a-z0-9-]+)/.exec(value)
  return m && resolveCore ? core[m[1]] : value
}
/** The colour token a figure's class names (text-(--err-ink) → --err-ink); none: the plain ink. */
const inkOf = (classes: string[]) => classes.map((c) => /^text-\((--[a-z0-9-]+)\)$/.exec(c)?.[1]).find(Boolean) ?? '--ink-1'

// A failing response and ping, a slow pair, a healthy fast reading.
const CASES = [
  { availabilityValue: 99.9, latencyMs: 31000, pingMs: 1200 },
  { availabilityValue: 97.5, latencyMs: 12000, pingMs: 500 },
  { availabilityValue: 80, latencyMs: 900, pingMs: 40 },
]
/** Round 14's floor for a coloured small word in light (Tailwind -600, gold included); dark keeps 4.5:1. */
const FLOOR = { light: 3.3, dark: 4.5 }
const GROUNDS = ['--surface-base', '--surface-elevated']

/** The row's cells for a reading (MonitorRow) and the drawer's stack (MonitorFigures), each figure with its unit class. */
function mountBoth(props: { availabilityValue: number; latencyMs: number; pingMs: number }) {
  const item: UserMonitorView = {
    id: 1, name: 'Synthetic', provider: 'anthropic', group_name: '', primary_model: 'm', primary_status: 'operational',
    primary_latency_ms: props.latencyMs, primary_ping_latency_ms: props.pingMs, availability_7d: props.availabilityValue,
    extra_models: [], timeline: [],
  }
  return [
    { layout: 'row', wrapper: mount(MonitorRow, { props: { item, availabilityValue: props.availabilityValue } }), value: '.mr-v', unit: 'mr-u' },
    { layout: 'stack', wrapper: mount(MonitorFigures, { props: { availabilityLabel: 'availability', ...props } }), value: '.mf-v', unit: 'mf-u' },
  ] as const
}

describe('status readings: the unit is the figure’s, in its ink (review 11, G1 #5; round 14; round 17; round 18)', () => {
  it.each(CASES)('each figure and its unit read at the floor on the row’s and the drawer’s paper, in both layouts (%o)', (props) => {
    for (const { layout, wrapper, value, unit: unitClass } of mountBoth(props)) {
      const cells = wrapper.findAll(`${value}[data-testid]`)
      expect(cells, layout).toHaveLength(3)
      for (const cell of cells) {
        const unit = cell.find(`.${unitClass}`)
        // the unit names no colour of its own: it inherits the figure's
        if (unit.exists()) expect(unit.classes(), `${layout} ${cell.attributes('data-testid')} unit`).toEqual([unitClass])
        const ink = inkOf(cell.classes())
        for (const [theme, t] of Object.entries(THEMES)) {
          for (const ground of GROUNDS) {
            const ratio = contrast(colour(t, ink), colour(t, ground))
            expect(ratio, `${theme} ${layout} ${cell.attributes('data-testid')} ${ink} on ${ground}`).toBeGreaterThanOrEqual(FLOOR[theme as keyof typeof FLOOR])
          }
        }
      }
      wrapper.unmount()
    }
  })

  it('writes a stacked row’s word before its figure small and muted, at 4.5:1 or more in both themes', () => {
    // the words are for assistive tech while the header row names the columns; when a row stacks they are shown
    const stacked = desk.slice(desk.indexOf('@container maincol (max-width: 939px)'))
    const word = /\.mr-k \{([^}]*)\}/.exec(stacked)![1]
    expect(word).toMatch(/position: static;/)
    expect(word).toMatch(/color: var\(--ink-3\);/)
    expect(word).toMatch(/font-size: var\(--fs-micro\);/)
    expect(parseFloat(core['--fs-micro'])).toBeLessThan(parseFloat(decl('.mr-num', 'font-size')))
    for (const [theme, t] of Object.entries(THEMES)) {
      for (const ground of GROUNDS) expect(contrast(colour(t, '--ink-3'), colour(t, ground)), `${theme} --ink-3 on ${ground}`).toBeGreaterThanOrEqual(4.5)
    }
    // the unit is the figure's own size in a row ("3684ms": no rule of its own), a step smaller under the drawer's large figure
    expect(desk).not.toMatch(/\.mr-u \{/)
    expect(decl('.mf-u', 'font-size')).toBe(core['--fs-small'])
  })

  it('keeps no display colour on any reading: availability plain, the latencies in their band’s small ink', () => {
    const wrapper = mount(MonitorFigures, { props: { availabilityLabel: 'availability', availabilityValue: 99.9, latencyMs: 31000, pingMs: 1200 } })
    expect(wrapper.get('[data-testid="monitor-availability"]').classes()).toEqual(['mf-v'])
    expect(wrapper.get('[data-testid="monitor-latency"]').classes()).toContain('text-(--err-ink)')
    expect(wrapper.get('[data-testid="monitor-ping"]').classes()).toContain('text-(--err-ink)')
    expect(wrapper.html()).not.toMatch(/-display\)/)
    wrapper.unmount()
  })
})
