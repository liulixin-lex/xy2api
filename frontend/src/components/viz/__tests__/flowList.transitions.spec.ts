// Round 11 review item 10: a ranking row's end glyph only fades in and out (opacity) on hover; its colour, the row's
// highlight and the second action's colours switch with the state at once. Only transform and opacity are animated
// (00 §3, performance). Read from FlowList's own styles, compiled as Vite ships them, on the mounted rows.
import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import FlowList, { type FlowRow } from '../FlowList.vue'
import { applyAppStyles } from '@/__tests__/helpers/appStyles'

const rows: FlowRow[] = [
  { id: 'a', name: 'claude-sonnet-5', value: '132M', meta: '请求 41,090', share: 0.6, color: 'var(--rank-1)', act: 'filter', aux: { label: '查看用户' } },
  { id: 'b', name: 'gpt-6-astra', value: '111M', meta: '请求 34,669', share: 0.4, color: 'var(--rank-2)', act: 'open' }
]

let remove: (() => void) | null = null
let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  remove?.()
  wrapper = null
  remove = null
})

/** The properties an element's transition names (`all` would animate colours too). */
function transitioned(el: Element): string[] {
  const style = getComputedStyle(el)
  const props = style.transitionProperty.split(',').map((p) => p.trim()).filter(Boolean)
  const durations = style.transitionDuration.split(',').map((d) => d.trim())
  // A property with no duration (0s everywhere) does not animate.
  return props.filter((_, i) => !/^0m?s$/.test(durations[i % Math.max(1, durations.length)] ?? '0s'))
}

describe('FlowList rows on hover', () => {
  it('fades the end glyph in and out without easing its colour, and switches the row and second action colours at once', async () => {
    wrapper = mount(FlowList, { props: { rows, ribbonWidth: 92, icons: true }, attachTo: document.body })
    remove = await applyAppStyles({ sfc: [['components/viz/FlowList.vue', FlowList]] })
    const go = wrapper.get('button.mrow .mrow__go').element
    const row = wrapper.get('button.mrow').element
    const aux = wrapper.get('.mrow__aux').element
    // The styles are applied (the glyph's column is laid out as a grid cell)
    expect(getComputedStyle(go).display).toBe('grid')
    expect(transitioned(go)).toEqual(['opacity'])
    for (const el of [go, row, aux]) {
      expect(transitioned(el).filter((p) => p !== 'opacity' && p !== 'transform')).toEqual([])
    }
  })
})
