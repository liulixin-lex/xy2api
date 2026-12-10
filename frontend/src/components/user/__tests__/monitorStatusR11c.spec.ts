import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { MonitorTimelinePoint, UserMonitorView } from '@/api/channelMonitor'
import MonitorDetailDialog from '../MonitorDetailDialog.vue'
import MonitorRow from '../monitor/MonitorRow.vue'
import MonitorRows from '../monitor/MonitorRows.vue'
import MonitorFigures from '../monitor/MonitorFigures.vue'
import MonitorTimeline from '../monitor/MonitorTimeline.vue'

/*
 * Round 11, third wave (P4): the channel status after the owner's third reference. Provider headings in capitals with
 * a count block; cards in three bands (head, three readings, last checks) under fine rules; the readings as small
 * capital words over large code-face figures, the health figure bright; the last checks as blocks, PAST and NOW under
 * the ends. The owner then asked for the record to keep counting sixty checks, the blocks thinner: every strip (card,
 * detail, admin drawer) shows all sixty, narrowing to fit.
 *
 * Round 17 (the owner's layout 「A」 and colour decision 「丙」): the cards became status rows in a panel per provider; the
 * readings lost the display colours: the availability plain, the response time always in its band's ink, the ping
 * only when slow. Round 18 (the owner's layout 「B」): each panel is a table — a header row, then a row per channel with
 * one cell per column (the strip bare), 3px apart at most. Round 22: every block one height; the provider's name heads
 * the header row; 分组 and 倍率 only when some row fills them; the record at its own width, a gutter before it.
 */

const mocks = vi.hoisted(() => ({ status: vi.fn(async () => ({ id: 1, name: 'x', provider: 'openai', group_name: '', models: [] })), showError: vi.fn() }))
vi.mock('@/api/channelMonitor', () => ({ status: mocks.status }))
vi.mock('@/stores/app', () => ({ useAppStore: () => mocks }))
vi.mock('@/utils/featureFlags', () => ({ isChannelMonitorQuotaVisible: () => false }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string, named?: Record<string, unknown>) => (named && 'n' in named ? `${key}:${named.n}` : key), te: () => true, locale: { value: 'en' } }),
  }
})
enableAutoUnmount(afterEach)

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../monitor/monitorDesk.css'), 'utf8')
/** A top-level rule's body (from the selector at a line's start to its closing brace). */
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}

const point = (status: MonitorTimelinePoint['status'], minutesAgo: number): MonitorTimelinePoint => ({
  status,
  latency_ms: 420,
  ping_latency_ms: 18,
  checked_at: new Date(Date.UTC(2026, 10, 30, 4, 0) - minutesAgo * 60000).toISOString(),
})
/** n checks, the newest first (as the API sends them), the i-th one minutes ago. */
const checks = (n: number, status: (i: number) => MonitorTimelinePoint['status'] = () => 'operational') =>
  Array.from({ length: n }, (_, i) => point(status(i), i))

function item(overrides: Partial<UserMonitorView> = {}): UserMonitorView {
  return {
    id: 1,
    name: 'Synthetic fast',
    provider: 'anthropic',
    group_name: 'Synthetic group',
    primary_model: 'synthetic-model-1',
    primary_status: 'operational',
    primary_latency_ms: 480,
    primary_ping_latency_ms: 20,
    availability_7d: 99.2,
    extra_models: [{ model: 'synthetic-model-2', status: 'operational', latency_ms: 500 }],
    timeline: [],
    ...overrides,
  }
}

/** Lay the strip out at a width (jsdom lays nothing out). */
function withWidth<T>(width: number, run: () => T): T {
  const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width)
  try {
    return run()
  } finally {
    spy.mockRestore()
  }
}

