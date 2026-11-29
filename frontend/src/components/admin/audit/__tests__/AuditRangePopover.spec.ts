import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))

import AuditRangePopover from '../AuditRangePopover.vue'

const stubs = {
  UiPopover: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
  UiButton: { props: ['label', 'type'], template: '<button :type="type || \'button\'">{{ label }}</button>' }
}
const mountIt = (start = '', end = '') => mount(AuditRangePopover, { props: { open: true, anchor: null, start, end }, global: { stubs } })

describe('AuditRangePopover', () => {
  // The popover's fields are laid out (jsdom lays nothing out): a bad window is told under its field (useFormIssues).
  beforeEach(() => vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList))
  afterEach(() => vi.restoreAllMocks())

  it('opens on the window in force and hands it back on apply', async () => {
    const wrapper = mountIt('2026-11-01T08:00', '2026-11-20T18:30')
    expect((wrapper.get('[data-test="audit-range-start"]').element as HTMLInputElement).value).toBe('2026-11-01T08:00')
    await wrapper.get('[data-test="audit-range-end"]').setValue('2026-11-28T18:30')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('apply')).toEqual([['2026-11-01T08:00', '2026-11-28T18:30']])
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('keeps a reversed or empty window open with the reason, and has no 30-day bound', async () => {
    const wrapper = mountIt()
    expect((wrapper.get('[data-test="audit-range-start"]').element as HTMLInputElement).value).not.toBe('')
    await wrapper.get('[data-test="audit-range-start"]').setValue('2026-11-28T10:00')
    await wrapper.get('[data-test="audit-range-end"]').setValue('2026-11-28T09:00')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[data-field="end"] [role="alert"]').text()).toBe('admin.auditDesk.custom.order')
    expect(wrapper.get('[data-test="audit-range-end"]').attributes('aria-invalid')).toBe('true')
    await wrapper.get('[data-test="audit-range-end"]').setValue('')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[data-field="end"] [role="alert"]').text()).toBe('admin.auditDesk.custom.fill')
    expect(wrapper.emitted('apply')).toBeUndefined()
    await wrapper.get('[data-test="audit-range-start"]').setValue('2025-01-01T00:00')
    await wrapper.get('[data-test="audit-range-end"]').setValue('2026-11-28T00:00')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('apply')).toEqual([['2025-01-01T00:00', '2026-11-28T00:00']])
  })
})
