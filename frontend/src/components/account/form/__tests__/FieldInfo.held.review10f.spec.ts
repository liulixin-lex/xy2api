/**
 * Review 10 #3: the collaboration consent behind its ⓘ went away four seconds after a tap (412×915), and on a 568×320
 * landscape phone its last line was cut with nothing to scroll. A long description pressed open is held: no time limit,
 * a second press, a press or focus elsewhere or Escape puts it away (Escape alone, not the dialog it sits in), it scrolls
 * inside, it stays clear of its ⓘ, and focus ends on the ⓘ. A short one keeps the tapped tip's four seconds.
 */
import { defineComponent, h, ref } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

import FieldInfo from '../FieldInfo.vue'
import { collaborationPlaintextInfo } from '../fieldInfoText'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { isLongTip, LONG_TIP_CHARS } from '@/utils/tip'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

/** The consent as it reads in Chinese: 189 characters over five lines. */
const CONSENT = collaborationPlaintextInfo((key) => ({
  'admin.accounts.openai.collaborationPlaintextDesc': '开启后，协作消息以明文转发给上游，便于上游按原文处理多智能体之间的消息；关闭时按网关默认方式处理。'.repeat(2),
  'admin.resilience.settings.collab.consent.visible': '上游与其运营方可以看到协作消息的原文。',
  'admin.resilience.settings.collab.consent.moderation': '上游可能据此做内容审核，账号可能因此受限。',
  'admin.resilience.settings.collab.consent.permanent': '已转发的内容无法撤回。'
})[key] ?? key)

const tip = () => document.getElementById('sq-tip')!
const shown = () => !!document.getElementById('sq-tip') && !tip().hidden

/** A finger's tap: the pointer's kind is seen in the capture phase (utils/tip.ts), then the click. */
function tap(el: Element, pointerType = 'touch') {
  el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType }))
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
}

function mountInfo(text = CONSENT) {
  const w = mount(FieldInfo, { props: { text }, attachTo: document.body })
  return { w, button: w.get('button[data-testid="afd-info"]').element as HTMLButtonElement }
}

