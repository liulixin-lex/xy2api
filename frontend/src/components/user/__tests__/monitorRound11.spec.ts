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

describe('probe strip (round 11, the owner’s reference; round 22): state as colour, one height', () => {
  it('pads the unchecked slots on the left and puts the newest check on the right', () => {
    const bars = monitorStrip([point('operational', 0), point('failed', 1), point('degraded', 2)], 5)
    expect(bars.map((b) => b.band)).toEqual(['none', 'none', 'warn', 'err', 'ok'])
    expect(bars[0].point).toBeNull()
    expect(bars[4].point?.status).toBe('operational')
  })

  // Rounds 11 and 18 drew slow at 60% and failed at 35% of the strip (STRIP_HEIGHT); round 22 (the owner: a little yellow
  // or red made the whole page look unwell) draws every block one height: each notch tore the band. The state still
  // reads without the colour in the tip card, aria-valuetext and the row's state icon.
  it('draws every block one height, the full strip: 26px; 18px in a status row (the state icon), 14px stacked', () => {
    expect('STRIP_HEIGHT' in stripModule).toBe(false)
    const bars = /\n\.mc-tl__bars \{([^}]*)\}/.exec(css)![1]
    expect(bars).toMatch(/height: 26px/)
    expect(bars).not.toMatch(/align-items: end/)
    expect(/\n\.mc-tl__bar \{([^}]*)\}/.exec(css)![1]).not.toMatch(/height/)
    expect(css).not.toMatch(/\.mc-tl__bar\[data-state='[a-z]+'\] \{[^}]*height/)
    expect(/\n\.mr \.mc-tl__bars \{([^}]*)\}/.exec(css)![1]).toMatch(/height: 18px/)
    expect(/\n\.mr-icon \{([^}]*)\}/.exec(css)![1]).toMatch(/height: 18px/)
    // stacked: 14px of blocks in a 24px tap target
    const stacked = css.slice(css.indexOf('@container maincol (max-width: 939px)'))
    expect(stacked).toMatch(/\.mr \.mc-tl__bars \{[^}]*height: 24px;\s*margin-block: -5px;\s*padding-block: 5px;/)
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

describe('status row (round 18, the owner’s layout 「B」): one cell per column of the panel', () => {
  const mountRow = (props: Record<string, unknown> = {}) =>
    mount(MonitorRow, { props: { item: item(), availabilityValue: 99.2, ...props } })
  const cells = (wrapper: ReturnType<typeof mountRow>) =>
    wrapper.findAll(':scope > .mr-c').map((c) => c.classes().find((k) => k.startsWith('mr-c--')))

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

  it('lays its cells in the header’s order: 渠道, 模型, 分组, 倍率, the record, 可用率, 响应时间, PING', () => {
    const wrapper = mountRow({ rate: 0.3 })
    expect(cells(wrapper)).toEqual(['mr-c--name', 'mr-c--model', 'mr-c--group', 'mr-c--rate', 'mr-c--strip', 'mr-c--availability', 'mr-c--response', 'mr-c--ping'])
    expect(wrapper.get('.mr-c--name .mr-name').text()).toBe('Synthetic fast')
    expect(wrapper.get('.mr-c--name [data-testid="monitor-state"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="monitor-model"]').text()).toBe('synthetic-model-1')
    expect(wrapper.get('[data-testid="monitor-group"]').text()).toBe('Synthetic group')
    // one field per cell: the name's cell holds the state and the name only, the model's the model only
    expect(wrapper.get('.mr-c--name').text()).toBe('Synthetic fast')
    expect(wrapper.get('.mr-c--model').text()).toBe('synthetic-model-1')
  })

  it('leaves out a group that is the channel’s own name and a rate the user does not have (the cells, not the columns)', () => {
    expect(cells(mountRow())).toEqual(['mr-c--name', 'mr-c--model', 'mr-c--group', 'mr-c--strip', 'mr-c--availability', 'mr-c--response', 'mr-c--ping'])
    expect(mountRow({ item: item({ group_name: 'Synthetic fast' }) }).find('[data-testid="monitor-group"]').exists()).toBe(false)
    expect(mountRow({ item: item({ group_name: '' }) }).find('.mr-c--group').exists()).toBe(false)
  })

  it('keeps how many more models the channel checks for the detail: the model stands alone in its cell', () => {
    const wrapper = mountRow({ item: item({ extra_models: [{ model: 'm2', status: 'operational', latency_ms: 1 }, { model: 'm3', status: 'operational', latency_ms: 1 }] }) })
    expect(wrapper.find('[data-testid="monitor-more-models"]').exists()).toBe(false)
    expect(wrapper.get('.mr-c--model').text()).toBe('synthetic-model-1')
  })

  it('writes the user’s rate as a right-aligned figure in its band’s colour (no tag), its word for assistive tech', () => {
    const cell = mountRow({ rate: 0.3 }).get('.mr-c--rate')
    expect(cell.classes()).toContain('mr-num')
    expect(cell.attributes('data-tier')).toBeUndefined()
    expect(cell.get('.mr-k').text()).toBe('channelStatus.userRate')
    const value = cell.get('[data-testid="monitor-rate"]')
    expect(value.text()).toBe('0.3×')
    // Owner decision 10: only the accounts list's 账号倍率 is uncoloured; a rate here keeps its band (0.3× 优惠, 1.5× 高价).
    expect(value.classes()).toEqual(['mr-v', 'rate-t2'])
    expect(mountRow({ rate: 1.5 }).get('[data-testid="monitor-rate"]').classes()).toContain('rate-t5')
    expect(css).not.toMatch(/\.mr-rate/)
  })

  it('writes the availability plain, its word (for assistive tech) before the figure', () => {
    const avail = mountRow().get('[data-testid="monitor-availability"]')
    expect(avail.classes()).toEqual(['mr-v'])
    expect(avail.text()).toBe('99.20%')
    expect(avail.element.previousElementSibling?.textContent).toBe('channelStatus.columns.availability')
    expect(avail.element.previousElementSibling?.classList.contains('mr-k')).toBe(true)
  })
})

