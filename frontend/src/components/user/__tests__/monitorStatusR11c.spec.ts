import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { MonitorTimelinePoint, UserMonitorView } from '@/api/channelMonitor'
import MonitorDetailDialog from '../MonitorDetailDialog.vue'
import MonitorCard from '../monitor/MonitorCard.vue'
import MonitorCardGrid from '../monitor/MonitorCardGrid.vue'
import MonitorFigures from '../monitor/MonitorFigures.vue'
import MonitorTimeline from '../monitor/MonitorTimeline.vue'
import { STRIP_BLOCK, stripCapacity } from '../monitor/monitorStrip'

/*
 * Round 11, third wave (P4): the channel status after the owner's third reference. Provider headings in capitals with
 * a count block; cards in three bands (head, three readings, last checks) under fine rules; the readings as small
 * capital words over large code-face figures, the health figure bright; the last checks as wide blocks, as many as fit
 * at 12px or more with a 4px gap, the title counting them, PAST and NOW under the ends; the detail shows all of them.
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
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`)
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

describe('probe record blocks: as many as fit at the least block width', () => {
  it('counts the blocks a width holds at 12px and a 4px gap, never more than the length nor fewer than one', () => {
    expect(STRIP_BLOCK).toEqual({ min: 12, gap: 4 })
    expect(stripCapacity(300, 60)).toBe(19) // 19 × 12 + 18 × 4 = 300
    expect(stripCapacity(299, 60)).toBe(18)
    expect(stripCapacity(2000, 60)).toBe(60)
    expect(stripCapacity(5, 60)).toBe(1)
    expect(stripCapacity(0, 60)).toBe(60) // not laid out yet: the whole length
  })

  it('shows on a card the newest checks that fit, the title counting the blocks shown', async () => {
    const wrapper = withWidth(300, () =>
      mount(MonitorTimeline, { props: { countdownSeconds: 9, buckets: checks(60, (i) => (i === 0 ? 'failed' : 'operational')) } })
    )
    await nextTick()
    const bars = wrapper.findAll('.mc-tl__bar')
    expect(bars).toHaveLength(19)
    expect(wrapper.get('.mc-tl__bars').attributes('style')).toContain('--n: 19')
    expect(bars[18].attributes('data-state')).toBe('err') // the newest, on the right
    expect(wrapper.get('.mc-tl__head').text()).toContain('monitorCommon.history60pts:19')
    expect(wrapper.get('[data-testid="monitor-strip"]').attributes('aria-valuemax')).toBe('19')
  })

  it('counts in the title the real checks shown, not the slots not yet checked', async () => {
    const wrapper = withWidth(300, () => mount(MonitorTimeline, { props: { countdownSeconds: 9, buckets: checks(7) } }))
    await nextTick()
    expect(wrapper.findAll('.mc-tl__bar')).toHaveLength(19)
    expect(wrapper.findAll('.mc-tl__bar[data-state="none"]')).toHaveLength(12)
    expect(wrapper.get('.mc-tl__head').text()).toContain('monitorCommon.history60pts:7')
  })

  it('shows every check in the detail whatever the width, the gap narrowing instead', () => {
    const wrapper = withWidth(300, () => mount(MonitorTimeline, { props: { countdownSeconds: 9, fit: 'all', buckets: checks(60) } }))
    expect(wrapper.findAll('.mc-tl__bar')).toHaveLength(60)
    expect(wrapper.attributes('data-fit')).toBe('all')
    expect(wrapper.get('.mc-tl__head').text()).toContain('monitorCommon.history60pts:60')
  })

  it('writes PAST and NOW under the two ends, and not over a paused strip', () => {
    const wrapper = mount(MonitorTimeline, { props: { countdownSeconds: 9, buckets: checks(3) } })
    expect(wrapper.findAll('.mc-tl__ends > span').map((s) => s.text())).toEqual(['monitorCommon.past', 'monitorCommon.now'])
    expect(wrapper.get('.mc-tl__ends').attributes('aria-hidden')).toBe('true')
    expect(mount(MonitorTimeline, { props: { countdownSeconds: 9, maintenance: true } }).find('.mc-tl__ends').exists()).toBe(false)
  })

  it('draws the blocks with the probe radius, 4px apart, the head and the ends in small capitals', () => {
    expect(rule('.mc-tl__bar')).toMatch(/border-radius: var\(--r-probe, 2px\)/)
    expect(rule('.mc-tl__bars')).toMatch(/gap: 4px/)
    expect(rule('.mc-tl__head')).toMatch(/text-transform: uppercase/)
    // the count and the countdown in one face (a second face put their text bottoms 1px apart, detect-align)
    const wrapper = mount(MonitorTimeline, { props: { countdownSeconds: 9, buckets: checks(3) } })
    expect(wrapper.find('.mc-tl__head .num').exists()).toBe(false)
    expect(rule('.mc-tl__next')).toMatch(/font-variant-numeric: tabular-nums/)
    expect(rule('.mc-tl__ends')).toMatch(/justify-content: space-between/)
    expect(rule('.mc-tl__ends')).toMatch(/text-transform: uppercase/)
  })
})

describe('three readings: a small capital word over a large figure in the code face', () => {
  const figures = (props: Record<string, unknown>) =>
    mount(MonitorFigures, { props: { availabilityValue: 99.95, availabilityLabel: 'Availability', latencyMs: 480, pingMs: 20, ...props } })

  it('paints the health figure in the bright ok colour and keeps fast latencies in the plain ink', () => {
    const wrapper = figures({})
    expect(wrapper.findAll('.mf-k').map((k) => k.text())).toEqual(['Availability', 'monitorCommon.dialogLatency', 'monitorCommon.endpointPing'])
    expect(wrapper.get('[data-testid="monitor-availability"]').classes()).toEqual(['mf-v', 'text-(--ok-display)'])
    expect(wrapper.get('[data-testid="monitor-availability"]').text()).toBe('99.95%')
    expect(wrapper.get('[data-testid="monitor-latency"]').classes()).toEqual(['mf-v'])
    expect(wrapper.get('[data-testid="monitor-latency"]').text()).toBe('480ms')
    expect(wrapper.get('[data-testid="monitor-ping"]').classes()).toEqual(['mf-v'])
  })

  it('colours a slow or failing latency and a low availability in their bands, and an empty reading quiet', () => {
    const wrapper = figures({ availabilityValue: 90, latencyMs: 12000, pingMs: 400 })
    expect(wrapper.get('[data-testid="monitor-availability"]').classes()).toContain('text-(--err-display)')
    expect(wrapper.get('[data-testid="monitor-latency"]').classes()).toContain('text-(--err-display)')
    expect(wrapper.get('[data-testid="monitor-ping"]').classes()).toContain('text-(--warn-display)')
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

describe('channel card: three bands under fine rules', () => {
  const mountCard = (props: Record<string, unknown> = {}) =>
    mount(MonitorCard, { props: { item: item(), window: '7d', availabilityValue: 99.2, countdownSeconds: 30, ...props } })

  it('heads the card with the mark, the bold name, the provider tag and the rate tag, the model quiet under them', () => {
    const wrapper = mountCard({ rate: 0.05 })
    const head = wrapper.get('.mc-head')
    expect(head.get('.mc-mark').attributes('data-pf')).toBe('anthropic')
    expect(head.get('.mc-mark').attributes('aria-hidden')).toBe('true')
    const tags = head.get('.mc-tags')
    expect(tags.get('[data-testid="monitor-provider-tag"]').attributes('data-pf')).toBe('anthropic')
    expect(tags.get('[data-testid="monitor-provider-tag"]').text()).toBe('monitorCommon.providers.anthropic')
    expect(tags.get('[data-testid="monitor-rate"]').text()).toBe('channelStatus.userRate0.05×')
    expect(head.get('.mc-sub').text()).toContain('synthetic-model-1')
    expect(head.get('.mc-sub').text()).toContain('monitorCommon.extraModelsCount:1')
    expect(head.find('.mstate').exists()).toBe(true)
  })

  it('puts the readings and the last checks each in a band under a fine rule, the middle one taking the spare height', () => {
    const wrapper = mountCard()
    const bands = wrapper.findAll('.mc-sec')
    expect(bands).toHaveLength(2)
    expect(bands[0].classes()).toContain('mc-mid')
    expect(bands[0].find('[data-testid="monitor-figures"]').exists()).toBe(true)
    expect(bands[1].classes()).toContain('mc-tl')
    expect(rule('.mc-sec')).toMatch(/border-top: 1px solid var\(--sp-div, var\(--line\)\)/)
    expect(rule('.mc-mid')).toMatch(/flex: 1 0 auto/)
    expect(rule('.mc')).toMatch(/border-radius: var\(--r-struct\)/)
  })

  it('writes tags and the state as small rounded rectangles, not round capsules', () => {
    for (const sel of ['.mstate', '.mprov', '.mc-rate', '.mg-head__n']) expect(rule(sel)).toMatch(/border-radius: var\(--r-tag\)/)
  })
})

describe('provider heading: the name in capitals and how many in a small block', () => {
  it('heads each provider’s cards with its name and a count block (the count spelt out for assistive tech)', () => {
    const wrapper = mount(MonitorCardGrid, {
      props: { items: [item({ id: 1 }), item({ id: 2 }), item({ id: 3, provider: 'openai' })], window: '7d', countdownSeconds: 30, loading: false, detailCache: {} },
    })
    const heads = wrapper.findAll('.mg-head')
    expect(heads.map((h) => h.get('.mg-head__name').text())).toEqual(['monitorCommon.providers.anthropic', 'monitorCommon.providers.openai'])
    expect(heads[0].find('.mc-mark').exists()).toBe(false)
    expect(heads[0].get('.mg-head__n [aria-hidden="true"]').text()).toBe('2')
    expect(rule('.mg-head')).toMatch(/text-transform: uppercase/)
  })
})

describe('the detail: every check, the card showing only the newest that fit', () => {
  it('shows the card’s full sixty checks over the models when it has them, none without', () => {
    const open = (timeline: MonitorTimelinePoint[] | null) =>
      withWidth(300, () =>
        mount(MonitorDetailDialog, {
          props: { show: true, monitorId: 1, title: 'Synthetic', timeline, countdownSeconds: 12 },
          global: { stubs: { BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /></div>' } } },
        })
      )
    const strip = open(checks(60)).get('.md-hist')
    expect(strip.attributes('data-fit')).toBe('all')
    expect(strip.findAll('.mc-tl__bar')).toHaveLength(60)
    expect(open(null).find('.md-hist').exists()).toBe(false)
  })
})

describe('the detail table on a phone', () => {
  it('keeps the model column wide enough to read, the table scrolling sideways instead (detect-r10 collapsed at 412)', () => {
    expect(rule('.md-model')).toMatch(/min-width: 14ch/)
  })
})
