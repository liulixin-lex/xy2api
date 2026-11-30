import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref, withDirectives } from 'vue'
import { mount } from '@vue/test-utils'
import { vSwapIn } from '../swapIn'

describe('v-swap-in', () => {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown }
  afterEach(() => {
    delete proto.animate
    delete document.documentElement.dataset.motion
  })

  it('brings the content in when its key changes, not on mount, a re-render or with reduced motion', async () => {
    document.documentElement.dataset.motion = 'full'
    const calls: Element[] = []
    proto.animate = function (this: Element) {
      calls.push(this)
      return { cancel() {} }
    }
    const tab = ref('a')
    const extra = ref(0)
    const w = mount(defineComponent({ setup: () => () => withDirectives(h('section', [tab.value, extra.value]), [[vSwapIn, tab.value]]) }))
    expect(calls).toHaveLength(0)
    extra.value++
    await nextTick()
    expect(calls).toHaveLength(0)
    tab.value = 'b'
    await nextTick()
    expect(calls).toEqual([w.element, w.element])
    document.documentElement.dataset.motion = 'reduce'
    tab.value = 'c'
    await nextTick()
    expect(calls).toHaveLength(2)
  })
})
