import { describe, expect, it } from 'vitest'

import { accountColumnLayout } from '../accountColumns'

// The prototype's default columns besides the name (2C): today's stats became optional.
const DEFAULTS = ['select', 'status', 'schedulable', 'groups', 'sq_recent', 'iq_check', 'capacity', 'upstream_billing_rate', 'actions']

describe('accountColumnLayout (2C)', () => {
  it('fits the default columns in the 1158px paper at 1440 with the navigation open', () => {
    const layout = accountColumnLayout(DEFAULTS, 1158)
    expect(layout.roomy).toBe(false)
    expect(layout.min).toBe(1144)
    expect(layout.widths.upstream_billing_rate).toBe(88)
    expect(layout.widths.capacity).toBe(160)
    // At 1366 with the navigation open (a 1084px paper) the same table scrolls sideways.
    expect(accountColumnLayout(DEFAULTS, 1084).min).toBeGreaterThan(1084)
  })

  it('switches to the roomy widths from 1332px and shares what is left only between the content columns', () => {
    expect(accountColumnLayout(DEFAULTS, 1331).roomy).toBe(false)
    expect(accountColumnLayout(DEFAULTS, 1332).roomy).toBe(true)
    // 1920 with the navigation open, a 1638px paper: 1638 - 1100 - 232 = 306px for four content columns.
    const { roomy, widths } = accountColumnLayout(DEFAULTS, 1638)
    expect(roomy).toBe(true)
    expect([widths.select, widths.schedulable, widths.upstream_billing_rate, widths.actions]).toEqual([44, 84, 96, 96])
    expect(widths.status - 136).toBeCloseTo(306 / 4)
    // Capacity keeps its content's width however wide the table.
    expect(widths.capacity).toBe(176)
    expect(accountColumnLayout(DEFAULTS, 2400).widths.capacity).toBe(176)
  })

  it('keeps the name column between 176 and 232px from the compact minimum to past the switch', () => {
    // The name column takes what the others leave of the table, which is never narrower than its minimum.
    const name = (width: number) => {
      const { min, widths } = accountColumnLayout(DEFAULTS, width)
      return +(Math.max(width, min) - Object.values(widths).reduce((total, w) => total + w, 0)).toFixed(3)
    }
    expect([1100, 1144, 1160, 1200, 1331, 1332, 1600].map(name)).toEqual([176, 176, 192, 232, 232, 232, 232])
    // Compact past the cap, the room goes to the four content columns only: 1331 - 968 - 232 = 131px.
    const { roomy, widths } = accountColumnLayout(DEFAULTS, 1331)
    expect(roomy).toBe(false)
    expect([widths.select, widths.schedulable, widths.capacity, widths.upstream_billing_rate, widths.actions]).toEqual([40, 76, 160, 88, 88])
    expect(widths.groups - 128).toBeCloseTo(131 / 4)
  })

  it('gives an optional column its share, except the account rate', () => {
    const { widths } = accountColumnLayout([...DEFAULTS, 'usage', 'rate_multiplier'], 1800)
    expect(widths.rate_multiplier).toBe(96)
    expect(widths.usage - 240).toBeCloseTo(widths.status - 136)
    expect(widths.usage).toBeGreaterThan(240)
  })

  // Mobile list plan: a phone's identity column comes from CSS, its "⋯" column is 44px; touch widens the check box.
  it('on a phone gives the actions 44px and leaves the name to CSS; touch makes the check box 44px', () => {
    const PHONE = ['select', 'status', 'schedulable', 'groups', 'sq_recent', 'actions']
    const desk = accountColumnLayout(PHONE, 0)
    const phone = accountColumnLayout(PHONE, 0, { phone: true, touch: true })
    expect(phone.widths.actions).toBe(44)
    expect(phone.widths.select).toBe(44)
    expect(phone.columns).toBe(desk.columns - 88 + 44 - 40 + 44)
    expect(phone.min - phone.columns).toBe(176)
    // A mouse on a phone-sized window keeps the 40px check box.
    expect(accountColumnLayout(PHONE, 0, { phone: true }).widths.select).toBe(40)
  })
})
