import { describe, expect, it } from 'vitest'

import { groupDotState, orderGroups, packPills, pillWidth, PILL_MIN, worstDotState, type AccountQualityView } from '../accountGroups'
import { GROUPS_WRAP } from '../accountColumns'

const quality = (patch: Partial<AccountQualityView> = {}): AccountQualityView => ({
  group_status: {},
  stop: null,
  rear: [],
  trial: [],
  exemptions: [],
  ...patch
})

describe('group dot state', () => {
  // H.11: the group's identity comes from the summary's group_status; a group it does not name has no data.
  it('reads each identity of the group: rear, trial, pass, unknown, and unknown for a group not named', () => {
    const q = quality({ group_status: { 1: 'rear', 2: 'trial', 3: 'pass', 4: 'unknown' } })
    expect([1, 2, 3, 4, 5].map((id) => groupDotState(q, id))).toEqual(['back', 'trial', 'ok', 'unknown', 'unknown'])
  })

  it('takes the first match in the order stopped, exempt, then the group\'s identity', () => {
    const all = quality({
      group_status: { 1: 'rear' },
      stop: { source: 'auto', reason: 'rate_limit', until: null },
      exemptions: [{ group_id: 1, expires_at: null, reason: '' }]
    })
    expect(groupDotState(all, 1)).toBe('stopped')
    expect(groupDotState({ ...all, stop: null }, 1)).toBe('exempt')
    expect(groupDotState({ ...all, stop: null, exemptions: [] }, 1)).toBe('back')
    // An exemption for every group (group 0) covers a trial too; another group's exemption does not.
    expect(groupDotState(quality({ group_status: { 7: 'trial' }, exemptions: [{ group_id: 0, expires_at: null, reason: '' }] }), 7)).toBe('exempt')
    expect(groupDotState(quality({ group_status: { 7: 'trial' }, exemptions: [{ group_id: 2, expires_at: null, reason: '' }] }), 7)).toBe('trial')
  })

  it('shows the worst state on the "+N" pill: stopped, back, trial, unknown, exempt, ok', () => {
    expect(worstDotState(['ok', 'exempt', 'unknown'])).toBe('unknown')
    expect(worstDotState(['ok', 'unknown', 'trial'])).toBe('trial')
    expect(worstDotState(['trial', 'back', 'unknown'])).toBe('back')
    expect(worstDotState(['back', 'stopped'])).toBe('stopped')
    expect(worstDotState([])).toBeNull()
  })
})

describe('group pills', () => {
  // Round 18 (G4, G5): no cut and two rows at most. A real alias keeps the 50px pill; a whole name is as wide as it is,
  // estimated on the generous side so the browser never needs a row more than the packing.
  it('sizes a pill to its text: an alias in 50px, a whole name past it, a dot zone when it has one', () => {
    expect(pillWidth('官方', true)).toBe(PILL_MIN)
    expect(pillWidth('Cdx', false)).toBe(PILL_MIN)
    // "Gemini Ultra": 11 letters at 12 × 0.62px, a 4px space, 12px of padding.
    expect(pillWidth('Gemini Ultra', false)).toBe(Math.ceil(11 * 12 * 0.62 + 4) + 12)
    // With a dot: its 14px zone and the text's 6px on the right instead of 6px a side.
    expect(pillWidth('Gemini Ultra', true)).toBe(pillWidth('Gemini Ultra', false) + 8)
    // 「GPT-企业专线（不降智）」: nine wide characters at 13px, three narrow ones at 13 × 0.62px.
    expect(pillWidth('GPT-企业专线（不降智）', false)).toBe(Math.ceil(9 * 13 + 4 * 13 * 0.62) + 12)
  })

  it('fills two rows of the cap at most, the last keeping room for "+N"', () => {
    const fifty = (n: number) => Array.from({ length: n }, (_, i) => i)
    const width = () => PILL_MIN
    // Three 50px pills a row in 180px (158px with their gaps): six in two rows fit whole.
    expect(packPills(fifty(6), width, GROUPS_WRAP)).toEqual({ shown: fifty(6), rest: [] })
    // Seven: the second row keeps room for "+N" (54px), so it holds two: five show, "+2".
    expect(packPills(fifty(7), width, GROUPS_WRAP)).toEqual({ shown: fifty(5), rest: [5, 6] })
    // A name wider than the cap has a row of its own (its pill as wide as it); one row more never comes.
    const wide = ['a', 'b', 'c']
    expect(packPills(wide, (item) => (item === 'a' ? 240 : 50), GROUPS_WRAP)).toEqual({ shown: ['a', 'b', 'c'], rest: [] })
    expect(packPills(['a', 'b', 'c'], () => 240, GROUPS_WRAP)).toEqual({ shown: ['a'], rest: ['b', 'c'] })
  })

  it('keeps the groups page order', () => {
    const groups = [{ id: 3, sort_order: 2 }, { id: 1, sort_order: 2 }, { id: 9, sort_order: 0 }]
    expect(orderGroups(groups).map((group) => group.id)).toEqual([9, 1, 3])
  })
})
