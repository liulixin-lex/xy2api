import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import BaseDialog from '../BaseDialog.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

/** phone: the desktop's min-width query answers no (the shell's own test convention) */
function viewport(phone: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: phone ? !/max-width:\s*820px/.test(query) : true,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }) as unknown as MediaQueryList)
}

const panel = async (props: Record<string, unknown>) => {
  mount(BaseDialog, { attachTo: document.body, props: { show: true, title: 'Dialog', ...props } })
  await nextTick()
  return document.querySelector('.modal-content')!.classList
}

// Batch 3 page guide §4 (3F, 3H): on a phone a form dialog is a full-height bottom sheet with its actions at the
// screen's foot, whatever its desktop width; a confirmation (said by `contentHeight`) and a sheet placed as one
// (filters, column settings) keep their content's height.
describe('BaseDialog on a phone', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    document.body.classList.remove('modal-open')
  })

  it('is a full-height sheet for a form, any width (a narrow form too)', async () => {
    viewport(true)
    for (const width of ['narrow', 'normal', 'wide', 'extra-wide']) {
      const classes = await panel({ width })
      expect([...classes]).toEqual(expect.arrayContaining(['modal-content--sheet', 'modal-content--full']))
      document.body.innerHTML = ''
    }
  })

  it('keeps a confirmation (contentHeight) and a placed sheet at their content height', async () => {
    viewport(true)
    expect((await panel({ width: 'narrow', contentHeight: true })).contains('modal-content--full')).toBe(false)
    document.body.innerHTML = ''
    const sheet = await panel({ placement: 'sheet' })
    expect(sheet.contains('modal-content--sheet')).toBe(true)
    expect(sheet.contains('modal-content--full')).toBe(false)
  })

  it('is never full height on the desktop', async () => {
    viewport(false)
    const classes = await panel({ width: 'wide' })
    expect(classes.contains('modal-content--sheet')).toBe(false)
    expect(classes.contains('modal-content--full')).toBe(false)
  })
})
