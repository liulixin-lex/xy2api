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

  it("falls back to the data's own cursor when the prop is left out", async () => {
    const w = mount(Spark, { props: { data: { values: [1, 2, 3], slots: 3, cursor: 2 } } })
    await nextTick()
    expect(w.find('circle.xy-dot').exists()).toBe(true)
    await w.setProps({ data: { values: [1, 2, 3], slots: 3, cursor: null } })
    expect(w.find('circle.xy-dot').exists()).toBe(false)
    w.unmount()
  })
})