describe('probe record blocks: all sixty checks on every strip', () => {
  it('shows a narrow card all sixty checks, the newest on the right, the title counting them', async () => {
    const wrapper = withWidth(300, () =>
      mount(MonitorTimeline, { props: { countdownSeconds: 9, buckets: checks(60, (i) => (i === 0 ? 'failed' : 'operational')) } })
    )
    await nextTick()
    const bars = wrapper.findAll('.mc-tl__bar')
    expect(bars).toHaveLength(60)
    expect(wrapper.get('.mc-tl__bars').attributes('style')).toContain('--n: 60')
    expect(bars[59].attributes('data-state')).toBe('err') // the newest, on the right
    expect(wrapper.get('.mc-tl__head').text()).toContain('monitorCommon.history60pts:60')
    expect(wrapper.get('[data-testid="monitor-strip"]').attributes('aria-valuemax')).toBe('60')
  })

  it('counts in the title the real checks, not the slots not yet checked', async () => {
    const wrapper = withWidth(300, () => mount(MonitorTimeline, { props: { countdownSeconds: 9, buckets: checks(7) } }))
    await nextTick()
    expect(wrapper.findAll('.mc-tl__bar')).toHaveLength(60)
    expect(wrapper.findAll('.mc-tl__bar[data-state="none"]')).toHaveLength(53)
    expect(wrapper.get('.mc-tl__head').text()).toContain('monitorCommon.history60pts:7')
  })

  it('draws a bare strip (a status row’s) without the count, the countdown or the ends', () => {
    const wrapper = mount(MonitorTimeline, { props: { countdownSeconds: 9, buckets: checks(3), bare: true } })
    expect(wrapper.classes()).toContain('mc-tl--bare')
    expect(wrapper.find('.mc-tl__head').exists()).toBe(false)
    expect(wrapper.find('.mc-tl__ends').exists()).toBe(false)
    expect(wrapper.findAll('.mc-tl__bar')).toHaveLength(60)
  })

  it('writes PAST and NOW under the two ends, and not over a paused strip', () => {
    const wrapper = mount(MonitorTimeline, { props: { countdownSeconds: 9, buckets: checks(3) } })
    expect(wrapper.findAll('.mc-tl__ends > span').map((s) => s.text())).toEqual(['monitorCommon.past', 'monitorCommon.now'])
    expect(wrapper.get('.mc-tl__ends').attributes('aria-hidden')).toBe('true')
    expect(mount(MonitorTimeline, { props: { countdownSeconds: 9, maintenance: true } }).find('.mc-tl__ends').exists()).toBe(false)
  })

  it('draws blocks 3px apart at most with the probe radius, the head and the ends in small capitals', () => {
    expect(rule('.mc-tl__bar')).toMatch(/border-radius: min\(var\(--r-probe\), 0\.25cqi\)/)
    expect(rule('.mc-tl__bars')).toMatch(/gap: min\(3px, 0\.5cqi\)/)
    expect(rule('.mc-tl__head')).toMatch(/text-transform: uppercase/)
    // the count and the countdown in one face (a second face put their text bottoms 1px apart, detect-align)
    const wrapper = mount(MonitorTimeline, { props: { countdownSeconds: 9, buckets: checks(3) } })
    expect(wrapper.find('.mc-tl__head .num').exists()).toBe(false)
    expect(rule('.mc-tl__next')).toMatch(/font-variant-numeric: tabular-nums/)
    expect(rule('.mc-tl__ends')).toMatch(/justify-content: space-between/)
    expect(rule('.mc-tl__ends')).toMatch(/text-transform: uppercase/)
  })
})

describe('three readings (the admin drawer’s stack): a small capital word over a large figure in the code face', () => {
  const figures = (props: Record<string, unknown>) =>
    mount(MonitorFigures, { props: { availabilityValue: 99.95, availabilityLabel: 'Availability', latencyMs: 480, pingMs: 20, ...props } })

  it('keeps the availability plain, a fast response in the ok ink and a fast ping plain (round 17, 「丙」)', () => {
    const wrapper = figures({})
    expect(wrapper.findAll('.mf-k').map((k) => k.text())).toEqual(['Availability', 'monitorCommon.dialogLatency', 'monitorCommon.endpointPing'])
    expect(wrapper.get('[data-testid="monitor-availability"]').classes()).toEqual(['mf-v'])
    expect(wrapper.get('[data-testid="monitor-availability"]').text()).toBe('99.95%')
    expect(wrapper.get('[data-testid="monitor-latency"]').classes()).toEqual(['mf-v', 'text-(--ok-ink)'])
    expect(wrapper.get('[data-testid="monitor-latency"]').text()).toBe('480ms')
    expect(wrapper.get('[data-testid="monitor-ping"]').classes()).toEqual(['mf-v'])
  })

  it('colours a slow or failing latency in its band, never the availability, and an empty reading quiet', () => {
    const wrapper = figures({ availabilityValue: 90, latencyMs: 12000, pingMs: 400 })
    expect(wrapper.get('[data-testid="monitor-availability"]').classes()).toEqual(['mf-v'])
    expect(wrapper.get('[data-testid="monitor-latency"]').classes()).toContain('text-(--warn-ink)')
    expect(wrapper.get('[data-testid="monitor-ping"]').classes()).toContain('text-(--warn-ink)')
    const failing = figures({ latencyMs: 30000, pingMs: 1000 })
    expect(failing.get('[data-testid="monitor-latency"]').classes()).toContain('text-(--err-ink)')
    expect(failing.get('[data-testid="monitor-ping"]').classes()).toContain('text-(--err-ink)')
    const none = figures({ availabilityValue: null, latencyMs: null, pingMs: undefined })
    for (const v of none.findAll('.mf-v')) {
      expect(v.text()).toBe('monitorCommon.latencyEmpty')
      expect(v.classes()).toContain('is-none')
    }
  })

  it('keeps the three figures on one line when a word wraps (shared rows), large and unbroken', () => {
    expect(rule('.mf')).toMatch(/grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/)
    expect(rule('.mf-cell')).toMatch(/grid-template-rows: subgrid/)
    expect(rule('.mf-k')).toMatch(/text-transform: uppercase/)
    expect(rule('.mf-v')).toMatch(/font-family: var\(--tp-code, var\(--font-mono\)\)/)
    expect(rule('.mf-v')).toMatch(/white-space: nowrap/)
  })
})

