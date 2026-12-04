/**
 * Round 18 re-check (R-render #9): the monitor key picker is the shared table (tracks sized to their content, capped
 * gaps, the spare after the last column), with the name in a capped wrap box, the mask and the group capsule on one
 * line, and a row that picks its key.
 */
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { ApiKey } from '@/types'
import MonitorKeyPickerDialog from '../MonitorKeyPickerDialog.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ cachedPublicSettings: null }) }))

const BaseDialog = defineComponent({ props: ['show'], template: '<div v-if="show"><slot /><slot name="footer" /></div>' })

const apiKey = (id: number, name: string, platform: string) =>
  ({
    id,
    name,
    key: `sk-${'x'.repeat(40)}${id}`,
    group: { id: 10 + id, name: `group-${id}`, platform, subscription_type: 'standard', rate_multiplier: 1 }
  }) as unknown as ApiKey

describe('MonitorKeyPickerDialog (round 18 re-check)', () => {
  it("lists the provider's keys in the shared table and picks one on a row click", async () => {
    const wrapper = mount(MonitorKeyPickerDialog, {
      attachTo: document.body,
      props: {
        show: true,
        loading: false,
        provider: 'anthropic',
        keys: [apiKey(1, 'Claude Code - MacBook Pro', 'anthropic'), apiKey(2, 'other', 'openai')]
      },
      global: { stubs: { BaseDialog } }
    })
    const table = wrapper.get('[data-test="key-picker-table"]')
    expect(table.classes()).toContain('table-wrapper')
    // The spare goes after the last column, not into the tracks.
    expect(table.find('thead th.dt-filler').exists()).toBe(true)
    const rows = table.findAll('tbody tr')
    expect(rows).toHaveLength(1)
    const cells = rows[0].findAll('td:not(.dt-filler)')
    // Name (capped wrap box), mask, group capsule: one field a column.
    expect(cells[0].find('.dt-wrap').text()).toBe('Claude Code - MacBook Pro')
    expect(cells[1].text()).toMatch(/^sk-/)
    expect(cells[2].text()).toContain('group-1')
    await rows[0].trigger('click')
    expect(wrapper.emitted('pick')?.[0]?.[0]).toMatchObject({ id: 1 })
    wrapper.unmount()
  })
})
