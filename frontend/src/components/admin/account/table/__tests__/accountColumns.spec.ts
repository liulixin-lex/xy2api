import { describe, expect, it } from 'vitest'

import { ACCOUNT_COLUMN_VERSION, GROUPS_WRAP, NAME_WRAP, ROUND18_OPTIONAL_COLUMNS, STATUS_WRAP, migrateAccountColumnOrder, migrateAccountHiddenColumns } from '../accountColumns'

/** A Storage stand-in. */
const store = (items: Record<string, string>) => ({
  items,
  getItem: (key: string) => items[key] ?? null,
  setItem: (key: string, value: string) => { items[key] = value }
})

// Round 18 (G2, the owner's choice 乙): no preset widths — every column is as wide as its content (DataTable); three
// columns have a cap: the name (two lines of a long name), the status (its reason) and the groups (two rows of pills).
describe('accountColumns (round 18)', () => {
  it('caps only the name, the status and the groups', () => {
    expect(NAME_WRAP).toBe(160)
    expect(STATUS_WRAP).toBe(150)
    expect(GROUPS_WRAP).toBe(180)
    expect(ACCOUNT_COLUMN_VERSION).toBe('19')
  })

  // The saved columns migrate: the platform and the type always showed (the name's second line), so they show; the new
  // optional columns are hidden; every other choice stays.
  it('migrates a hidden set saved before round 18: platform and type shown, the new optional columns hidden, the rest kept', () => {
    const hidden = new Set(['today_stats', 'platform_type', 'usage', 'iq_check'])
    expect(migrateAccountHiddenColumns(hidden)).toBe(true)
    expect(hidden.has('platform_type')).toBe(false)
    expect(hidden.has('platform')).toBe(false)
    expect(hidden.has('type')).toBe(false)
    for (const key of ROUND18_OPTIONAL_COLUMNS) expect(hidden.has(key)).toBe(true)
    expect(hidden.has('today_stats') && hidden.has('usage') && hidden.has('iq_check')).toBe(true)
    // A shown "platform / type" column: the same two default parts show.
    const shown = new Set(['today_stats'])
    migrateAccountHiddenColumns(shown)
    expect(shown.has('platform') || shown.has('type')).toBe(false)
  })

  it('adds only auto-pause for version 18 and respects subsequent toggles', () => {
    const hidden = new Set(['platform', 'notes'])
    expect(migrateAccountHiddenColumns(hidden, 18)).toBe(true)
    expect([...hidden]).toEqual(['platform', 'notes', 'auto_pause_on_expired'])
    hidden.delete('auto_pause_on_expired')
    expect(migrateAccountHiddenColumns(hidden, 19)).toBe(false)
    expect([...hidden]).toEqual(['platform', 'notes'])
  })

  it('puts the platform and the type where a shown "platform / type" column stood in a saved order', () => {
    const saved = store({ order: JSON.stringify(['status', 'platform_type', 'groups']), hidden: JSON.stringify(['notes']) })
    expect(migrateAccountColumnOrder(saved, 'order', 'hidden')).toBe(true)
    expect(JSON.parse(saved.items.order)).toEqual(['status', 'platform', 'type', 'groups'])
    // A hidden one's place meant nothing: the two take their default place and the old key goes.
    const hiddenOne = store({ order: JSON.stringify(['status', 'platform_type', 'groups']), hidden: JSON.stringify(['platform_type']) })
    migrateAccountColumnOrder(hiddenOne, 'order', 'hidden')
    expect(JSON.parse(hiddenOne.items.order)).toEqual(['status', 'groups'])
    // An order without the old key is left alone.
    const current = store({ order: JSON.stringify(['status', 'platform', 'type']) })
    expect(migrateAccountColumnOrder(current, 'order', 'hidden')).toBe(false)
    expect(JSON.parse(current.items.order)).toEqual(['status', 'platform', 'type'])
  })
})
