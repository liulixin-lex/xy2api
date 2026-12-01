import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import UiSegmented from '../UiSegmented.vue'
import { springs } from '@/utils/interactionSpring'
import type { SegmentedOption } from '../types'

const OPTIONS: SegmentedOption[] = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week', title: 'Last 7 days' },
  { value: 'month', label: 'Month', disabled: true },
  { value: 'year', label: 'Year' }
]

const wrappers: VueWrapper[] = []
const html = document.documentElement

function seg(props: Record<string, unknown> = {}) {
  const w = mount(UiSegmented, {
    props: {
      modelValue: 'day',
      options: OPTIONS,
      ...props,
      'onUpdate:modelValue': (v: unknown) => w.setProps({ modelValue: v } as never)
    } as never,
    attachTo: document.body
  })
  wrappers.push(w)
  return w
}

const radios = (w: VueWrapper) => w.findAll('[role="radio"]')
const checked = (w: VueWrapper) => radios(w).map((r) => r.attributes('aria-checked'))

/** Lays the options out 60px apart, each 50px wide (jsdom has no layout). */
function stubLayout() {
  const index = (el: HTMLElement) => Array.from(el.parentElement?.querySelectorAll('.seg__opt') ?? []).indexOf(el)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('seg__opt') ? 50 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('seg__opt') ? index(this) * 60 : 0
  })
}

afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  vi.restoreAllMocks()
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate
  delete html.dataset.motion
  document.body.innerHTML = ''
})

/** The next animation frame (the thumb is measured there) */
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

describe('UiSegmented · rendering', () => {
  it('is a radiogroup of its options with a roving tab stop', () => {
    const w = seg({ ariaLabel: 'Range' })
    expect(w.attributes('role')).toBe('radiogroup')
    expect(w.attributes('aria-label')).toBe('Range')
    expect(radios(w).map((r) => r.text())).toEqual(['Day', 'Week', 'Month', 'Year'])
    expect(checked(w)).toEqual(['true', 'false', 'false', 'false'])
    expect(radios(w).map((r) => r.attributes('tabindex'))).toEqual(['0', '-1', '-1', '-1'])
    expect(radios(w)[1].attributes('title')).toBe('Last 7 days')
    expect(radios(w)[2].attributes('aria-disabled')).toBe('true')
    expect(radios(w)[0].attributes('aria-disabled')).toBeUndefined()
  })

  it('has an aria-hidden thumb, hidden while nothing is laid out', async () => {
    const w = seg()
    await frame()
    const thumb = w.get('.seg__thumb')
    expect(thumb.attributes('aria-hidden')).toBe('true')
    expect((thumb.element as HTMLElement).style.opacity).toBe('0')
  })
})

describe('UiSegmented · choosing', () => {
  it('a click on another option selects it', async () => {
    const w = seg()
    await radios(w)[1].trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([['week']])
    expect(checked(w)).toEqual(['false', 'true', 'false', 'false'])
  })

  it('a click on the chosen option emits nothing', async () => {
    const w = seg()
    await radios(w)[0].trigger('click')
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  it('a disabled option is not selected; the click is reported as "disabled"', async () => {
    const w = seg()
    await radios(w)[2].trigger('click')
    expect(w.emitted('update:modelValue')).toBeUndefined()
    expect(w.emitted('disabled')).toEqual([['month']])
    expect(checked(w)[0]).toBe('true')
  })

  it('keeps numeric values numeric', async () => {
    const w = seg({ modelValue: 7, options: [{ value: 7, label: '7d' }, { value: 30, label: '30d' }] })
    await radios(w)[1].trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([[30]])
  })
})

describe('UiSegmented · keyboard', () => {
  it('ArrowRight moves to the next live option, skipping disabled ones, and wraps', async () => {
    const w = seg({ modelValue: 'week' })
    await w.trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('update:modelValue')?.slice(-1)[0]).toEqual(['year'])
    await w.trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('update:modelValue')?.slice(-1)[0]).toEqual(['day'])
  })

  it('ArrowLeft wraps from the first to the last and moves focus there', async () => {
    const w = seg()
    ;(radios(w)[0].element as HTMLElement).focus()
    await w.trigger('keydown', { key: 'ArrowLeft' })
    await nextTick()
    expect(w.emitted('update:modelValue')).toEqual([['year']])
    expect(document.activeElement).toBe(radios(w)[3].element)
  })

  it('prevents the page from scrolling on arrows, ignores other keys', async () => {
    const w = seg()
    const arrow = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true, bubbles: true })
    w.element.dispatchEvent(arrow)
    expect(arrow.defaultPrevented).toBe(true)
    await w.trigger('keydown', { key: 'ArrowDown' })
    await w.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('update:modelValue')).toHaveLength(1)
  })

  it('does nothing when every option is disabled', async () => {
    const w = seg({ modelValue: 'a', options: [{ value: 'a', label: 'A', disabled: true }, { value: 'b', label: 'B', disabled: true }] })
    await w.trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })
})

