import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import NumberRoll from '../NumberRoll.vue'
import { MAX_ROLLS, claimRoll, digitWidths } from '../numberRoll'

const wrappers: VueWrapper[] = []
const html = document.documentElement

function rect(width: number): DOMRect {
  return { width, height: 0, left: 0, right: width, top: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
}

/** Gives the measuring probe a layout: "1" is 6px wide, every other digit 10px. */
function stubDigitLayout() {
  return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const t = this.textContent ?? ''
    const probe = this.getAttribute('aria-hidden') === 'true' && /^\d$/.test(t) && !this.classList.length
    return rect(probe ? (t === '1' ? 6 : 10) : 0)
  })
}

function roll(props: Record<string, unknown>) {
  const w = mount(NumberRoll, { props: props as never, attachTo: document.body })
  wrappers.push(w)
  return w
}

const digitKeys = (w: VueWrapper) => w.findAll('[data-k]').map((d) => d.attributes('data-k'))

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  // Let the per-frame roll budget reset before the next test.
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete html.dataset.motion
  document.body.innerHTML = ''
})

describe('NumberRoll · rendering', () => {
  it('gives screen readers the full text once and hides the glyphs', () => {
    const w = roll({ value: 1234 })
    expect(w.get('.sr-only').text()).toBe('1,234')
    expect(w.get('.n').attributes('aria-hidden')).toBe('true')
    const digits = w.findAll('.digit')
    expect(digits).toHaveLength(4)
    expect(w.findAll('.roll__ch').map((c) => c.text())).toEqual([','])
    // each digit is a 0-9 strip shifted to its value
    const strip = digits[0].get('.digit__strip')
    expect(strip.findAll('span').map((s) => s.text())).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])
    expect(digits.map((d) => (d.get('.digit__strip').element as HTMLElement).style.getPropertyValue('--d'))).toEqual(['1', '2', '3', '4'])
  })

  it('sets "$" and the unit apart from the number', () => {
    const w = roll({ value: 1_500_000, kind: 'money' })
    expect(w.get('.sr-only').text()).toBe('$1.500M')
    expect(w.get('.u.pre').text()).toBe('$')
    expect(w.get('.u.pre').attributes('aria-hidden')).toBe('true')
    expect(w.get('.u.post').text()).toBe('M')
    expect(w.findAll('.digit')).toHaveLength(4)
  })

  it('no value reads "—" without digits or units', () => {
    const w = roll({ value: null })
    expect(w.get('.sr-only').text()).toBe('—')
    expect(w.findAll('.digit')).toHaveLength(0)
    expect(w.get('.roll__ch').text()).toBe('—')
    expect(w.find('.u').exists()).toBe(false)
  })

  it('takes a custom split', () => {
    const w = roll({ value: 42, format: (v: number) => ({ pre: '', num: String(v), post: '%' }) })
    expect(w.get('.sr-only').text()).toBe('42%')
    expect(w.get('.u.post').text()).toBe('%')
  })
})

describe('NumberRoll · digits keyed from the right', () => {
  it('keys each glyph by the shape and its place from the right', () => {
    const w = roll({ value: 1234 })
    expect(digitKeys(w)).toEqual(['0,000:5', '0,000:4', '0,000:3', '0,000:2', '0,000:1'])
  })

  it('keeps the same elements while the shape holds, so their strips can roll', async () => {
    const w = roll({ value: 1234 })
    const last = w.get('[data-k="0,000:1"]').element
    await w.setProps({ value: 5678 })
    const now = w.get('[data-k="0,000:1"]').element
    expect(now).toBe(last)
    expect((now.querySelector('.digit__strip') as HTMLElement).style.getPropertyValue('--d')).toBe('8')
  })

  it('new shape, new keys', async () => {
    const w = roll({ value: 999 })
    await w.setProps({ value: 1000 })
    expect(digitKeys(w)).toEqual(['0,000:5', '0,000:4', '0,000:3', '0,000:2', '0,000:1'])
  })
})

describe('NumberRoll · per-digit width', () => {
  // Round 17: in em of the figure's size (here jsdom's 16px), so a band that steps its figures down narrows the digits too.
  it('sets each digit to its own advance width, so a "1" leaves no gap', async () => {
    stubDigitLayout()
    const w = roll({ value: 101 })
    await nextTick()
    const widths = w.findAll('.digit').map((d) => (d.element as HTMLElement).style.width)
    expect(widths).toEqual(['0.375em', '0.625em', '0.375em'])
  })

  // Round 17: a six-cell band at 1440 stepped its figures to 76% while each digit kept its full-size px width (spaced
  // out); at 1024 the band reached its floor and still cut them.
  it('keeps the widths relative to the figure, so a smaller size (KpiBand fit) draws narrower digits', async () => {
    stubDigitLayout()
    const host = document.createElement('div')
    host.style.fontSize = '40px'
    document.body.appendChild(host)
    const w = mount(NumberRoll, { props: { value: 101 } as never, attachTo: host })
    wrappers.push(w)
    await nextTick()
    // measured 6px / 10px at 40px: 0.15em / 0.25em, whatever size the band later sets
    expect(w.findAll('.digit').map((d) => (d.element as HTMLElement).style.width)).toEqual(['0.15em', '0.25em', '0.15em'])
  })

  it('leaves widths alone when nothing can be measured', async () => {
    const w = roll({ value: 101 })
    await nextTick()
    expect(w.findAll('.digit').every((d) => (d.element as HTMLElement).style.width === '')).toBe(true)
  })
})

