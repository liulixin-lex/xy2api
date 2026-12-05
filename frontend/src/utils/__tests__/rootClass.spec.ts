// Round 20: the phone shell's states on <html> (utils/rootClass.ts) in place of three :root:has() rules. A layer drawn
// through a <Transition> keeps its class until its node has left <body>, as the old rule saw it: the tab bar comes back
// only after the fade, a reopen mid-fade keeps it away, and two layers closing one after the other hold it until the
// last one has gone.
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, Transition } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { holdRootClass, useLayerRootClass, useRootClass, ROOT_LAYER_OPEN } from '../rootClass'

const has = (name = ROOT_LAYER_OPEN) => document.documentElement.classList.contains(name)
const mounted: Array<{ unmount: () => void }> = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  document.documentElement.className = ''
  document.body.innerHTML = ''
})

describe('holdRootClass', () => {
  it('keeps the class while any holder holds it, and a release counts once', () => {
    const a = holdRootClass('t-x')
    const b = holdRootClass('t-x')
    expect(has('t-x')).toBe(true)
    a()
    a()
    expect(has('t-x')).toBe(true)
    b()
    expect(has('t-x')).toBe(false)
  })
})

describe('useRootClass', () => {
  it('follows its source at once and lets go when the component unmounts', async () => {
    const on = ref(false)
    const w = mount(defineComponent({ setup() { useRootClass('t-y', () => on.value); return () => h('div') } }))
    expect(has('t-y')).toBe(false)
    on.value = true
    expect(has('t-y')).toBe(true) // sync: the class is there before the render
    on.value = false
    expect(has('t-y')).toBe(false)
    on.value = true
    w.unmount()
    expect(has('t-y')).toBe(false)
  })
})

/** A layer in <body> through a <Transition> whose leave the test finishes by hand (as a fade's end would). */
function layer(open: ReturnType<typeof ref<boolean>>, appear = false) {
  const leaves: Array<() => void> = []
  const Layer = defineComponent({
    setup() {
      const hooks = useLayerRootClass(ROOT_LAYER_OPEN, () => !!open.value)
      return () => h(Transition, {
        css: false,
        appear,
        onBeforeLeave: hooks.onBeforeLeave,
        onLeave: (_el: Element, done: () => void) => { leaves.push(done) },
        onAfterLeave: hooks.onAfterLeave,
        onLeaveCancelled: hooks.onLeaveCancelled
      }, () => (open.value ? h('div', { class: 'test-layer' }) : null))
    }
  })
  const w = mount(Layer, { attachTo: document.body, global: { stubs: { transition: false } } })
  mounted.push(w)
  return { w, finish: () => leaves.splice(0).forEach((done) => done()), node: () => document.querySelector('.test-layer') }
}

describe('useLayerRootClass', () => {
  it('holds the class from the open until the fade has ended and the node has left', async () => {
    const open = ref(false)
    const l = layer(open)
    expect(has()).toBe(false)
    open.value = true
    expect(has()).toBe(true)
    await nextTick()
    expect(l.node()).not.toBeNull()
    open.value = false
    await nextTick()
    await nextTick()
    // Mid-fade: the node is still in the page, and so is the class (the tab bar stays away)
    expect(l.node()).not.toBeNull()
    expect(has()).toBe(true)
    l.finish()
    expect(l.node()).toBeNull()
    expect(has()).toBe(false)
  })

  it('keeps the class when it is reopened mid-fade, and lets go after the next fade', async () => {
    const open = ref(true)
    const l = layer(open, true)
    expect(has()).toBe(true)
    open.value = false
    await nextTick()
    expect(has()).toBe(true)
    open.value = true
    await nextTick()
    await nextTick()
    expect(has()).toBe(true)
    l.finish() // the cancelled leave's done is a no-op
    expect(has()).toBe(true)
    open.value = false
    await nextTick()
    await nextTick()
    expect(has()).toBe(true)
    l.finish()
    expect(has()).toBe(false)
  })

  it('holds the class while either of two layers is still fading', async () => {
    const a = ref(true)
    const b = ref(true)
    const la = layer(a, true)
    const lb = layer(b, true)
    a.value = false
    await nextTick()
    b.value = false
    await nextTick()
    await nextTick()
    la.finish()
    expect(has()).toBe(true)
    lb.finish()
    expect(has()).toBe(false)
  })

  it('lets go after the render when the layer was opened and shut in one tick (nothing drawn, nothing to fade)', async () => {
    const open = ref(false)
    layer(open)
    open.value = true
    open.value = false
    expect(has()).toBe(true)
    await nextTick()
    await nextTick()
    expect(has()).toBe(false)
  })

  it('lets go at once when the layer unmounts mid-fade', async () => {
    const open = ref(true)
    const l = layer(open, true)
    open.value = false
    await nextTick()
    expect(has()).toBe(true)
    l.w.unmount()
    mounted.splice(mounted.indexOf(l.w), 1)
    expect(has()).toBe(false)
  })

  it('lets go once a fade with no duration has ended (a CSS transition the page does not draw)', async () => {
    const open = ref(true)
    const Layer = defineComponent({
      setup() {
        const hooks = useLayerRootClass(ROOT_LAYER_OPEN, () => !!open.value)
        return () => h(Transition, {
          name: 'none',
          appear: true,
          onBeforeLeave: hooks.onBeforeLeave,
          onAfterLeave: hooks.onAfterLeave,
          onLeaveCancelled: hooks.onLeaveCancelled
        }, () => (open.value ? h('div', { class: 'test-layer' }) : null))
      }
    })
    mounted.push(mount(Layer, { attachTo: document.body, global: { stubs: { transition: false } } }))
    expect(has()).toBe(true)
    open.value = false
    await nextTick()
    expect(has()).toBe(true) // the leave waits for the next frames even with nothing to play
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(document.querySelector('.test-layer')).toBeNull()
    expect(has()).toBe(false)
  })
})
