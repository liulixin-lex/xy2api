import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

import EmptyState from '../EmptyState.vue'

/* Round 11 D2 (批7d rule 9): an empty block is one line and, where there is one, one action; no picture tile. */
describe('EmptyState', () => {
  it('draws no icon tile or glyph unless the caller gives one', () => {
    const w = mount(EmptyState, { props: { title: 'Nothing yet' } })
    expect(w.find('svg').exists()).toBe(false)
    expect(w.find('.rounded-2xl').exists()).toBe(false)
    expect(w.find('.empty-state-glyph').exists()).toBe(false)
    expect(w.get('.empty-state-title').text()).toBe('Nothing yet')
    expect(w.find('.empty-state-description').exists()).toBe(false)
  })

  it('says the caller’s message (the error tables pass `message`), not a generic "No data"', () => {
    const w = mount(EmptyState, { props: { message: 'No failed requests in this range' } })
    expect(w.get('.empty-state-title').text()).toBe('No failed requests in this range')
    expect(mount(EmptyState).get('.empty-state-title').text()).toBe('common.noData')
  })

  it('keeps a caller’s own icon, small, and the one action', () => {
    const w = mount(EmptyState, {
      props: { title: 'No keys', actionText: 'Create' },
      slots: { icon: '<i class="own-icon"></i>' }
    })
    expect(w.find('.empty-state-glyph .own-icon').exists()).toBe(true)
    expect(w.findAll('.empty-state-action button')).toHaveLength(1)
  })
})
