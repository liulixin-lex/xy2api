/**
 * Round 18 (G6): the help bubble is placed in viewport coordinates (it is fixed; until round 18 it took the document's,
 * so a scrolled page put it the scroll's height below its icon), above its icon when it fits, below when it does not,
 * on the side with more room with its text scrolling when it fits neither, and shifted to stay 8px inside the viewport
 * with its arrow on the icon.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import HelpTooltip from '@/components/common/HelpTooltip.vue'

const box = (left: number, top: number, width: number, height: number) => () =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect

async function open(anchor: { left: number; top: number }, size: { width: number; height: number }, view = { width: 1280, height: 800 }) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: view.width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: view.height })
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 900 })
  const wrapper = mount(HelpTooltip, { attachTo: document.body, props: { content: 'details' } })
  const trigger = wrapper.get('.group')
  trigger.element.getBoundingClientRect = box(anchor.left, anchor.top, 16, 16)
  const tip = document.body.querySelector<HTMLElement>('[role="tooltip"]')!
  Object.defineProperty(tip, 'offsetWidth', { configurable: true, get: () => size.width })
  Object.defineProperty(tip, 'offsetHeight', { configurable: true, get: () => size.height })
  await trigger.trigger('mouseenter')
  await nextTick()
  await nextTick()
  const body = tip.querySelector<HTMLElement>('[data-test="help-tip-body"]')!
  return { wrapper, tip, body }
}

describe('HelpTooltip placement (round 18)', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('sits above its icon in viewport coordinates, whatever the page scroll', async () => {
    const { tip, body } = await open({ left: 600, top: 400 }, { width: 256, height: 80 })
    // centre 608 − 128; above: 400 − 8 − 80
    expect(tip.style.left).toBe('480px')
    expect(tip.style.top).toBe('312px')
    expect(tip.dataset.placement).toBe('top')
    expect(body.style.maxHeight).toBe('')
  })

  it('flips below its icon near the top of the viewport (under the floating bar)', async () => {
    const { tip } = await open({ left: 600, top: 40 }, { width: 256, height: 80 })
    expect(tip.dataset.placement).toBe('bottom')
    expect(tip.style.top).toBe(`${40 + 16 + 8}px`)
  })

  it('shifts inside the viewport at its edges, its arrow still on the icon', async () => {
    const right = await open({ left: 1260, top: 400 }, { width: 256, height: 80 })
    expect(right.tip.style.left).toBe(`${1280 - 256 - 8}px`)
    const arrow = right.tip.querySelector<HTMLElement>('.rotate-45')!
    // the icon's centre (1268) less the bubble's left (1016), within 12px of the bubble's own edge
    expect(arrow.style.left).toBe(`${256 - 12}px`)
    right.wrapper.unmount()
    document.body.innerHTML = ''
    const left = await open({ left: 2, top: 400 }, { width: 256, height: 80 })
    expect(left.tip.style.left).toBe('8px')
    expect(left.tip.querySelector<HTMLElement>('.rotate-45')!.style.left).toBe('12px')
  })

  it('takes the side with more room when it fits neither, its text scrolling inside the room', async () => {
    const { tip, body } = await open({ left: 600, top: 300 }, { width: 256, height: 900 })
    // above: 300 − 16 = 284; below: 800 − 316 − 16 = 468 → below, capped to 468px
    expect(tip.dataset.placement).toBe('bottom')
    expect(body.style.maxHeight).toBe('468px')
    expect(body.classList.contains('overflow-y-auto')).toBe(true)
  })
})
