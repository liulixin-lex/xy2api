import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import UiSheetGrab from '../UiSheetGrab.vue'
import { shouldCloseSheet } from '@/components/layout/phoneShell'

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key })
}))

function pointer(el: Element, type: string, y: number) {
  const e = new MouseEvent(type, { bubbles: true, clientY: y, button: 0 }) as MouseEvent & { pointerId: number }
  Object.defineProperty(e, 'pointerId', { value: 1 })
  el.dispatchEvent(e)
}

afterEach(() => {
  document.body.innerHTML = ''
})

async function setup() {
  const sheet = document.createElement('div')
  Object.defineProperty(sheet, 'offsetHeight', { value: 400 })
  document.body.appendChild(sheet)
  const w = mount(UiSheetGrab, { props: { sheet }, attachTo: sheet })
  await flushPromises()
  return { sheet, w, grab: w.get('.m-grab').element }
}

describe('the sheet grab', () => {
  it('is a button: a tap closes the sheet', async () => {
    const { w } = await setup()
    expect(w.get('.m-grab').element.tagName).toBe('BUTTON')
    await w.get('.m-grab').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('pulled down the sheet follows the finger; let go past a quarter of its height it closes', async () => {
    const { sheet, w, grab } = await setup()
    pointer(grab, 'pointerdown', 100)
    pointer(grab, 'pointermove', 160)
    expect(sheet.style.transform).toBe('translateY(60px)')
    expect(sheet.classList.contains('is-dragging')).toBe(true)
    pointer(grab, 'pointermove', 220)
    pointer(grab, 'pointerup', 220)
    expect(sheet.style.transform).toBe('')
    expect(w.emitted('close')).toHaveLength(1)
    // the click after a drag is not a tap
    await w.get('.m-grab').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('a short slow pull springs back and leaves the sheet open', async () => {
    const { sheet, w, grab } = await setup()
    const now = vi.spyOn(performance, 'now')
    now.mockReturnValue(0)
    pointer(grab, 'pointerdown', 100)
    pointer(grab, 'pointermove', 140)
    now.mockReturnValue(1000)
    pointer(grab, 'pointerup', 140)
    expect(sheet.style.transform).toBe('')
    expect(w.emitted('close')).toBeUndefined()
    now.mockRestore()
  })

  it('does nothing while disabled', async () => {
    const sheet = document.createElement('div')
    document.body.appendChild(sheet)
    const w = mount(UiSheetGrab, { props: { sheet, enabled: false }, attachTo: sheet })
    await flushPromises()
    pointer(w.get('.m-grab').element, 'pointerdown', 0)
    pointer(w.get('.m-grab').element, 'pointermove', 300)
    expect(sheet.style.transform).toBe('')
  })
})

describe('shouldCloseSheet', () => {
  it('closes past a quarter of the height, or on a flick faster than 0.4px/ms', () => {
    expect(shouldCloseSheet(101, 1000, 400)).toBe(true)
    expect(shouldCloseSheet(99, 1000, 400)).toBe(false)
    expect(shouldCloseSheet(40, 50, 400)).toBe(true)
    expect(shouldCloseSheet(20, 10, 400)).toBe(false)
    expect(shouldCloseSheet(0, 10, 400)).toBe(false)
  })
})
