import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string, values?: Record<string, unknown>) => (values ? `${key}:${JSON.stringify(values)}` : key) })
}))

import UiBulkBar from '../UiBulkBar.vue'

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
})

function bar(props: { count: number; floating?: boolean }, slots: Record<string, string> = {}) {
  const w = mount(UiBulkBar, { props, slots })
  wrappers.push(w)
  return w
}

describe('UiBulkBar', () => {
  it('says how many are selected', () => {
    expect(bar({ count: 3 }).get('.cbar__bulk-count').text()).toBe('nav.selectedN:{"n":3}')
  })

  it('renders the actions slot behind a divider', () => {
    const w = bar({ count: 2 }, { default: '<button class="act">Delete</button>' })
    expect(w.get('.cbar__divider').attributes('aria-hidden')).toBe('true')
    expect(w.get('.act').text()).toBe('Delete')
  })

  it('has no divider without actions', () => {
    expect(bar({ count: 1 }).find('.cbar__divider').exists()).toBe(false)
  })

  it('the ✕ button clears the selection', async () => {
    const w = bar({ count: 1 })
    const clear = w.get('button.icon-btn')
    expect(clear.attributes('aria-label')).toBe('nav.clearSelection')
    expect(clear.attributes('title')).toBe('nav.clearSelection · Esc')
    await clear.trigger('click')
    expect(w.emitted('clear')).toHaveLength(1)
  })

  it('is a glass capsule of its own when floating', () => {
    expect(bar({ count: 1 }).classes()).not.toContain('ui-bulkbar--floating')
    expect(bar({ count: 1, floating: true }).classes()).toEqual(expect.arrayContaining(['tbar', 'ui-bulkbar--floating']))
  })
})
