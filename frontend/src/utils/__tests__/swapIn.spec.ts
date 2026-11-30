import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref, vShow, withDirectives } from 'vue'
import { mount } from '@vue/test-utils'
import { vSwapIn } from '../swapIn'
import SwapIn from '@/components/ui/SwapIn'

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

// F1: the page's tab panels are v-show blocks, each carrying the directive after its v-show; only the panel that comes
// into view moves (the hidden ones were animated too, unseen).
describe('v-swap-in on v-show panels', () => {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown }
  afterEach(() => {
    delete proto.animate
    delete document.documentElement.dataset.motion
  })

  it('brings in only the panel that is shown', async () => {
    document.documentElement.dataset.motion = 'full'
    const calls: Element[] = []
    proto.animate = function (this: Element) {
      calls.push(this)
      return { cancel() {} }
    }
    const tab = ref('a')
    const w = mount(defineComponent({
      setup: () => () => h('div', ['a', 'b'].map((id) => withDirectives(h('section', { id }, id), [[vShow, tab.value === id], [vSwapIn, tab.value]])))
    }))
    tab.value = 'b'
    await nextTick()
    expect(calls.map((el) => el.id)).toEqual(['b', 'b'])
    w.unmount()
  })
})

// F1: tab content swapped by v-if / v-else (no element that stays) comes in through <SwapIn>, a transition with no
// element of its own and no leave: the old content goes at once, the new one rises in; nothing on the first render.
describe('<SwapIn>', () => {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown }
  afterEach(() => {
    delete proto.animate
    delete document.documentElement.dataset.motion
  })

  it('brings the new branch in, removes the old one at once, and adds no element', async () => {
    document.documentElement.dataset.motion = 'full'
    const calls: Element[] = []
    proto.animate = function (this: Element) {
      calls.push(this)
      return { cancel() {}, finished: Promise.resolve() }
    }
    const tab = ref('a')
    const w = mount(defineComponent({
      setup: () => () => h('div', { class: 'host' }, [h(SwapIn, null, { default: () => (tab.value === 'a' ? h('p', { id: 'a', key: 0 }, 'A') : h('p', { id: 'b', key: 1 }, 'B')) })])
    }), { global: { stubs: { transition: false } } }) // v-if / v-else branches carry their own keys, as compiled
    expect(calls).toHaveLength(0)
    expect(w.get('.host').element.children).toHaveLength(1)
    tab.value = 'b'
    await nextTick()
    expect(w.findAll('p').map((p) => p.attributes('id'))).toEqual(['b'])
    expect(calls.map((el) => el.id)).toEqual(['b', 'b'])
    w.unmount()
  })
})
