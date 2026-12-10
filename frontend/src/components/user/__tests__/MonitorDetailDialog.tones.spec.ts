import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { enableAutoUnmount, flushPromises, mount, type DOMWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import MonitorDetailDialog from '../MonitorDetailDialog.vue'
import MonitorRow from '../monitor/MonitorRow.vue'

const mocks = vi.hoisted(() => ({ status: vi.fn(), showError: vi.fn() }))
vi.mock('@/api/channelMonitor', () => ({ status: mocks.status }))
vi.mock('@/stores/app', () => ({ useAppStore: () => mocks }))
vi.mock('@/utils/featureFlags', () => ({ isChannelMonitorQuotaVisible: () => false }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, te: () => true }),
}))
enableAutoUnmount(afterEach)

const src = resolve(__dirname, '../../..')
/** The page's own stylesheets: plain CSS outside Tailwind's layers, so any colour they set on an element beats a utility. */
const UNLAYERED = ['components/user/monitor/monitorDesk.css', 'components/desk/list/listDesk.css']
/** A band's hue on a reading (round 17, the owner's 「丙」): a latency's small ink, green / amber / red, in the table
    and on the row alike; any display colour or the old slow ink would match too, and fail the expectations. */
const HUE = /^text-\(--(ok|warn|slow|err)-(ink|display)\)$/

/** Unlayered rules that set a colour on this very element: each would cover the band's utility on it. */
function colourRulesOn(el: Element): string[] {
  const hits: string[] = []
  for (const file of UNLAYERED) {
    const style = document.createElement('style')
    style.textContent = readFileSync(resolve(src, file), 'utf8')
    document.head.appendChild(style)
    const walk = (rules: CSSRuleList) => {
      for (const rule of Array.from(rules)) {
        if ('cssRules' in rule && !(rule instanceof CSSStyleRule)) walk((rule as CSSGroupingRule).cssRules)
        if (!(rule instanceof CSSStyleRule) || !rule.style.getPropertyValue('color')) continue
        let matches = false
        try { matches = el.matches(rule.selectorText) } catch { /* a selector jsdom cannot read never targets these nodes */ }
        if (matches) hits.push(`${file}: ${rule.selectorText}`)
      }
    }
    walk(style.sheet!.cssRules)
    style.remove()
  }
  return hits
}

/** The element in a cell that carries a band's hue (the cell itself or a node inside it). */
function inked(cell: DOMWrapper<Element>) {
  const all = [cell, ...cell.findAll('*')]
  const el = all.find((w) => w.classes().some((c) => HUE.test(c)))
  return { el, hue: el?.classes().map((c) => HUE.exec(c)?.[1]).find(Boolean) }
}

const stubs = { BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /></div>' } }

/* Round 17 (the owner's 「丙」): the detail colours its readings as a status row does. The two latency columns (the
   latest and the 7-day average) in their band's ink by the backend's own lines (green under 10 s, amber to 30 s, red
   from 30 s); the 7 / 15 / 30 day availability plain (until round 17 each was in its band's ink). */
describe('MonitorDetailDialog: the readings coloured as on the row', () => {
  it('paints 4200 ms green and 12000 ms amber, leaves 94%, 97% and 100% plain, with nothing unlayered covering them', async () => {
    mocks.status.mockResolvedValue({
      id: 1, name: 'Claude', provider: 'anthropic', group_name: '',
      models: [{ model: 'claude-sonnet-4-8', latest_status: 'degraded', latest_latency_ms: 4200, availability_7d: 94, availability_15d: 97, availability_30d: 100, avg_latency_7d_ms: 12000 }],
    })
    const wrapper = mount(MonitorDetailDialog, { props: { show: true, monitorId: 1, title: 'Claude' }, global: { stubs } })
    await flushPromises()
    const cells = wrapper.findAll('tbody td.md-num')
    expect(cells.map((c) => inked(c).hue)).toEqual(['ok', undefined, undefined, undefined, 'warn'])
    expect(cells.map((c) => c.text())).toEqual(['4200', '94.00%', '97.00%', '100.00%', '12000'])
    for (const cell of [cells[0], cells[4]]) {
      expect(inked(cell).el!.classes()).toContain(`text-(--${inked(cell).hue}-ink)`)
      expect(colourRulesOn(inked(cell).el!.element)).toEqual([])
    }
  })

  it('paints a latency of 30 s or more red, as its failed block', async () => {
    mocks.status.mockResolvedValue({
      id: 1, name: 'Claude', provider: 'anthropic', group_name: '',
      models: [{ model: 'm', latest_status: 'failed', latest_latency_ms: 30000, availability_7d: 0, availability_15d: 0, availability_30d: 0, avg_latency_7d_ms: 31000 }],
    })
    const wrapper = mount(MonitorDetailDialog, { props: { show: true, monitorId: 1, title: 'Claude' }, global: { stubs } })
    await flushPromises()
    const cells = wrapper.findAll('tbody td.md-num')
    expect(cells.map((c) => inked(c).hue)).toEqual(['err', undefined, undefined, undefined, 'err'])
  })

  it('uses the window average in the status row while the detail retains its latest latency', async () => {
    const reading = { latency: 10656, availability: 94 }
    mocks.status.mockResolvedValue({
      id: 1, name: 'Claude', provider: 'anthropic', group_name: '',
      models: [{ model: 'm', latest_status: 'degraded', latest_latency_ms: reading.latency, availability_7d: reading.availability, availability_15d: 99, availability_30d: 99, avg_latency_7d_ms: 400 }],
    })
    const dialog = mount(MonitorDetailDialog, { props: { show: true, monitorId: 1, title: 'Claude' }, global: { stubs } })
    await flushPromises()
    const row = mount(MonitorRow, {
      props: {
        item: { id: 1, name: 'Claude', provider: 'anthropic', group_name: '', primary_model: 'm', primary_status: 'degraded', primary_latency_ms: reading.latency, primary_ping_latency_ms: 20, availability_7d: reading.availability, avg_latency_7d_ms: 400, extra_models: [], timeline: [] },
        displayStatus: 'operational',
        responseLatencyMs: 400,
        availabilityValue: reading.availability,
      },
    })
    const rowLatency = row.get('[data-testid="monitor-latency"]')
    const rowAvailability = row.get('[data-testid="monitor-availability"]')
    const [dialogLatency, dialogAvailability] = dialog.findAll('tbody td.md-num')
    expect(inked(dialogLatency).hue).toBe('warn')
    expect(rowLatency.text()).toBe('400ms')
    expect(inked(rowLatency).hue).toBe('ok')
    expect(inked(dialogAvailability).hue).toBeUndefined()
    expect(inked(rowAvailability).hue).toBeUndefined()
    expect(colourRulesOn(inked(rowLatency).el!.element)).toEqual([])
  })
})
