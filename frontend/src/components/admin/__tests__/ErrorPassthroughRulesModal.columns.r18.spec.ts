import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import RuleValueList from '../account/RuleValueList.vue'
import ErrorPassthroughRulesModal from '../ErrorPassthroughRulesModal.vue'

const mocks = vi.hoisted(() => ({ list: vi.fn(), toggleEnabled: vi.fn(), showError: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { errorPassthrough: mocks } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: mocks.showError }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string, vars?: { n: number }) => vars ? String(vars.n) : key }) }))
enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())
beforeEach(() => vi.resetAllMocks())

const LONG = 'context_length_exceeded for this model'

// Round 18 (inventory /admin/accounts · 错误透传规则, G1, G3, G4): a field a column; the priority right-aligned; every
// code, keyword and platform whole (until round 18 the first keyword cut to 10 characters and "...", the rest "+N").
describe('error passthrough rules table (round 18)', () => {
  it('shows the count for a large set and exposes every value when opened', async () => {
    const values = [400, 404, 413, 422, 429, 503]
    const wrapper = mount(RuleValueList, { props: { values, label: 'HTTP codes', badgeClass: 'badge-danger' } })
    expect(wrapper.get('button').text()).toBe('6')
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect([...document.querySelectorAll('[aria-label="HTTP codes"] li')].map(item => item.textContent)).toEqual(values.map(String))
  })

  it('lists a field a column, the keywords whole, the priority right-aligned', async () => {
    mocks.list.mockResolvedValue([{
      id: 7, name: 'Rule', description: 'Pass the context errors', enabled: true, priority: 12, error_codes: [400, 413, 422, 429],
      keywords: [LONG, 'too long'], platforms: ['anthropic', 'openai', 'gemini'], match_mode: 'any',
      passthrough_code: false, response_code: 422, passthrough_body: true, skip_monitoring: true
    }])
    const wrapper = mount(ErrorPassthroughRulesModal, {
      props: { show: false },
      global: { stubs: { BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /></div>' }, ConfirmDialog: true, Icon: true } }
    })
    await wrapper.setProps({ show: true })
    await flushPromises()
    const heads = wrapper.findAll('[data-test="passthrough-rules-table"] thead th:not(.dt-filler)')
    expect(heads.map((th) => th.text().replace('admin.errorPassthrough.columns.', ''))).toEqual([
      'priority', 'name', 'description', 'errorCodes', 'keywords', 'matchMode', 'platforms', 'code', 'body', 'skipMonitoring', 'status', 'actions'
    ])
    expect(heads[0].classes()).toContain('text-right')
    const cells = wrapper.findAll('tbody tr')[0].findAll('td:not(.dt-filler)')
    expect(cells).toHaveLength(heads.length)
    expect(cells[0].classes()).toContain('text-right')
    expect(cells[0].text()).toBe('12')
    expect(cells[1].text()).toBe('Rule')
    expect(cells[2].get('.ttp__text').text()).toBe('Pass the context errors')
    expect(cells[3].findAll('.badge').map((badge) => badge.text())).toEqual(['400', '413', '422', '429'])
    expect(cells[4].findAll('.badge').map(badge => badge.text())).toEqual([LONG, 'too long'])
    expect(wrapper.text()).not.toContain('...')
    expect(cells[6].findAll('.badge')).toHaveLength(3)
    expect(cells[7].text()).toBe('422')
    expect(cells[8].text()).toBe('admin.errorPassthrough.passthrough')
    expect(cells[9].text()).toBe('common.yes')
    expect(cells[6].get('.inline-grid').classes()).toContain('grid-cols-[auto_auto]')
    // R-render #8: four codes take two rows of two, and the description and match mode wrap (two lines) so the row
    // fits the dialog at 1536px with the actions in view.
    expect(cells[3].get('.inline-grid').classes()).toContain('grid-cols-[auto_auto]')
    expect(cells[2].get('.dt-wrap').attributes('style')).toContain('max-width: calc(108px')
    expect(cells[5].get('.dt-wrap').attributes('style')).toContain('max-width: calc(72px')
  })
})
