import { describe, expect, it } from 'vitest'

import { accountColumnLayout } from '../accountColumns'

// The prototype's default columns besides the name (2C): today's stats became optional.
const DEFAULTS = ['select', 'status', 'schedulable', 'groups', 'sq_recent', 'iq_check', 'capacity', 'upstream_billing_rate', 'actions']
// The owner's thirteen columns (round 10), in their order, the name left out.
const OWNER = ['select', 'capacity', 'status', 'upstream_balance', 'upstream_billing_rate', 'priority', 'today_stats', 'schedulable', 'groups', 'sq_recent', 'iq_check', 'last_used_at', 'actions']

describe('accountColumnLayout (2C, round 10)', () => {
  it('fits the default columns in the 1158px paper at 1440 with the navigation open', () => {
    const layout = accountColumnLayout(DEFAULTS, 1158)
    expect(layout.roomy).toBe(false)
    expect(layout.min).toBe(1150)
    expect(layout.widths.upstream_billing_rate).toBe(88)
    expect(layout.widths.capacity).toBe(124)
    // At 1366 with the navigation open (a 1084px paper) the same table scrolls sideways.
    expect(accountColumnLayout(DEFAULTS, 1084).min).toBeGreaterThan(1084)
  })

  it('fits the owner\'s thirteen columns in the 1638px paper at 1920, the switch alone beside the priority column', () => {
    const layout = accountColumnLayout(OWNER, 1638)
    expect(layout.roomy).toBe(false)
    expect(layout.min).toBe(1598)
    expect(layout.widths.schedulable).toBe(64)
    // Hidden priority column: the switch has the priority under it, in its wider column.
    expect(accountColumnLayout(OWNER.filter((key) => key !== 'priority'), 1638).widths.schedulable).toBe(84)
    // At 1440 they scroll sideways.
    expect(accountColumnLayout(OWNER, 1158).min).toBeGreaterThan(1158)
  })

  it('gives every column room for its widest content at the larger type', () => {
    const { widths } = accountColumnLayout([...OWNER, 'id', 'platform_type', 'usage', 'proxy', 'rate_multiplier', 'created_at', 'expires_at', 'notes'], 0)
    // Content is the width less the padding: 10px a side, the groups 8px.
    expect(widths.groups - 16).toBeGreaterThanOrEqual(3 * 50 + 2 * 4)
    expect(widths.sq_recent - 20).toBeGreaterThanOrEqual(3 * 34 + 2 * 6)
    expect(widths.today_stats - 20).toBeGreaterThanOrEqual(2 * 69 + 10)
    expect(widths.iq_check - 20).toBeGreaterThanOrEqual(28 + 8 + 104)
    expect(widths.status - 20).toBeGreaterThanOrEqual(97)
    expect(widths.priority - 20).toBeGreaterThanOrEqual(82)
  })

  it('switches to the roomy widths from 1328px and shares what is left only between the content columns', () => {
    expect(accountColumnLayout(DEFAULTS, 1327).roomy).toBe(false)
    expect(accountColumnLayout(DEFAULTS, 1328).roomy).toBe(true)
    // 1920 with the navigation open, a 1638px paper: 1638 - 1088 - 240 = 310px for four content columns.
    const { roomy, widths } = accountColumnLayout(DEFAULTS, 1638)
    expect(roomy).toBe(true)
    expect([widths.select, widths.schedulable, widths.upstream_billing_rate, widths.actions]).toEqual([40, 92, 96, 92])
    expect(widths.status - 128).toBeCloseTo(310 / 4)
    // Capacity keeps its content's width however wide the table.
    expect(widths.capacity).toBe(140)
    expect(accountColumnLayout(DEFAULTS, 2400).widths.capacity).toBe(140)
  })

  it('keeps the name column between 148 and 240px from the compact minimum to past the switch', () => {
    // The name column takes what the others leave of the table, which is never narrower than its minimum.
    const name = (width: number) => {
      const { min, widths } = accountColumnLayout(DEFAULTS, width)
      return +(Math.max(width, min) - Object.values(widths).reduce((total, w) => total + w, 0)).toFixed(3)
    }
    expect([1100, 1150, 1170, 1200, 1327, 1328, 1600].map(name)).toEqual([148, 148, 168, 198, 240, 240, 240])
    // Compact past the cap, the room goes to the four content columns only: 1327 - 1002 - 240 = 85px.
    const { roomy, widths } = accountColumnLayout(DEFAULTS, 1327)
    expect(roomy).toBe(false)
    expect([widths.select, widths.schedulable, widths.capacity, widths.upstream_billing_rate, widths.actions]).toEqual([36, 84, 124, 88, 84])
    expect(widths.groups - 174).toBeCloseTo(85 / 4)
  })

  it('gives an optional column its share, except the account rate', () => {
    const { widths } = accountColumnLayout([...DEFAULTS, 'usage', 'rate_multiplier'], 1800)
    expect(widths.rate_multiplier).toBe(96)
    expect(widths.usage - 240).toBeCloseTo(widths.status - 128)
    expect(widths.usage).toBeGreaterThan(240)
  })

  // Mobile list plan: a phone's identity column comes from CSS, its "⋯" column is 44px; touch widens the check box.
  it('on a phone gives the actions 44px and leaves the name to CSS; touch makes the check box 44px', () => {
    const PHONE = ['select', 'status', 'schedulable', 'groups', 'sq_recent', 'actions']
    const desk = accountColumnLayout(PHONE, 0)
    const phone = accountColumnLayout(PHONE, 0, { phone: true, touch: true })
    expect(phone.widths.actions).toBe(44)
    expect(phone.widths.select).toBe(44)
    expect(phone.columns).toBe(desk.columns - 84 + 44 - 36 + 44)
    expect(phone.min - phone.columns).toBe(148)
    // A mouse on a phone-sized window keeps the 36px check box.
    expect(accountColumnLayout(PHONE, 0, { phone: true }).widths.select).toBe(36)
  })
})
