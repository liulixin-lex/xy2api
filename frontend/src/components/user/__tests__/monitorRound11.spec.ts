import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { MonitorTimelinePoint, UserMonitorView } from '@/api/channelMonitor'
import MonitorCard from '../monitor/MonitorCard.vue'
import MonitorCardGrid from '../monitor/MonitorCardGrid.vue'
import MonitorTimeline from '../monitor/MonitorTimeline.vue'
import { monitorStrip, STRIP_HEIGHT } from '../monitor/monitorStrip'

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

describe('probe strip (round 11, the owner’s reference): state as colour and height', () => {
  it('pads the unchecked slots on the left and puts the newest check on the right', () => {
    const bars = monitorStrip([point('operational', 0), point('failed', 1), point('degraded', 2)], 5)
    expect(bars.map((b) => b.band)).toEqual(['none', 'none', 'warn', 'err', 'ok'])
    expect(bars[0].point).toBeNull()
    expect(bars[4].point?.status).toBe('operational')
  })

  it('draws ok full height, slow 60%, failed 35% and an unchecked slot as a full, very pale block', () => {
    // Round 11, the third reference: the empty slots are pale blocks of the full height (no low line any more)
    expect(STRIP_HEIGHT).toEqual({ ok: 1, warn: 0.6, err: 0.35, none: 1 })
    expect(css).toMatch(/\.mc-tl__bar\[data-state='warn'\] \{ height: 60%; \}/)
    expect(css).toMatch(/\.mc-tl__bar\[data-state='err'\] \{ height: 35%; \}/)
    expect(css).not.toMatch(/\.mc-tl__bar\[data-state='none'\]/)
    expect(/\.mc-tl__bars \{([^}]*)\}/.exec(css)![1]).toMatch(/align-items: end/)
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

describe('channel card (round 11): mark, name over model, rate and state, readings, strip', () => {
  const mountCard = (props: Record<string, unknown> = {}) =>
    mount(MonitorCard, { props: { item: item(), window: '7d', availabilityValue: 99.2, countdownSeconds: 30, ...props } })

  it('opens the detail from the card’s own button, while a press on the strip does not', async () => {
    const wrapper = mountCard({ item: item({ timeline: [point('operational', 0)] }) })
    expect(wrapper.element.tagName).toBe('ARTICLE')
    await wrapper.get('[data-testid="monitor-strip"]').trigger('click')
    expect(wrapper.emitted('click')).toBeUndefined()
    await wrapper.get('[data-testid="monitor-card-open"]').trigger('click')
    expect(wrapper.emitted('click')).toHaveLength(1)
  })

  it('shows the user’s rate as a tag in its band (its word, then the figure), and none without a rate', () => {
    expect(mountCard({ rate: 0.85 }).get('[data-testid="monitor-rate"]').attributes('data-tier')).toBe('2')
    const rate = mountCard({ rate: 1.3 }).get('[data-testid="monitor-rate"]')
    expect(rate.get('.mc-rate__k').text()).toBe('channelStatus.userRate')
    expect(rate.get('.mc-rate__v').text()).toBe('1.3×')
    expect(mountCard().find('[data-testid="monitor-rate"]').exists()).toBe(false)
  })

  it('writes the availability large in its band’s bright colour under its own word', () => {
    const avail = mountCard().get('[data-testid="monitor-availability"]')
    expect(avail.classes()).toContain('text-(--ok-display)')
    expect(avail.text()).toBe('99.20%')
    expect(avail.element.previousElementSibling?.textContent).toBe('monitorCommon.availability')
  })

  it('names the group beside the model unless it is the channel’s own name', () => {
    expect(mountCard().get('.mc-sub').text()).toContain('Synthetic group')
    expect(mountCard({ item: item({ group_name: 'Synthetic fast' }) }).get('.mc-sub').text()).not.toContain('·')
  })
})

describe('channel grid (round 11): the channels by provider under a heading with a count', () => {
  it('groups in the order the providers first come and passes each card its group’s rate', () => {
    const items = [
      item({ id: 1, provider: 'anthropic', group_name: 'A' }),
      item({ id: 2, provider: 'openai', group_name: 'B' }),
      item({ id: 3, provider: 'anthropic', group_name: 'C' }),
    ]
    const wrapper = mount(MonitorCardGrid, {
      props: { items, window: '7d', countdownSeconds: 30, loading: false, detailCache: {}, rates: { A: 0.5, C: 1.25 } },
    })
    const sections = wrapper.findAll('[data-testid="monitor-provider"]')
    expect(sections.map((s) => s.get('.mc-mark').attributes('data-pf'))).toEqual(['anthropic', 'openai'])
    expect(sections[0].get('.mg-head__n [aria-hidden="true"]').text()).toBe('2')
    expect(sections[0].get('.mg-head__n .sr-only').text()).toBe('channelStatus.providerCount:2')
    expect(sections[0].findAll('[data-testid="monitor-card"]')).toHaveLength(2)
    expect(sections[0].findAll('[data-testid="monitor-rate"]').map((r) => r.attributes('data-tier'))).toEqual(['2', '5'])
    expect(sections[1].find('[data-testid="monitor-rate"]').exists()).toBe(false)
  })
})