describe('UiSegmented · thumb', () => {
  it('sits under the chosen option and follows it', async () => {
    stubLayout()
    const w = seg()
    const thumb = w.get('.seg__thumb').element as HTMLElement
    // mounted: placed in the next frame, never by the mount itself
    expect(thumb.style.opacity).toBe('')
    await frame()
    expect(thumb.style.opacity).toBe('1')
    expect(thumb.style.width).toBe('50px')
    expect(thumb.style.transform).toBe('translateX(0px)')

    await radios(w)[3].trigger('click')
    await nextTick()
    // measured in the next frame, with that frame's layout
    expect(thumb.style.transform).toBe('translateX(0px)')
    await frame()
    expect(thumb.style.transform).toBe('translateX(180px)')
  })

  // Round 14 (the owner: "interactions can be a little elastic and fluid"): the thumb slides on the elastic spring
  it('slides from the old place (FLIP) on the elastic spring when motion is on, jumps when it is reduced', async () => {
    stubLayout()
    const animate = vi.fn((..._args: unknown[]) => ({ cancel: vi.fn() }) as unknown as Animation)
    ;(HTMLElement.prototype as Partial<HTMLElement>).animate = animate
    html.dataset.motion = 'full'
    const w = seg()
    await frame()
    await radios(w)[1].trigger('click')
    await frame()
    expect(animate).toHaveBeenCalledTimes(1)
    const [frames, timing] = animate.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions]
    expect(frames[0].transform).toBe('translateX(0px) scaleX(1)')
    expect(frames.at(-1)?.transform).toBe('translateX(60px) scaleX(1)')
    expect(timing.duration).toBe(springs.elastic.duration)
    // it swings a little past the new place before it settles there
    const xs = frames.map((f) => Number(/translateX\(([-\d.e]+)px\)/.exec(String(f.transform))?.[1]))
    expect(Math.max(...xs)).toBeGreaterThan(60 * 1.05)
    expect(Math.max(...xs)).toBeLessThanOrEqual(60 * 1.08)

    html.dataset.motion = 'reduce'
    await radios(w)[0].trigger('click')
    await frame()
    expect(animate).toHaveBeenCalledTimes(1)
    expect((w.get('.seg__thumb').element as HTMLElement).style.transform).toBe('translateX(0px)')
  })
})

describe('UiSegmented · no choice yet', () => {
  it('the first enabled option takes Tab, and the arrows start from the ends', async () => {
    const w = seg({ modelValue: 'none' })
    expect(radios(w).map((r) => r.attributes('tabindex'))).toEqual(['0', '-1', '-1', '-1'])
    radios(w)[0].element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    expect(w.emitted('update:modelValue')?.slice(-1)[0]).toEqual(['year'])
    await w.setProps({ modelValue: 'none' } as never)
    radios(w)[0].element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    expect(w.emitted('update:modelValue')?.slice(-1)[0]).toEqual(['day'])
  })
})