describe('NumberRoll · rolling', () => {
  it('starts instant and rolls an automatic refresh of the same shape', async () => {
    const w = roll({ value: 1234, roll: true })
    expect(w.classes()).toContain('roll--instant')
    await w.setProps({ value: 1299 })
    expect(w.classes()).not.toContain('roll--instant')
  })

  it('changes in place without roll', async () => {
    const w = roll({ value: 1234 })
    await w.setProps({ value: 1299 })
    expect(w.classes()).toContain('roll--instant')
  })

  it('changes in place when the shape changes or the value goes away', async () => {
    const w = roll({ value: 999, roll: true })
    await w.setProps({ value: 1000 })
    expect(w.classes()).toContain('roll--instant')
    await w.setProps({ value: null })
    expect(w.classes()).toContain('roll--instant')
  })

  it('does not roll with reduced motion', async () => {
    html.dataset.motion = 'reduce'
    const w = roll({ value: 1234, roll: true })
    await w.setProps({ value: 1299 })
    expect(w.classes()).toContain('roll--instant')
  })

  it(`rolls at most ${MAX_ROLLS} figures per frame; the rest change in place`, async () => {
    const value = ref(100)
    const Band = defineComponent({
      setup: () => () => h('div', Array.from({ length: MAX_ROLLS + 1 }, () => h(NumberRoll, { value: value.value, roll: true })))
    })
    const w = mount(Band, { attachTo: document.body })
    wrappers.push(w)
    const instant = () => w.findAll('.roll').map((r) => r.classes().includes('roll--instant'))

    value.value = 200
    await nextTick()
    await nextTick()
    expect(instant()).toEqual([false, false, false, false, true])

    // next frame: the budget is back
    vi.advanceTimersToNextFrame()
    value.value = 300
    await nextTick()
    await nextTick()
    expect(instant().filter((i) => !i)).toHaveLength(MAX_ROLLS)
  })
})

describe('claimRoll', () => {
  it(`grants ${MAX_ROLLS} rolls per frame`, () => {
    const granted = Array.from({ length: MAX_ROLLS + 2 }, () => claimRoll())
    expect(granted).toEqual([true, true, true, true, false, false])
    vi.advanceTimersToNextFrame()
    expect(claimRoll()).toBe(true)
  })

  it('resets on a 16ms timer without requestAnimationFrame', () => {
    vi.stubGlobal('requestAnimationFrame', undefined)
    for (let i = 0; i < MAX_ROLLS; i++) claimRoll()
    expect(claimRoll()).toBe(false)
    vi.advanceTimersByTime(16)
    expect(claimRoll()).toBe(true)
  })
})

describe('digitWidths', () => {
  function host(font: string) {
    const el = document.body.appendChild(document.createElement('span'))
    el.style.fontFamily = font
    return el
  }

  it('is null without layout, and removes its probe', () => {
    const el = host('NoLayout')
    expect(digitWidths(el)).toBeNull()
    expect(el.children).toHaveLength(0)
  })

  it('measures 0-9 in the element\'s font', () => {
    stubDigitLayout()
    const el = host('Measured')
    expect(digitWidths(el)).toEqual([10, 6, 10, 10, 10, 10, 10, 10, 10, 10])
    expect(el.children).toHaveLength(0)
  })

  it('caches per font only once the web fonts have loaded', () => {
    const measure = stubDigitLayout()
    Object.defineProperty(document, 'fonts', { configurable: true, value: { status: 'loading', ready: new Promise(() => {}) } })
    try {
      const el = host('Cached')
      digitWidths(el)
      digitWidths(el)
      expect(measure).toHaveBeenCalledTimes(20)

      ;(document as unknown as { fonts: { status: string } }).fonts.status = 'loaded'
      digitWidths(el)
      measure.mockClear()
      expect(digitWidths(el)).toEqual([10, 6, 10, 10, 10, 10, 10, 10, 10, 10])
      expect(measure).not.toHaveBeenCalled()
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts
    }
  })
})
