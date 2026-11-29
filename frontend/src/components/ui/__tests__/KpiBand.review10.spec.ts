/**
 * Round 10 (T8): every KPI cell had a 166px floor (kit.css), sized for a sparkline at the cell's foot; a band without
 * sparklines (payment overview, the user's affiliate page) kept an empty strip under its figures. Now only a band that
 * holds a sparkline keeps the floor; any other band is as tall as its content, with the cell's 16px padding below.
 * The real KpiBand, styled by the app's real CSS.
 */
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import KpiBand from '../KpiBand.vue'
import type { KpiCellDef } from '../types'
import { applyAppStyles, setTheme } from '@/__tests__/helpers/appStyles'

const CELLS: KpiCellDef[] = [
  { id: 'paid', label: 'Paid', role: 'read', numberKind: 'money' },
  { id: 'orders', label: 'Orders', role: 'read', numberKind: 'int' }
]
const wrappers: VueWrapper[] = []
let remove: (() => void) | null = null
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  remove?.()
  remove = null
  document.body.innerHTML = ''
})
function band(slots: Record<string, string> = {}) {
  const w = mount(KpiBand, { props: { cells: CELLS, values: { paid: 1, orders: 2 } }, slots, attachTo: document.body })
  wrappers.push(w)
  return w
}

describe('KPI band height (round 10)', () => {
  it('a band without sparklines has no floor and keeps 16px under its figures', async () => {
    setTheme('light')
    const w = band()
    remove = await applyAppStyles()
    expect(w.classes()).not.toContain('kpi-band--spark')
    const cs = getComputedStyle(w.get('[data-kpi="paid"]').element)
    expect(['', '0', '0px', 'auto']).toContain(cs.minHeight)
    expect(cs.paddingBottom).toBe('16px')
  })

  it('a band with a sparkline keeps the 166px floor and its sparkline at the foot', async () => {
    setTheme('light')
    const w = band({ 'spark-paid': '<svg class="spark"></svg>' })
    remove = await applyAppStyles()
    expect(w.classes()).toContain('kpi-band--spark')
    for (const id of ['paid', 'orders']) {
      const cs = getComputedStyle(w.get(`[data-kpi="${id}"]`).element)
      expect(cs.minHeight, id).toBe('166px')
      expect(cs.paddingBottom, id).toBe('0px')
    }
  })
})
