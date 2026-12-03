import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { MonitorTimelinePoint, UserMonitorView } from '@/api/channelMonitor'
import MonitorRow from '../monitor/MonitorRow.vue'
import MonitorRows from '../monitor/MonitorRows.vue'
import MonitorTimeline from '../monitor/MonitorTimeline.vue'
import * as stripModule from '../monitor/monitorStrip'
import { monitorStrip } from '../monitor/monitorStrip'

vi.mock('@/utils/featureFlags', () => ({ isChannelMonitorQuotaVisible: () => false }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string, named?: Record<string, unknown>) => (named && 'n' in named ? `${key}:${named.n}` : key), te: () => true, locale: { value: 'en' } }),
  }
})

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../monitor/monitorDesk.css'), 'utf8')

const point = (status: MonitorTimelinePoint['status'], minutesAgo: number, latency: number | null = 420): MonitorTimelinePoint => ({
  status,
  latency_ms: latency,
  ping_latency_ms: 18,
  checked_at: new Date(Date.UTC(2026, 10, 29, 4, 0) - minutesAgo * 60000).toISOString(),
})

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
    extra_models: [],
    timeline: [],
    ...overrides,
  }
}

describe('probe strip (round 11, the owner’s reference; round 17): state as colour, every block one height', () => {
  it('pads the unchecked slots on the left and puts the newest check on the right', () => {
    const bars = monitorStrip([point('operational', 0), point('failed', 1), point('degraded', 2)], 5)
    expect(bars.map((b) => b.band)).toEqual(['none', 'none', 'warn', 'err', 'ok'])
    expect(bars[0].point).toBeNull()
    expect(bars[4].point?.status).toBe('operational')
  })

  // Round 17 (the owner's layout 「A」): every block the full height, ok, slow, failed and not yet checked alike (round
  // 11 drew slow at 60% and failed at 35%); the colour alone is the state.
  it('draws every block, whatever its state, the strip’s full height', () => {
    expect('STRIP_HEIGHT' in stripModule).toBe(false)
    expect(css).not.toMatch(/\.mc-tl__bar\[data-state=/)
    const bars = /\.mc-tl__bars \{([^}]*)\}/.exec(css)![1]
    expect(bars).toMatch(/height: 26px/)
    expect(bars).not.toMatch(/align-items/) // stretch: each block fills the strip's height
    expect(/\.mc-tl__bar \{([^}]*)\}/.exec(css)![1]).not.toMatch(/height/)
  })
})

