/**
 * Round 10 (T8): the dashboard's big KPI figures. Three options were compared at 1440 in both themes (T8 report): no
 * colour; every metric figure in its metric colour (three hues in a row, and the light coral "实收" read as a loss); only
 * the selected tab's figure in its metric colour. The last one ships: the figure takes the colour of the cell's top bar
 * and of the chart line below, so colour says which metric the page is showing; the other figures stay neutral. The
 * real KpiBand, styled by the app's real CSS.
 *
 * Round 17 (「方案二」, the owner's pick from a live preview: in dark colour is only an accent, big figures neutral): in dark
 * the selected figure is the first ink too; the metric colour stays on the cell's key, its top bar and the chart. Light
 * is unchanged.
 */
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import KpiBand from '../KpiBand.vue'
import type { KpiCellDef } from '../types'
import { applyAppStyles, parseColor, sameColor, setTheme, type Theme } from '@/__tests__/helpers/appStyles'

const CELLS: KpiCellDef[] = [
  { id: 'requests', label: 'Requests', metric: 'request', numberKind: 'requests' },
  { id: 'tokens', label: 'Tokens', metric: 'token', numberKind: 'tokens' },
  { id: 'cost', label: 'Cost', metric: 'cost', numberKind: 'money' }
]
const wrappers: VueWrapper[] = []
let remove: (() => void) | null = null
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  remove?.()
  remove = null
  document.body.innerHTML = ''
})

describe.each<Theme>(['light', 'dark'])('%s: KPI figure colour (round 10)', (theme) => {
  it(theme === 'light' ? 'only the selected metric\'s figure takes its metric colour, a step lighter than its text ink' : 'the selected figure is the first ink, the others the second (round 17: no metric colour on the figure)', async () => {
    setTheme(theme)
    const w = mount(KpiBand, { props: { cells: CELLS, modelValue: 'tokens', values: { requests: 1033, tokens: 13_130_000, cost: 11.38 } }, attachTo: document.body })
    wrappers.push(w)
    remove = await applyAppStyles()
    const fig = (id: string) => w.get(`[data-kpi="${id}"] .kpi__num .n`).element
    const tokens = fig('tokens')
    const expected = parseColor(theme === 'light' ? 'color-mix(in oklab, var(--m-token) 50%, var(--m-token-ink))' : 'var(--ink-1)', tokens)
    expect(sameColor(parseColor(getComputedStyle(tokens).color, tokens), expected)).toBe(true)
    for (const id of ['requests', 'cost']) {
      const el = fig(id)
      expect(sameColor(parseColor(getComputedStyle(el).color, el), parseColor('var(--ink-2)', el)), id).toBe(true)
    }
  })

  it('a loading band keeps its figures grey', async () => {
    setTheme(theme)
    const w = mount(KpiBand, { props: { cells: CELLS, modelValue: 'tokens' }, attrs: { class: 'is-skeleton' }, attachTo: document.body })
    wrappers.push(w)
    remove = await applyAppStyles()
    const el = w.get('[data-kpi="tokens"] .kpi__num .n').element
    const expected = parseColor('color-mix(in oklab, var(--m-token) 50%, var(--m-token-ink))', el)
    expect(sameColor(parseColor(getComputedStyle(el).color, el), expected)).toBe(false)
  })
})
