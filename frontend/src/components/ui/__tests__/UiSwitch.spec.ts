import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

import UiSwitch from '../UiSwitch.vue'
import { springs } from '@/utils/interactionSpring'

const wrappers: VueWrapper[] = []

/** A switch bound like v-model. */
function vmodel(props: Record<string, unknown> = {}) {
  const w = mount(UiSwitch, {
    props: { modelValue: false, ...props, 'onUpdate:modelValue': (v: boolean) => w.setProps({ modelValue: v }) },
    attachTo: document.body
  })
  wrappers.push(w)
  return w
}

afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  delete document.documentElement.dataset.motion
  vi.restoreAllMocks()
})

describe('UiSwitch', () => {
  it('is a switch button carrying its state in aria-checked', () => {
    const w = vmodel({ ariaLabel: 'Auto refresh' })
    expect(w.element.tagName).toBe('BUTTON')
    expect(w.attributes('type')).toBe('button')
    expect(w.attributes('role')).toBe('switch')
    expect(w.attributes('aria-checked')).toBe('false')
    expect(w.attributes('aria-label')).toBe('Auto refresh')
  })

  it('toggles through v-model on click', async () => {
    const w = vmodel()
    await w.trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([[true]])
    expect(w.attributes('aria-checked')).toBe('true')
    await w.trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([[true], [false]])
    expect(w.attributes('aria-checked')).toBe('false')
  })

  it('a disabled switch does not change', async () => {
    const w = vmodel({ modelValue: true, disabled: true })
    expect(w.attributes('disabled')).toBeDefined()
    ;(w.element as HTMLButtonElement).click()
    // even a synthetic click that reaches the listener is ignored
    w.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(w.emitted('update:modelValue')).toBeUndefined()
    expect(w.attributes('aria-checked')).toBe('true')
  })

  it('renders its label and variants', () => {
    const w = vmodel({ label: 'Notify', tone: 'neutral', size: 'sm' })
    expect(w.get('.tgl__label').text()).toBe('Notify')
    expect(w.classes()).toEqual(expect.arrayContaining(['tgl', 'tgl--neutral', 'tgl--sm']))
    expect(vmodel().find('.tgl__label').exists()).toBe(false)
  })

  describe('knob spring', () => {
    type Track = { frames: Keyframe[]; timing: KeyframeAnimationOptions; anim: { currentTime: number; cancel: () => void; onfinish: null | (() => void) } }
    /** A switch with a 26px track and a 10px knob 2px in (12px of travel), recording the knob's WAAPI calls. */
    function rig(props: Record<string, unknown> = {}) {
      document.documentElement.dataset.motion = 'full'
      const w = vmodel(props)
      const knob = w.get('.tgl__knob').element as HTMLElement
      const track = w.get('.tgl__track').element as HTMLElement
      Object.defineProperty(track, 'clientWidth', { value: 26 })
      Object.defineProperty(knob, 'offsetWidth', { value: 10 })
      Object.defineProperty(knob, 'offsetLeft', { value: 2 })
      const tracks: Track[] = []
      knob.animate = ((frames: Keyframe[], timing: KeyframeAnimationOptions) => {
        const anim = { currentTime: 0, cancel: vi.fn(), onfinish: null }
        tracks.push({ frames, timing, anim })
        return anim
      }) as unknown as HTMLElement['animate']
      return { w, knob, tracks }
    }
    const xOf = (frame: Keyframe) => Number(/translateX\(([-\d.e]+)px\)/.exec(String(frame.transform))?.[1])
    const sOf = (frame: Keyframe) => Number(/scaleX\(([-\d.e]+)\)/.exec(String(frame.transform))?.[1])

    // Round 14 (the owner: "interactions can be a little elastic and fluid"): the knob crosses on the elastic spring,
    // a small visible bounce past the end (was the fast spring's ~2%)
    it('carries the knob across on the elastic spring after a change, from a click or from outside', async () => {
      const { w, tracks } = rig()
      await w.trigger('click')
      await nextTick()
      expect(tracks).toHaveLength(1)
      expect(xOf(tracks[0].frames[0])).toBe(0)
      expect(xOf(tracks[0].frames.at(-1)!)).toBe(12)
      expect(tracks[0].timing.duration).toBe(springs.elastic.duration)
      // An elastic bounce past the end: visible (≥ 6% of the travel), never a wobble (≤ 8%)
      const peak = Math.max(...tracks[0].frames.map(xOf))
      expect(peak).toBeGreaterThanOrEqual(12 * 1.06)
      expect(peak).toBeLessThanOrEqual(12 * 1.08)

      await w.setProps({ modelValue: false })
      await nextTick()
      expect(tracks).toHaveLength(2)
      expect(xOf(tracks[1].frames.at(-1)!)).toBe(0)
    })

    it('reverses mid-way from where the knob is, not from the far end', async () => {
      const { w, tracks } = rig()
      await w.trigger('click')
      await nextTick()
      tracks[0].anim.currentTime = 60
      await w.trigger('click')
      await nextTick()
      const at60 = xOf(tracks[1].frames[0])
      expect(at60).toBeGreaterThan(3)
      expect(at60).toBeLessThan(12.6)
      expect(xOf(tracks[1].frames.at(-1)!)).toBe(0)
    })

    it('stretches while held and springs back when let go without a change', async () => {
      const { w, knob, tracks } = rig()
      w.element.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
      expect(sOf(tracks[0].frames.at(-1)!)).toBe(1.25)
      expect(knob.style.transform).toBe('translateX(0px) scaleX(1.25)')
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
        cb(0)
        return 0
      })
      await w.trigger('pointerleave')
      expect(tracks).toHaveLength(2)
      expect(sOf(tracks[1].frames.at(-1)!)).toBe(1)
      expect(knob.style.transform).toBe('')
    })

    it('lands at once with reduced motion', async () => {
      const { w, knob, tracks } = rig()
      document.documentElement.dataset.motion = 'reduce'
      await w.trigger('click')
      await nextTick()
      expect(tracks).toHaveLength(0)
      expect(knob.style.transform).toBe('')
    })
  })
})
