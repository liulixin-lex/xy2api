import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { usePaperScroll } from '../usePaperScroll'

/** A scroll box whose content is `content` px wide in a box of `box` px. */
const scrollBox = (box: number, content: number) => {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => box })
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => Math.max(box, content) })
  return el
}

const host = (box: HTMLElement, desktop = true) => {
  let api!: ReturnType<typeof usePaperScroll>
  const area = ref<HTMLElement | null>(document.createElement('div'))
  const wrapper = mount(defineComponent({
    setup() {
      api = usePaperScroll({ area, scrollBox: () => box, desktop: ref(desktop) })
      return () => h('div')
    }
  }))
  return { wrapper, api: () => api }
}
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

describe('usePaperScroll', () => {
  it('lets the page scroll while the table fits its paper, and keeps the region once it overflows', async () => {
    const box = scrollBox(1200, 1100)
    const { wrapper, api } = host(box)
    await nextTick()
    await frame()
    expect(api().pageScroll.value).toBe(true)
    expect(api().layoutClass.value).toMatchObject({ 'pl-page': true })

    Object.defineProperty(box, 'scrollWidth', { configurable: true, get: () => 1300 })
    api().remeasure()
    await frame()
    expect(api().pageScroll.value).toBe(false)
    wrapper.unmount()
  })

  it('never lets the page scroll below 1024px', async () => {
    const { wrapper, api } = host(scrollBox(900, 600), false)
    await frame()
    expect(api().pageScroll.value).toBe(false)
    wrapper.unmount()
  })

  it("brings the list's head under the bar in the page mode, or scrolls the region to its top", async () => {
    const { wrapper, api } = host(scrollBox(1200, 1100))
    await frame()
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -200, 800, 500))
    const regionTop = vi.fn()
    api().scrollToList(regionTop)
    expect(scrollBy).toHaveBeenCalledWith({ top: -268, behavior: 'auto' })
    expect(regionTop).not.toHaveBeenCalled()
    rect.mockRestore()
    scrollBy.mockRestore()
    wrapper.unmount()
  })
})