describe('a long ⓘ description is held open (review 10 #3)', () => {
  it('counts the consent as long, and a one-line note as short', () => {
    expect(CONSENT.length).toBeGreaterThan(LONG_TIP_CHARS)
    expect(isLongTip(CONSENT)).toBe(true)
    expect(isLongTip('一句短说明')).toBe(false)
    expect(isLongTip('a\nb')).toBe(true)
    expect(isLongTip({ title: 'card' })).toBe(false)
  })

  it('a tap keeps it past the four seconds a tapped tip has, until the ⓘ is tapped again; focus stays on the ⓘ', () => {
    vi.useFakeTimers()
    const { button } = mountInfo()
    tap(button)
    expect(shown()).toBe(true)
    expect(tip().textContent).toBe(CONSENT)
    expect(tip().classList.contains('sq-tip--held')).toBe(true)
    // the browser's mouse events after a tap, and the time a tapped tip had
    button.dispatchEvent(new Event('mouseleave'))
    vi.advanceTimersByTime(60_000)
    expect(shown()).toBe(true)
    tap(button)
    expect(shown()).toBe(false)
    expect(tip().classList.contains('sq-tip--held')).toBe(false)
    expect(document.activeElement).toBe(button)
  })

  it('a press inside it (scrolling, selecting) keeps it, a press elsewhere puts it away', () => {
    const { button } = mountInfo()
    tap(button)
    tip().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
    tip().dispatchEvent(new Event('scroll'))
    // a press inside the tip takes focus off the ⓘ: the tip stays
    button.focus()
    button.blur()
    expect(shown()).toBe(true)
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
    expect(shown()).toBe(false)
  })

  it('round 19: a held tip follows the page and closes when focus moves on', () => {
    vi.useFakeTimers()
    const other = document.createElement('input')
    document.body.appendChild(other)
    const { button } = mountInfo()
    tap(button)
    window.dispatchEvent(new Event('scroll'))
    vi.advanceTimersToNextFrame()
    expect(shown()).toBe(true)
    other.focus()
    expect(shown()).toBe(false)
  })

  it('Escape closes it alone, not the dialog it sits in, and gives focus back to the ⓘ', () => {
    const onEscape = vi.fn()
    const Dialog = defineComponent({
      setup() {
        const root = ref<HTMLElement | null>(null)
        useOverlayLayer(() => true, { root, modal: false, onEscape })
        return () => h('div', { ref: root }, [h(FieldInfo, { text: CONSENT })])
      }
    })
    const w = mount(Dialog, { attachTo: document.body })
    const button = w.get('button[data-testid="afd-info"]').element as HTMLButtonElement
    tap(button)
    // a press in the tip moved focus to the body
    ;(document.activeElement as HTMLElement | null)?.blur()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(shown()).toBe(false)
    expect(onEscape).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button)
    // the focus given back shows nothing
    vi.useFakeTimers()
    vi.advanceTimersByTime(1000)
    expect(shown()).toBe(false)
    // with the tip away, Escape is the dialog's again
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(onEscape).toHaveBeenCalledTimes(1)
  })

  it('opened from the keyboard, the arrow and page keys scroll it while focus stays on the ⓘ', () => {
    const { button } = mountInfo()
    button.focus()
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }))
    expect(tip().classList.contains('sq-tip--held')).toBe(true)
    vi.spyOn(tip(), 'scrollHeight', 'get').mockReturnValue(600)
    vi.spyOn(tip(), 'clientHeight', 'get').mockReturnValue(304)
    const key = (k: string) => {
      const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })
      button.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(key('ArrowDown')).toBe(true)
    expect(tip().scrollTop).toBe(40)
    key('End')
    expect(tip().scrollTop).toBe(296)
    key('Home')
    expect(tip().scrollTop).toBe(0)
    expect(document.activeElement).toBe(button)
    expect(shown()).toBe(true)
  })

  it('on a 568×320 landscape screen it fits neither above nor below: it goes beside the ⓘ, at the screen\'s height less 8px each side', () => {
    vi.stubGlobal('innerWidth', 568)
    vi.stubGlobal('innerHeight', 320)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(320)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(304)
    const { button } = mountInfo()
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({ top: 150, bottom: 166, left: 120, right: 136, width: 16, height: 16 } as DOMRect)
    tap(button)
    expect(tip().style.getPropertyValue('--tip-room-h')).toBe('304px')
    expect(tip().style.left).toBe('142px')
    expect(tip().style.top).toBe('8px')
  })

  it('with the ⓘ in the middle of that screen, it narrows to the wider side\'s room and still leaves the ⓘ uncovered', () => {
    vi.stubGlobal('innerWidth', 568)
    vi.stubGlobal('innerHeight', 320)
    // the browser sizes the tip to the room it is given, 320px at most
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return Math.min(320, Number.parseFloat(this.style.getPropertyValue('--tip-room-w')) || 320)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(304)
    const { button } = mountInfo()
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({ top: 150, bottom: 166, left: 238, right: 254, width: 16, height: 16 } as DOMRect)
    tap(button)
    // right of the ⓘ: 568 - 8 - (254 + 6) = 300px
    expect(tip().style.getPropertyValue('--tip-room-w')).toBe('300px')
    expect(tip().style.left).toBe('260px')
    expect(tip().style.top).toBe('8px')
  })

  it('a short one keeps the tapped tip\'s four seconds', () => {
    vi.useFakeTimers()
    const { button } = mountInfo('一句短说明')
    tap(button)
    expect(shown()).toBe(true)
    expect(tip().classList.contains('sq-tip--held')).toBe(false)
    vi.advanceTimersByTime(4000)
    expect(shown()).toBe(false)
  })
})
