/**
 * Round 10 (T8): the list desk kit fixed once for every list page (T4 and T5 had patched pages one by one):
 * - a cell's lines (.ld-c) wrap: the table cell is nowrap (DataTable), so a capped name ran over the next column;
 * - a strong line (a name, a main figure) is 600, not 500;
 * - the search box is as wide as its placeholder needs (240–360px), not a fixed 240px;
 * - a phone's frozen actions column grows to hold more than one button instead of capping at 44px;
 * - the group capacity badge can lay its readings side by side.
 */
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import ListToolRow from '../ListToolRow.vue'
import GroupCapacityBadge from '@/components/common/GroupCapacityBadge.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const desk = readFileSync(resolve(__dirname, '../listDesk.css'), 'utf8')
const dataTable = readFileSync(resolve(__dirname, '../../../common/DataTable.vue'), 'utf8')
const rule = (css: string, sel: string) => {
  const i = css.indexOf(`${sel} {`)
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i))
}
const searchWidth = (placeholder: string) => {
  const w = mount(ListToolRow, { props: { search: '', placeholder, range: { from: 1, to: 20, total: 40 } } })
  const value = (w.get('.ld-search').element as HTMLElement).style.getPropertyValue('--ld-search-w')
  w.unmount()
  return parseFloat(value)
}

describe('list desk kit (round 10)', () => {
  it('a cell\'s lines wrap inside their cell', () => {
    expect(rule(desk, '.ld-c')).toMatch(/white-space: normal;/)
  })

  it('a strong line is 600', () => {
    expect(rule(desk, '.ld-c__p--strong')).toMatch(/font-weight: var\(--fw-strong\);/)
  })

  it('the search box takes the room its placeholder needs, 240px at least and 360px at most', () => {
    expect(searchWidth('搜索')).toBe(240)
    expect(searchWidth('搜索邮箱、用户名、备注、密钥或邀请码以及工单编号')).toBeGreaterThan(240)
    expect(searchWidth('Search email, user name, notes, key or invite code')).toBeGreaterThan(240)
    expect(searchWidth('x'.repeat(200))).toBe(360)
    const css = readFileSync(resolve(__dirname, '../ListToolRow.vue'), 'utf8')
    expect(rule(css, '.ld-search')).toMatch(/width: var\(--ld-search-w, 240px\);/)
  })

  it('a phone\'s frozen actions column is not capped at 44px', () => {
    const phone = dataTable.slice(dataTable.indexOf('@media (max-width: 767px) {'))
    const sticky = rule(phone, '.dt-layout-table :deep(.sticky-col-right)')
    expect(sticky).toMatch(/min-width: 44px;/)
    expect(sticky).not.toMatch(/max-width/)
  })

  it('the group capacity badge lays its readings side by side on request', () => {
    const props = { concurrencyUsed: 1, concurrencyMax: 4, sessionsUsed: 1, sessionsMax: 3, rpmUsed: 0, rpmMax: 60 }
    const row = mount(GroupCapacityBadge, { props: { ...props, layout: 'row' as const } })
    expect(row.get('[data-test="capacity-badge"]').classes()).toEqual(expect.arrayContaining(['flex-row', 'flex-wrap']))
    const stack = mount(GroupCapacityBadge, { props })
    expect(stack.get('[data-test="capacity-badge"]').classes()).toContain('flex-col')
  })
})
