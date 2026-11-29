import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import BaseDialog from '../BaseDialog.vue'
import ConfirmDialog from '../ConfirmDialog.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

/** A phone: the desktop's min-width query answers no (the shell's own test convention). */
const phone = () =>
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({ matches: !/max-width:\s*820px/.test(query), media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() }) as unknown as MediaQueryList)
const panel = () => document.querySelector('.modal-content')!.classList

describe('dialog height on a phone (3H review fixes)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    document.body.classList.remove('modal-open')
  })

  it('3H-1 #21 a narrow form (the subscription adjust) is a full-height sheet', async () => {
    phone()
    mount(BaseDialog, { attachTo: document.body, props: { show: true, title: 'Adjust', width: 'narrow' }, slots: { default: '<form><input type="number" /></form>' } })
    await nextTick()
    expect(panel().contains('modal-content--full')).toBe(true)
  })

  it('3H-1 #21 a confirmation says it keeps its content height, whatever its width', async () => {
    phone()
    mount(ConfirmDialog, { attachTo: document.body, props: { show: true, title: 'Delete?', message: 'Sure?' } })
    await nextTick()
    expect(panel().contains('modal-content--sheet')).toBe(true)
    expect(panel().contains('modal-content--full')).toBe(false)
  })
})
