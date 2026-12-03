import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import AccountTodayCell from '../AccountTodayCell.vue'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

const values = (stats: unknown) => mount(AccountTodayCell, { props: { stats: stats as never } }).findAll('.today__v').map((el) => el.text())
/** The component's scoped CSS, one rule's body by its selector. */
const css = readFileSync(resolve(__dirname, '../AccountTodayCell.vue'), 'utf8').split('<style scoped>')[1]
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`)
  return at < 0 ? null : css.slice(at, css.indexOf('}', at))
}

describe('AccountTodayCell', () => {
  // Round 17 (#6): the cell reads in its two lines' order, requests · cost, then tokens · charge.
  it('reads "—" on every line before the stats are in, not 0 and $0.00 (7d-6)', () => {
    expect(values(undefined)).toEqual(['—', '—', '—', '—'])
    expect(values(null)).toEqual(['—', '—', '—', '—'])
  })

  it('shows the stats once they are in, zeros included', () => {
    expect(values({ requests: 12_000, tokens: 313_000_000, cost: 9.995, user_cost: 0 })).toEqual(['12,000', '$10.00', '313M', '$0.00'])
  })

  // Mobile list plan (Astra review #10): amounts are exact, two decimals with thousands separators, never "$1.23K";
  // counts stay compact with the full value in the tip; a missing value is a light "—".
  it('writes amounts exact with thousands separators, counts compact, a missing value light', () => {
    const wrapper = mount(AccountTodayCell, { props: { stats: { requests: 123_456, tokens: 532_730_000, cost: 1234.56, user_cost: 12_345.678 } as never } })
    expect(wrapper.findAll('.today__v').map((el) => el.text())).toEqual(['123K', '$1,234.56', '533M', '$12,345.68'])
    expect(mount(AccountTodayCell, { props: { stats: null } }).findAll('.today__v--na')).toHaveLength(4)
    expect(wrapper.findAll('.today__v--na')).toHaveLength(0)
  })

  // Astra second re-review #3: at $100,000.00 the English label is cut. Whatever is cut, the whole cell shows every
  // label whole and every value exact on a tap and on keyboard focus, without measuring.
  it('shows every label whole and every value exact on a tap and keyboard focus, $100,000.00 included', async () => {
    const wrapper = mount(AccountTodayCell, {
      attachTo: document.body,
      props: { stats: { requests: 123_456, tokens: 532_730_000, cost: 100_000, user_cost: 100_000 } as never }
    })
    const cell = wrapper.get('[data-test="account-today"]')
    expect(cell.attributes('tabindex')).toBe('0')
    await cell.trigger('click')
    const tip = document.getElementById('sq-tip')!
    expect(tip.hidden).toBe(false)
    for (const text of ['admin.accounts.table.todayUserCost', 'admin.accounts.table.todayCost', '$100,000.00', '532,730,000', '123,456']) expect(tip.textContent).toContain(text)
    wrapper.unmount()
    // Before the stats are in there is nothing to show: no tab stop, no tip.
    const empty = mount(AccountTodayCell, { props: { stats: null } })
    expect(empty.get('[data-test="account-today"]').attributes('tabindex')).toBeUndefined()
  })

  // Round 17 (#6): one column, "今日统计" its only header name. Each row names its values: two lines, requests · account
  // cost over tokens · user charge, the short names before the values and a "·" between the pairs (round 10 wrote only
  // the values, under a two-line header of four names). The names are whole in the tip.
  it('writes two lines of two named values, requests · cost over tokens · charge, with a "·" between the pairs', () => {
    const wrapper = mount(AccountTodayCell, { props: { stats: { requests: 8276, tokens: 951_000_000, cost: 0.53, user_cost: 74.63 } as never } })
    const rows = wrapper.findAll('.today__row')
    expect(rows.map((row) => row.attributes('data-row'))).toEqual(['requests', 'tokens'])
    expect(rows.map((row) => row.findAll('.today__pair').map((pair) => [pair.attributes('data-key'), pair.get('.today__k').text(), pair.get('.today__v').text()]))).toEqual([
      [['requests', 'admin.accounts.table.todayShort.requests', '8,276'], ['cost', 'admin.accounts.table.todayShort.cost', '$0.53']],
      [['tokens', 'admin.accounts.table.todayShort.tokens', '951M'], ['user_cost', 'admin.accounts.table.todayShort.userCost', '$74.63']]
    ])
    // The "·" sits between the pairs, hidden from screen readers; the name and its value are one text with a space.
    for (const row of rows) {
      expect(row.element.children[1].classList.contains('today__sep')).toBe(true)
      expect(row.get('.today__sep').attributes('aria-hidden')).toBe('true')
      expect(row.get('.today__sep').text()).toBe('·')
    }
    expect(wrapper.get('[data-key="cost"].today__pair').text()).toBe('admin.accounts.table.todayShort.cost $0.53')
    expect(wrapper.find('.sr-only').exists()).toBe(false)
  })

  it('marks a zero faint and a value not yet in fainter, and nothing else', () => {
    const wrapper = mount(AccountTodayCell, { props: { stats: { requests: 12, tokens: 0, cost: 0.004, user_cost: 2.5 } as never } })
    expect(wrapper.findAll('.today__v--zero').map((el) => el.attributes('data-key'))).toEqual(['cost', 'tokens'])
    expect(wrapper.findAll('.today__v--na')).toHaveLength(0)
    // Every value at the type's own size, with no class of its own but the zero / missing marks.
    const big = mount(AccountTodayCell, { props: { stats: { requests: 98_765, tokens: 1_234_567_890, cost: 1_234_567.89, user_cost: 2_345_678.99 } as never } })
    expect(big.findAll('.today__v').map((el) => el.text())).toEqual(['98,765', '$1,234,567.89', '1.23B', '$2,345,678.99'])
    expect(big.findAll('.today__v').every((el) => el.classes().every((name) => ['today__v', 'num'].includes(name)))).toBe(true)
  })

  // Round 17 (#6): no colour. Round 10 gave each value its metric's or amount's ink (--m-request-ink, --m-token-ink,
  // --amt-account, --amt-paid); now the names are the third ink, the values the first on both lines, the "·" the faint
  // ink, a zero the third ink and a missing value the faint ink.
  it('draws the names in the third ink, every value in the first, the "·" faint; no metric or amount colours', () => {
    expect(css).not.toMatch(/--m-[a-z]+-ink|--amt-/)
    expect(rule('.today__k')).toMatch(/color: var\(--ink-3\);/)
    expect(rule('.today__v')).toMatch(/color: var\(--ink-1\);/)
    expect(rule('.today__sep')).toMatch(/color: var\(--ink-4\);/)
    expect(rule('.today__v.today__v--zero')).toMatch(/color: var\(--ink-3\);/)
    expect(rule('.today__v.today__v--na')).toMatch(/color: var\(--ink-4\);/)
    expect(css.match(/color: var\(--[a-z0-9-]+\)/g)!.every((decl) => /--ink-[1-4]\)/.test(decl))).toBe(true)
  })

  // Variant 「乙」 (the owner is still choosing between it and 「甲」): a three-track grid, [pair][·][pair], with each line's box
  // dissolved into it, so 计费 and 扣费 start at the same place on both lines, all left-aligned. 「甲」 is the one-line switch
  // of the row's display to flex. A pair may break between its name and its value; a value never breaks.
  it('aligns the second pairs of both lines on a three-track grid (variant 乙), left-aligned, values unbroken', () => {
    expect(rule('.today')).toMatch(/display: grid;/)
    expect(rule('.today')).toMatch(/grid-template-columns: auto 22px auto;/)
    expect(rule('.today')).toMatch(/justify-content: start;/)
    expect(rule('.today__row')).toMatch(/display: contents;/)
    expect(rule('.today__row')).toMatch(/grid-column: 1 \/ -1;/)
    expect(rule('.today__pair')).toMatch(/white-space: normal;/)
    expect(rule('.today__v')).toMatch(/white-space: nowrap;/)
    expect(css).not.toMatch(/text-align: right/)
  })
})
