import { describe, expect, it } from 'vitest'

import { accountColumnLayout } from '../accountColumns'

// The prototype's default columns besides the name (2C): today's stats became optional.
const DEFAULTS = ['select', 'status', 'schedulable', 'groups', 'sq_recent', 'iq_check', 'capacity', 'upstream_billing_rate', 'actions']
// The owner's thirteen columns (round 10), in their order, the name left out.
const OWNER = ['select', 'capacity', 'status', 'upstream_balance', 'upstream_billing_rate', 'priority', 'today_stats', 'schedulable', 'groups', 'sq_recent', 'iq_check', 'last_used_at', 'actions']

// Round 17: the IQ words lost their capsules (IQ 160 → 148), the capacity is centred with its limit lines under the bar
// (124 → 136), the status holds the stream-only note's two lines (118 → 122) and today's stats are one column of two
// named pairs (168 → 208): the defaults take 968px (964 before), the owner's thirteen 1604px with the name (1560).
describe('accountColumnLayout (2C, round 10, round 12, round 17)', () => {
  it('fits the default columns in the 1158px paper at 1440 with the navigation open, 190px left for the name', () => {
    const layout = accountColumnLayout(DEFAULTS, 1158)
    expect(layout.roomy).toBe(false)
    expect(layout.min).toBe(1116)
    expect(layout.columns).toBe(968)
    expect(1158 - layout.columns).toBe(190)
    expect(layout.widths.upstream_billing_rate).toBe(88)
    expect(layout.widths.capacity).toBe(136)
    expect(layout.widths.iq_check).toBe(148)
    expect(layout.widths.status).toBe(122)
    expect(layout.tail).toBe(0)
    // At 1024 with the navigation folded (a 958px paper) the same table scrolls sideways.
    expect(accountColumnLayout(DEFAULTS, 958).min).toBeGreaterThan(958)
  })

  it('fits the owner\'s thirteen columns in the 1638px paper at 1920, the switch alone beside the priority column', () => {
    const layout = accountColumnLayout(OWNER, 1638)
    expect(layout.roomy).toBe(false)
    expect(layout.min).toBe(1604)
    expect(layout.widths.schedulable).toBe(64)
    expect(layout.widths.today_stats).toBe(208)
    // Below NAME_MAX the name column has all that is left: nothing at the end of the row.
    expect(layout.tail).toBe(0)
    expect(1638 - layout.columns).toBe(182)
    // Hidden priority column: the switch has the priority under it, in its wider column.
    expect(accountColumnLayout(OWNER.filter((key) => key !== 'priority'), 1638).widths.schedulable).toBe(84)
    // At 1440 they scroll sideways.
    expect(accountColumnLayout(OWNER, 1158).min).toBeGreaterThan(1158)
  })

  it('gives every column room for its widest content at the larger type', () => {
    const { widths } = accountColumnLayout([...OWNER, 'id', 'platform_type', 'usage', 'proxy', 'rate_multiplier', 'created_at', 'expires_at', 'notes'], 0)
    // Content is the width less the padding: 10px a side, the groups 8px.
    expect(widths.groups - 16).toBeGreaterThanOrEqual(3 * 50 + 2 * 4)
    // Recent (round 12): three lines of a short name (24px, English "First" 26px), 10px, a value in at least 38px.
    expect(widths.sq_recent - 20).toBeGreaterThanOrEqual(26 + 10 + 38)
    // Round 17 (measured in the app's fonts): today's "Token 80.8M" (79px), the 22px "·" and "扣费 $244.50" (83px); the IQ
    // switch, 8px and "Degraded Astra" (89px); the capacity's "Total $276.43/$500" (114px); the status's "剩余 45 分钟 清除"
    // (102px) and "23h 59m 后恢复" (97px).
    expect(widths.today_stats - 20).toBeGreaterThanOrEqual(79 + 22 + 83)
    expect(widths.iq_check - 20).toBeGreaterThanOrEqual(28 + 8 + 89)
    expect(widths.capacity - 20).toBeGreaterThanOrEqual(114)
    expect(widths.status - 20).toBeGreaterThanOrEqual(102)
    expect(widths.priority - 20).toBeGreaterThanOrEqual(82)
  })

  // Round 12: the owner's 1920 screenshot had blank columns right of the status and the IQ check, the room past the name's
  // cap shared between the content columns. Every column now keeps its width and the rest goes to the end of the row.
  it('switches to the roomy widths from 1278px and puts the room past NAME_MAX at the end of the row, in the actions column', () => {
    expect(accountColumnLayout(DEFAULTS, 1277).roomy).toBe(false)
    expect(accountColumnLayout(DEFAULTS, 1278).roomy).toBe(true)
    // 1920 with the navigation open, a 1638px paper: 1638 - 1038 - 240 = 360px at the end of the row.
    const open = accountColumnLayout(DEFAULTS, 1638)
    expect(open.roomy).toBe(true)
    expect(open.tail).toBe(360)
    expect(open.widths).toEqual({ select: 40, status: 130, schedulable: 92, groups: 184, sq_recent: 104, iq_check: 156, capacity: 144, upstream_billing_rate: 96, actions: 92 + 360 })
    // Folded navigation (1814px) or wider: the content columns keep their widths whatever the table's width.
    for (const width of [1814, 2400]) {
      const { widths, tail } = accountColumnLayout(DEFAULTS, width)
      expect(tail).toBe(width - 1038 - 240)
      expect({ ...widths, actions: widths.actions - tail }).toEqual({ ...open.widths, actions: 92 })
    }
  })

  it('keeps the name column between 148 and 240px from the compact minimum to past the switch', () => {
    // The name column takes what the others leave of the table, which is never narrower than its minimum.
    const name = (width: number) => {
      const { min, widths } = accountColumnLayout(DEFAULTS, width)
      return +(Math.max(width, min) - Object.values(widths).reduce((total, w) => total + w, 0)).toFixed(3)
    }
    expect([1100, 1116, 1150, 1158, 1200, 1277, 1278, 1600].map(name)).toEqual([148, 148, 182, 190, 232, 240, 240, 240])
    // Compact past the cap the room goes to the end of the row: 1277 - 968 - 240 = 69px.
    const { roomy, widths, tail } = accountColumnLayout(DEFAULTS, 1277)
    expect(roomy).toBe(false)
    expect(tail).toBe(69)
    expect([widths.status, widths.groups, widths.sq_recent, widths.iq_check, widths.actions]).toEqual([122, 174, 96, 148, 84 + 69])
  })

  it('gives an optional column its own width only', () => {
    const { widths, tail } = accountColumnLayout([...DEFAULTS, 'usage', 'rate_multiplier'], 1800)
    expect(widths.rate_multiplier).toBe(96)
    expect(widths.usage).toBe(240)
    expect(tail).toBe(1800 - (1038 + 240 + 96) - 240)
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
    // Only "⋯" in the row: its frozen 44px column never takes the room left over (the name column does).
    const roomyPhone = accountColumnLayout(PHONE, 2000, { phone: true, touch: true })
    expect([roomyPhone.tail, roomyPhone.widths.actions]).toEqual([0, 44])
    // A mouse on a phone-sized window keeps the 36px check box.
    expect(accountColumnLayout(PHONE, 0, { phone: true }).widths.select).toBe(36)
  })
})