describe('status row: one cell per column, the strip bare', () => {
  const mountRow = (props: Record<string, unknown> = {}) =>
    mount(MonitorRow, { props: { item: item(), availabilityValue: 99.2, ...props } })

  it('gives each field its own cell in the panel’s columns, the strip alone in its own', () => {
    const wrapper = mountRow()
    expect(wrapper.findAll(':scope > .mr-c').map((c) => c.classes().find((k) => k.startsWith('mr-c--')))).toEqual([
      'mr-c--name', 'mr-c--model', 'mr-c--group', 'mr-c--strip', 'mr-c--availability', 'mr-c--response', 'mr-c--ping',
    ])
    // the extra model is the detail's: no "+1" beside the model
    expect(wrapper.find('[data-testid="monitor-more-models"]').exists()).toBe(false)
    const strip = wrapper.get('.mr-strip')
    expect(strip.classes()).toContain('mc-tl--bare')
    expect(strip.find('.mc-tl__head').exists()).toBe(false)
    expect(strip.findAll('.mc-tl__bar')).toHaveLength(60)
    // each cell in its named column of the page's grid
    for (const col of ['name', 'model', 'group', 'rate', 'strip', 'availability', 'response', 'ping']) {
      const expected = col === 'strip' ? 'gutter / strip' : col
      expect(rule(`.mr-c--${col}`), col).toMatch(new RegExp(`grid-column: ${expected.replace('/', '\\/')}(?:;|\\s)`))
      expect(rule(`.mp-h--${col}`), col).toMatch(new RegExp(`grid-column: ${expected.replace('/', '\\/')}(?:;|\\s)`))
    }
  })

  it('shares the page’s columns down to every row (subgrid): identity left, the record at its own width right, a gutter between', () => {
    const grid = rule('.mg')
    const names = [...grid.matchAll(/\[([a-z]+)\]/g)].map((m) => m[1])
    expect(names).toEqual(['name', 'model', 'gutter', 'strip', 'availability', 'response', 'ping'])
    // 分组 and 倍率 are tracks only when some row on the page fills them (round 22)
    expect(grid).toMatch(/\[model\] fit-content\(220px\)\s+var\(--mg-group,\)\s+var\(--mg-rate,\)\s+\[gutter\] minmax\(0, 1fr\)\s+\[strip\] auto/)
    expect(rule('.mg--group')).toMatch(/--mg-group: \[group\] fit-content\(176px\);/)
    expect(rule('.mg--rate')).toMatch(/--mg-rate: \[rate\] auto;/)
    const shared = css.slice(css.indexOf('.mg-sec,\n.mp,\n.mp-head,\n.mp-rows,\n.mr {'))
    expect(shared.slice(0, shared.indexOf('}'))).toMatch(/grid-template-columns: subgrid/)
    // the figures right-aligned under right-aligned words
    expect(rule('.mr-num')).toMatch(/justify-self: end/)
    expect(rule('.mr-num')).toMatch(/text-align: right/)
    expect(css).toMatch(/\.mp-h--rate,\n\.mp-h--availability,\n\.mp-h--response,\n\.mp-h--ping \{\n {2}text-align: right;/)
  })

  it('puts the model under the name where 分组 or 倍率 leave no room for it (main column 940–1099px)', () => {
    const narrow = css.slice(css.indexOf('@container maincol (min-width: 940px) and (max-width: 1099px)'), css.indexOf('@container maincol (max-width: 939px)'))
    expect(narrow.length).toBeGreaterThan(100)
    expect(narrow).toMatch(/\.mg:is\(\.mg--group, \.mg--rate\) \{\s*grid-template-columns:\s*\[name\] fit-content\(248px\)\s+var\(--mg-group,\)/) // no model column
    expect(narrow).toMatch(/\.mg:is\(\.mg--group, \.mg--rate\) \.mp-h--model \{\s*display: none;/)
    expect(narrow).toMatch(/\.mg:is\(\.mg--group, \.mg--rate\) \.mr > \.mr-c--model \{\s*grid-column: name;\s*grid-row: 2;/)
    // the alsoModel word is gone with the channel's word: the header's first cell is the provider's name
    expect(css).not.toMatch(/mp-h__also/)
  })

  it('stacks a row under 940px in lines: name and availability; model with response and ping; group and rate; the record', () => {
    const phone = css.slice(css.indexOf('@container maincol (max-width: 939px)'))
    expect(phone).toMatch(/\.mp-head \{\s*display: flex;/)
    expect(phone).toMatch(/\.mp-head > \.mp-h:not\(\.mg-head\) \{\s*display: none;/) // the provider's name stays
    expect(phone).toMatch(/\.mr \{\s*grid-template-columns: minmax\(0, 1fr\) auto auto;/)
    expect(phone).toMatch(/\.mr > \.mr-c--name \{ grid-column: 1 \/ 3; grid-row: 1; \}/)
    expect(phone).toMatch(/\.mr > \.mr-c--availability \{ grid-column: 3; grid-row: 1; \}/)
    expect(phone).toMatch(/\.mr > \.mr-c--model \{ grid-column: 1; grid-row: 2; \}/)
    expect(phone).toMatch(/\.mr > \.mr-c--strip \{ grid-column: 1 \/ -1; grid-row: 3;/)
    expect(phone).toMatch(/\.mr--more > \.mr-c--strip \{ grid-row: 4; \}/)
    expect(phone).toMatch(/\.mr-k \{\s*position: static;/)
    // the record across the row, its blocks narrowing to fit
    expect(phone).toMatch(/grid-template-columns: repeat\(var\(--n, 60\), minmax\(0, 1fr\)\);/)
    // a row with a group or a rate takes the extra line
    const plain = mount(MonitorRow, { props: { item: item({ group_name: 'Synthetic fast' }), availabilityValue: 99.2 } })
    expect(plain.classes()).not.toContain('mr--more')
    expect(mount(MonitorRow, { props: { item: item(), availabilityValue: 99.2 } }).classes()).toContain('mr--more')
    expect(mount(MonitorRow, { props: { item: item({ group_name: 'Synthetic fast' }), availabilityValue: 99.2, rate: 1.5 } }).classes()).toContain('mr--more')
  })

  it('writes the state and the provider count as small rounded rectangles, not round capsules', () => {
    for (const sel of ['.mstate', '.mprov', '.mg-head__n']) expect(rule(sel)).toMatch(/border-radius: var\(--r-tag\)/)
  })
})

describe('provider heading: the name in capitals and how many in a small block', () => {
  it('heads each provider’s panel with its name and a count block (the count spelt out for assistive tech)', () => {
    const wrapper = mount(MonitorRows, {
      props: { items: [item({ id: 1 }), item({ id: 2 }), item({ id: 3, provider: 'openai' })], window: '7d', loading: false, detailCache: {} },
    })
    const heads = wrapper.findAll('.mg-head')
    expect(heads.map((h) => h.get('.mg-head__name').text())).toEqual(['monitorCommon.providers.anthropic', 'monitorCommon.providers.openai'])
    expect(heads[0].find('[data-pf]').exists()).toBe(false)
    expect(heads[0].get('.mg-head__n [aria-hidden="true"]').text()).toBe('2')
    expect(rule('.mg-head')).toMatch(/text-transform: uppercase/)
  })
})

describe('the detail: every check, as on the row', () => {
  it('shows the row’s full sixty checks (with its count and ends) over the models when it has them, none without', () => {
    const open = (timeline: MonitorTimelinePoint[] | null) =>
      withWidth(300, () =>
        mount(MonitorDetailDialog, {
          props: { show: true, monitorId: 1, title: 'Synthetic', timeline, countdownSeconds: 12 },
          global: { stubs: { BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /></div>' } } },
        })
      )
    const strip = open(checks(60)).get('.md-hist')
    expect(strip.findAll('.mc-tl__bar')).toHaveLength(60)
    expect(open(null).find('.md-hist').exists()).toBe(false)
  })
})

describe('the detail table on a phone', () => {
  it('keeps the model column wide enough to read, the table scrolling sideways instead (detect-r10 collapsed at 412)', () => {
    expect(rule('.md-model')).toMatch(/min-width: 17ch/)
  })
})