describe('probe strip readout: one keyboard stop, the arrows walk the checks', () => {
  const mountStrip = () =>
    mount(MonitorTimeline, {
      attachTo: document.body,
      props: { countdownSeconds: 9, length: 4, buckets: [point('operational', 0, 410), point('failed', 1, null), point('degraded', 2, 9800)] },
    })

  it('is one slider over the checks, landing on the newest when focused', async () => {
    const wrapper = mountStrip()
    const strip = wrapper.get('[data-testid="monitor-strip"]')
    expect(strip.attributes('role')).toBe('slider')
    expect(strip.attributes('tabindex')).toBe('0')
    await strip.trigger('focus')
    expect(strip.attributes('aria-valuenow')).toBe('4')
    expect(strip.attributes('aria-valuetext')).toContain('monitorCommon.status.operational')
    expect(strip.attributes('aria-valuetext')).toContain('410 ms')
    expect(wrapper.findAll('.mc-tl__bar')[3].classes()).toContain('is-on')
    wrapper.unmount()
  })

  it('reads the check before on ArrowLeft and stops at the first real one on Home', async () => {
    const wrapper = mountStrip()
    const strip = wrapper.get('[data-testid="monitor-strip"]')
    await strip.trigger('focus')
    await strip.trigger('keydown', { key: 'ArrowLeft' })
    expect(strip.attributes('aria-valuenow')).toBe('3')
    expect(strip.attributes('aria-valuetext')).toContain('monitorCommon.status.failed')
    await strip.trigger('keydown', { key: 'Home' })
    expect(strip.attributes('aria-valuenow')).toBe('2') // slot 1 was never checked
    expect(strip.attributes('aria-valuetext')).toContain('monitorCommon.status.degraded')
    await strip.trigger('blur')
    expect(wrapper.find('.mc-tl__bar.is-on').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('status row (round 17, the owner’s layout 「A」): state, name, model, readings, strip', () => {
  const mountRow = (props: Record<string, unknown> = {}) =>
    mount(MonitorRow, { props: { item: item(), availabilityValue: 99.2, countdownSeconds: 30, ...props } })

  it('opens the detail from the row’s own button, while a press on the strip does not', async () => {
    const wrapper = mountRow({ item: item({ timeline: [point('operational', 0)] }) })
    expect(wrapper.element.tagName).toBe('LI')
    await wrapper.get('[data-testid="monitor-strip"]').trigger('click')
    expect(wrapper.emitted('open')).toBeUndefined()
    const open = wrapper.get('[data-testid="monitor-row-open"]')
    expect(open.element.tagName).toBe('BUTTON')
    expect(open.attributes('aria-label')).toBe('Synthetic fast')
    await open.trigger('click')
    expect(wrapper.emitted('open')).toHaveLength(1)
  })

  it('names the strip for assistive tech after its channel', () => {
    expect(mountRow().get('[data-testid="monitor-strip"]').attributes('aria-label')).toBe('Synthetic fast · monitorCommon.history60pts:0')
  })

  it('reads the header line: name, model, how many more models, the group; the user’s rate tag when there is one (round 17)', () => {
    const wrapper = mountRow({ item: item({ extra_models: [{ model: 'm2', status: 'operational', latency_ms: 1 }, { model: 'm3', status: 'operational', latency_ms: 1 }] }) })
    const id = wrapper.get('.mr-id')
    expect(id.findAll(':scope > span').map((s) => s.classes()[0])).toEqual(['mr-name', 'mr-model', 'mr-more', 'mr-group'])
    expect(id.get('.mr-name').text()).toBe('Synthetic fast')
    expect(id.get('.mr-model').text()).toBe('synthetic-model-1')
    expect(id.get('.mr-more').text()).toBe('channelStatus.row.moreModels:2')
    expect(id.get('.mr-group').text()).toBe('Synthetic group')
    // no rate known for the user: no tag; the group is left out when it is the channel's own name
    expect(wrapper.find('[data-testid="monitor-rate"]').exists()).toBe(false)
    expect(mountRow().find('.mr-more').exists()).toBe(false)
    expect(mountRow({ item: item({ group_name: 'Synthetic fast' }) }).find('.mr-group').exists()).toBe(false)
    // the rate of the channel's group for this user, kept from the card (the owner's reference writes it after the name)
    const rate = mountRow({ rate: 0.3 }).get('[data-testid="monitor-rate"]')
    expect(rate.get('.mr-rate__k').text()).toBe('channelStatus.userRate')
    expect(rate.get('.mr-rate__v').text()).toBe('0.3×')
  })

  it('writes the availability plain with its short word, the figure before the word on screen', () => {
    const avail = mountRow().get('[data-testid="monitor-availability"]')
    expect(avail.classes()).toEqual(['mf-v'])
    expect(avail.text()).toBe('99.20%')
    // the word comes first in the markup (read "可用 99.20%"), drawn after the figure (row-reverse)
    expect(avail.element.previousElementSibling?.textContent).toBe('channelStatus.row.availability')
    expect(/\.mf--row \.mf-cell \{([^}]*)\}/.exec(css)![1]).toMatch(/flex-direction: row-reverse/)
  })
})

describe('status panels (round 17): the channels by provider, one panel of rows under a heading with a count', () => {
  it('groups in the order the providers first come, one panel per provider with its rows and a footer', () => {
    const items = [
      item({ id: 1, provider: 'anthropic', name: 'A' }),
      item({ id: 2, provider: 'openai', name: 'B' }),
      item({ id: 3, provider: 'anthropic', name: 'C' }),
    ]
    const wrapper = mount(MonitorRows, { props: { items, window: '7d', countdownSeconds: 42, loading: false, detailCache: {} } })
    const sections = wrapper.findAll('[data-testid="monitor-provider"]')
    expect(sections.map((s) => s.get('.mg-head__name').text())).toEqual(['monitorCommon.providers.anthropic', 'monitorCommon.providers.openai'])
    expect(sections[0].get('.mg-head__n [aria-hidden="true"]').text()).toBe('2')
    expect(sections[0].get('.mg-head__n .sr-only').text()).toBe('channelStatus.providerCount:2')
    const panel = sections[0].get('[data-testid="monitor-panel"]')
    expect(panel.findAll('[data-testid="monitor-row"]').map((r) => r.get('.mr-name').text())).toEqual(['A', 'C'])
    // the footer after the last row: the strips' two ends and the next refresh
    const foot = panel.get('[data-testid="monitor-panel-foot"]')
    expect(foot.element.previousElementSibling?.classList.contains('mp-rows')).toBe(true)
    expect(foot.findAll('span').map((s) => s.text())).toEqual(['channelStatus.row.ago:60', 'monitorCommon.nextUpdateIn:42', 'channelStatus.row.now'])
  })

  it('opens the detail for the row pressed', async () => {
    const items = [item({ id: 1 }), item({ id: 2, name: 'Second' })]
    const wrapper = mount(MonitorRows, { props: { items, window: '7d', countdownSeconds: 30, loading: false, detailCache: {} } })
    await wrapper.findAll('[data-testid="monitor-row-open"]')[1].trigger('click')
    expect(wrapper.emitted('open')).toEqual([[items[1]]])
  })

  it('draws a panel on the base surface with a fine edge and the structural radius, rows parted by fine rules', () => {
    const rule = (sel: string) => new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)![1]
    expect(rule('.mp')).toMatch(/border: 1px solid var\(--line\)/)
    expect(rule('.mp')).toMatch(/border-radius: var\(--r-struct\)/)
    expect(rule('.mp')).toMatch(/background: var\(--surface-base\)/)
    expect(rule('.mr + .mr')).toMatch(/border-top: 1px solid var\(--line\)/)
    expect(rule('.mp-foot')).toMatch(/color: var\(--ink-4\)/)
    // a row's keyboard focus: the ring inside the row (the panel clips what falls outside)
    expect(rule('.mr-open:focus-visible')).toMatch(/outline: 2px solid var\(--focus-ring\)/)
    expect(rule('.mr-open:focus-visible')).toMatch(/outline-offset: -2px/)
  })
})