describe('status panels (round 18, the owner’s layout 「B」; round 22): a table per provider, its name heading the header row', () => {
  it('groups in the order the providers first come, one panel per provider: the header row, then its rows', () => {
    const items = [
      item({ id: 1, provider: 'anthropic', name: 'A' }),
      item({ id: 2, provider: 'openai', name: 'B' }),
      item({ id: 3, provider: 'anthropic', name: 'C' }),
    ]
    const wrapper = mount(MonitorRows, { props: { items, window: '7d', loading: false, detailCache: {} } })
    const sections = wrapper.findAll('[data-testid="monitor-provider"]')
    expect(sections.map((s) => s.get('.mg-head__name').text())).toEqual(['monitorCommon.providers.anthropic', 'monitorCommon.providers.openai'])
    expect(sections[0].get('.mg-head__n [aria-hidden="true"]').text()).toBe('2')
    expect(sections[0].get('.mg-head__n .sr-only').text()).toBe('channelStatus.providerCount:2')
    const panel = sections[0].get('[data-testid="monitor-panel"]')
    expect(panel.findAll('[data-testid="monitor-row"]').map((r) => r.get('.mr-name').text())).toEqual(['A', 'C'])
    // the header row first, the rows after it; no footer. Its first cell is the provider's name (an h2 that names the
    // section), the column words after it are drawn for the eye (each cell carries its own word)
    const head = panel.get('[data-testid="monitor-panel-head"]')
    expect(panel.element.firstElementChild).toBe(head.element)
    expect(head.attributes('aria-hidden')).toBeUndefined()
    const h2 = head.get('h2')
    expect(h2.classes()).toEqual(expect.arrayContaining(['mp-h', 'mp-h--name', 'mg-head']))
    expect(sections[0].attributes('aria-labelledby')).toBe(h2.attributes('id'))
    expect(head.findAll(':scope > .mp-h').map((h) => h.classes()[1])).toEqual([
      'mp-h--name', 'mp-h--model', 'mp-h--group', 'mp-h--strip', 'mp-h--availability', 'mp-h--response', 'mp-h--ping',
    ])
    const words = head.findAll(':scope > .mp-h:not(h2)')
    expect(words.every((w) => w.attributes('aria-hidden') === 'true')).toBe(true)
    expect(words.map((h) => h.text())).toEqual([
      'channelStatus.columns.model',
      'channelStatus.columns.group',
      'monitorCommon.history60pts:60',
      'channelStatus.columns.availability',
      'channelStatus.columns.response',
      'channelStatus.columns.ping',
    ])
    expect(wrapper.find('.mg > h2, .mg-sec > h2').exists()).toBe(false) // no heading over the panel any more
    expect(panel.find('[data-testid="monitor-panel-foot"]').exists()).toBe(false)
    expect(css).not.toMatch(/\.mp-foot/)
  })

  it('opens the detail for the row pressed', async () => {
    const items = [item({ id: 1 }), item({ id: 2, name: 'Second' })]
    const wrapper = mount(MonitorRows, { props: { items, window: '7d', loading: false, detailCache: {} } })
    await wrapper.findAll('[data-testid="monitor-row-open"]')[1].trigger('click')
    expect(wrapper.emitted('open')).toEqual([[items[1]]])
  })

  it('draws a panel on the base surface with a fine edge and the structural radius, the header and rows parted by fine rules', () => {
    const rule = (sel: string) => new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)![1]
    expect(rule('.mp')).toMatch(/border: 1px solid var\(--line\)/)
    expect(rule('.mp')).toMatch(/border-radius: var\(--r-struct\)/)
    expect(rule('.mp')).toMatch(/background: var\(--surface-base\)/)
    expect(rule('.mp-head')).toMatch(/border-bottom: 1px solid var\(--line\)/)
    expect(rule('.mp-head')).toMatch(/color: var\(--ink-3\)/)
    expect(rule('.mr + .mr')).toMatch(/border-top: 1px solid var\(--line\)/)
    // a row's keyboard focus: the ring inside the row (the panel clips what falls outside)
    expect(rule('.mr-open:focus-visible')).toMatch(/outline: 2px solid var\(--focus-ring\)/)
    expect(rule('.mr-open:focus-visible')).toMatch(/outline-offset: -2px/)
  })
})
