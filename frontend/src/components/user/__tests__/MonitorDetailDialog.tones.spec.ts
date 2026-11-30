import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { enableAutoUnmount, flushPromises, mount, type DOMWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import MonitorDetailDialog from '../MonitorDetailDialog.vue'
import MonitorCard from '../monitor/MonitorCard.vue'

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
/** A band's hue on a reading: the small ink in the table, the bright display colour on the card's large figures. The
    middle band reads in the slow ink (round 11: the paler mint, no amber). */
const HUE = /^text-\(--(ok|slow|err)-(ink|display)\)$/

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

describe('MonitorDetailDialog: the five readings keep the card’s band colours', () => {
  it('paints 4200 ms, 94%, 97%, 100% and 12000 ms slow, red, slow, green and red, with nothing unlayered covering them', async () => {
    mocks.status.mockResolvedValue({
      id: 1, name: 'Claude', provider: 'anthropic', group_name: '',
      models: [{ model: 'claude-sonnet-4-8', latest_status: 'degraded', latest_latency_ms: 4200, availability_7d: 94, availability_15d: 97, availability_30d: 100, avg_latency_7d_ms: 12000 }],
    })
    const wrapper = mount(MonitorDetailDialog, {
      props: { show: true, monitorId: 1, title: 'Claude' },
      global: { stubs: { BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /></div>' } } },
    })
    await flushPromises()
    const cells = wrapper.findAll('tbody td.md-num')
    expect(cells.map((c) => inked(c).hue)).toEqual(['slow', 'err', 'slow', 'ok', 'err'])
    for (const cell of cells) expect(colourRulesOn(inked(cell).el!.element)).toEqual([])
  })

  it('reads the same band as the card for the same latency and availability', async () => {
    const reading = { latency: 4200, availability: 94 }
    mocks.status.mockResolvedValue({
      id: 1, name: 'Claude', provider: 'anthropic', group_name: '',
      models: [{ model: 'm', latest_status: 'degraded', latest_latency_ms: reading.latency, availability_7d: reading.availability, availability_15d: 99, availability_30d: 99, avg_latency_7d_ms: 400 }],
    })
    const dialog = mount(MonitorDetailDialog, {
      props: { show: true, monitorId: 1, title: 'Claude' },
      global: { stubs: { BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /></div>' } } },
    })
    await flushPromises()
    const card = mount(MonitorCard, {
      props: {
        item: { id: 1, name: 'Claude', provider: 'anthropic', group_name: '', primary_model: 'm', primary_status: 'degraded', primary_latency_ms: reading.latency, primary_ping_latency_ms: 20, availability_7d: reading.availability, extra_models: [], timeline: [] },
        window: '7d', availabilityValue: reading.availability, countdownSeconds: 30,
      },
    })
    const cardLatency = card.get('[data-testid="monitor-latency"]')
    const cardAvailability = card.get('[data-testid="monitor-availability"]')
    const [dialogLatency, dialogAvailability] = dialog.findAll('tbody td.md-num')
    expect(inked(dialogLatency).hue).toBe(inked(cardLatency).hue)
    expect(inked(dialogAvailability).hue).toBe(inked(cardAvailability).hue)
    expect(colourRulesOn(inked(cardLatency).el!.element)).toEqual([])
  })
})
