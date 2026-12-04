/**
 * Round 18 (owner: one column, one field; G3/G4/G7). The dashboard's Top 12 list and its drawers' ranked lists, read
 * from their source (jsdom has no grid or subgrid layout; the browser measurements are in the round's report).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { colsOf, nameBreaks } from '@/components/admin/insight/insightFormat'

const src = resolve(__dirname, '../../../..')
const read = (p: string) => readFileSync(resolve(src, p), 'utf8')
const css = read('components/admin/dashboard/dashboard.css').replace(/\/\*[\s\S]*?\*\//g, '')
/** The declarations of the rule whose selector is exactly `sel`. */
const rule = (sel: string) => {
  const at = css.indexOf(`${sel} {`)
  expect(at, sel).toBeGreaterThanOrEqual(0)
  return css.slice(at + sel.length + 2, css.indexOf('}', at))
}

describe('Top 12 list', () => {
  it('marks the selected user by ink alone: no heavier weight to widen and rewrap the name (G7)', () => {
    expect(rule('.urow[aria-pressed="true"] .urow__nm')).not.toMatch(/font-weight/)
    expect(css).not.toMatch(/\.urow[^{]*\.urow__nm[^{]*\{[^}]*font-weight/)
  })
  it('sets the rank to the right of its track, as figures are (G3)', () => {
    expect(rule('.urow__rk')).toMatch(/text-align: right/)
  })
  it('breaks an email only before the "@" and after its dots, dashes and underscores (G4)', () => {
    expect(rule('.urow__nm')).toMatch(/overflow-wrap: break-word/)
    expect(rule('.urow__nm')).not.toMatch(/anywhere/)
    expect(nameBreaks('customer.success.team2026@example.com')).toEqual(['customer.', 'success.', 'team2026', '@example.', 'com'])
    expect(nameBreaks('gpt-5.1-codex')).toEqual(['gpt-', '5.1-', 'codex'])
    expect(nameBreaks('GPT-不降智（微稳定）')).toEqual(['GPT-', '不降智（微稳定）'])
    expect(read('views/admin/DashboardView.vue')).toMatch(/<span class="urow__nm"><template v-for="\(seg, j\) in nameBreaks\(u\.name\)"/)
  })
})

describe('drawer lists: one field per column', () => {
  it('lays the columns out once for the whole list: rows are subgrids, figures right-aligned under their labels', () => {
    expect(rule('.d-rank--cols')).toMatch(/grid-template-columns: var\(--d-cols\)/)
    expect(css).toMatch(/\.d-rank--cols > \.d-rank__row,\s*\.d-rank--cols > \.d-rank__head \{[^}]*grid-template-columns: subgrid;/)
    expect(rule('.d-rank--cols .d-rank__c')).toMatch(/text-align: right/)
    expect(colsOf(true, 3, true)).toBe('[rk] auto [nm] minmax(0, 1fr) auto auto auto [s] auto')
    // a list without a share has no share column at all (留白)
    expect(colsOf(true, 4, false)).toBe('[rk] auto [nm] minmax(0, 1fr) auto auto auto auto')
    expect(colsOf(false, 3, true)).toBe('[nm] minmax(0, 1fr) auto auto auto [s] auto')
  })
  it('writes no mixed second line and no name with an email beside it', () => {
    for (const file of ['components/admin/dashboard/DashboardDrawers.vue', 'components/admin/usage/UsageInsightPaper.vue']) {
      const vue = read(file)
      expect(vue, file).not.toMatch(/d-rank__meta/)
      expect(vue, file).not.toMatch(/<small v-if="u\.(email|username)/)
      expect(vue, file).toMatch(/d-rank--cols/)
    }
    expect(read('components/admin/dashboard/DashboardDrawers.vue')).not.toMatch(/u\.username \|\| u\.email/)
  })
  it('keeps the sorted figure only in a narrow drawer', () => {
    expect(css).toMatch(/@container \(max-width: 459px\) \{\s*\.d-rank--cols \.d-rank__c:not\(\[data-on\]\) \{ display: none; \}/)
  })
})
