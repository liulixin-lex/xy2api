import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Spark from '../Spark.vue'
import { Morpher } from '../core/morph'

afterEach(() => vi.restoreAllMocks())

describe('Spark cursor', () => {
  it('moves its dot with the cursor prop and never replays the shape for it', async () => {
    const set = vi.spyOn(Morpher.prototype, 'set')
    const values = [1, 3, 2, 5, 4]
    const w = mount(Spark, { props: { data: { values, slots: 5 }, mode: 'grow', cursor: 1 } })
    await nextTick()
    expect(set).toHaveBeenCalledTimes(1)
    expect(set.mock.calls[0][1]).toBe('grow')
    const dotX = () => Number(w.get('circle.xy-dot').attributes('cx'))
    const at1 = dotX()

    await w.setProps({ cursor: 3 })
    expect(dotX()).toBeGreaterThan(at1)
    expect(set).toHaveBeenCalledTimes(1)

    // a new data object with the same series: drawn again, no animation
    await w.setProps({ data: { values: [...values], slots: 5 } })
    expect(set).toHaveBeenCalledTimes(2)
    expect(set.mock.calls[1][1]).toBe('none')

    // new values: the shape animates by its mode
    await w.setProps({ data: { values: [2, 2, 2, 2, 9], slots: 5 } })
    expect(set.mock.calls[2][1]).toBe('grow')
    w.unmount()
  })

  it('draws its dot whole inside its box on the first and last bucket and on a zero, even without padding', async () => {
    // The account drawer's overview cells (209 x 30, clipping, pad 0): the dot sat half outside at either end and
    // 2.35px under the bottom on a zero day (12-01 review).
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, top: 0, left: 0, right: 209, bottom: 30, width: 209, height: 30, toJSON: () => ({}) })
    const w = mount(Spark, { props: { data: { values: [0, 4, 0, 6, 0], slots: 5 }, pad: 0, cursor: 0 } })
    await nextTick()
    // The circle's radius plus half its 1.5px stroke (viz.css .xy-dot).
    const reach = () => {
      const dot = w.get('circle.xy-dot')
      const [cx, cy, r] = ['cx', 'cy', 'r'].map((name) => Number(dot.attributes(name)))
      return { left: cx - r - 0.75, right: cx + r + 0.75, top: cy - r - 0.75, bottom: cy + r + 0.75 }
    }
    for (const cursor of [0, 2, 4]) {
      await w.setProps({ cursor })
      const b = reach()
      expect(b.left).toBeGreaterThanOrEqual(0)
      expect(b.right).toBeLessThanOrEqual(209)
      expect(b.top).toBeGreaterThanOrEqual(0)
      expect(b.bottom).toBeLessThanOrEqual(30)
    }
    w.unmount()
  })

  it("falls back to the data's own cursor when the prop is left out", async () => {
    const w = mount(Spark, { props: { data: { values: [1, 2, 3], slots: 3, cursor: 2 } } })
    await nextTick()
    expect(w.find('circle.xy-dot').exists()).toBe(true)
    await w.setProps({ data: { values: [1, 2, 3], slots: 3, cursor: null } })
    expect(w.find('circle.xy-dot').exists()).toBe(false)
    w.unmount()
  })
})
