import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import Select from '@/components/common/Select.vue'
import IQCheckSettings from '../IQCheckSettings.vue'
const { fetchModels, fetchTargets } = vi.hoisted(() => ({ fetchModels: vi.fn(), fetchTargets: vi.fn() }))
vi.mock('@/api/admin/accounts', () => ({ getIQCheckModels: fetchModels, getIQCheck: fetchTargets }))
vi.mock('@/api/admin/groupCategories', () => ({ default: { list: vi.fn(async () => []), save: vi.fn(), setGroupCategories: vi.fn() } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ isSimpleMode: false }) }))
vi.mock('@/utils/format', () => ({ formatDateTime: (value: string) => value }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key, te: () => false }) }))

const view = (model: string, patch: Record<string, unknown> = {}) => ({ model, enabled: true, reasoning_effort: 'low', interval_minutes: 5, timeout_seconds: 120, verdict: 'unknown', state: 'idle', gate_active: false, ...patch })
const rowsOf = (wrapper: ReturnType<typeof mount>) => wrapper.findAll('[data-testid="iq-target-row"]')
const rowForModel = (wrapper: ReturnType<typeof mount>, model: string) => rowsOf(wrapper).find(row => row.findAllComponents(Select).some(select => select.props('modelValue') === model))!
const effortSelect = (wrapper: ReturnType<typeof mount>, index = 0) => wrapper.findAllComponents(Select).filter(select => select.props('id')?.endsWith('-effort'))[index]
const modelSelects = (wrapper: ReturnType<typeof mount>) => wrapper.findAllComponents(Select).filter(select => select.props('id')?.endsWith('-model'))
const lastPatch = (wrapper: ReturnType<typeof mount>) => wrapper.emitted('patch')?.at(-1)?.[0]
afterEach(() => { document.body.innerHTML = ''; vi.clearAllMocks() })

describe('IQ target settings', () => {
  it('loads targets and emits only changed fields, added targets and removals', async () => {
    fetchTargets.mockResolvedValue([view('custom-model'), view('gpt-6.1-sol', { enabled: false }), view('gpt-6-astra')])
    const wrapper = mount(IQCheckSettings, { props: { accountId: 8 } })
    await flushPromises()
    expect(fetchTargets).toHaveBeenCalledWith(8)
    expect(rowsOf(wrapper).map((_, index) => wrapper.findAllComponents(Select).filter(select => select.props('id')?.endsWith('-model'))[index].props('modelValue'))).toEqual(['custom-model', 'gpt-6-astra', 'gpt-6.1-sol'])
    expect(lastPatch(wrapper)).toBeNull()
    await rowForModel(wrapper, 'gpt-6.1-sol').get('[role="switch"]').trigger('click')
    await rowForModel(wrapper, 'gpt-6-astra').get('input[type="number"]').setValue('15')
    await rowForModel(wrapper, 'custom-model').get('button[aria-label^="admin.accounts.iqRemoveTarget"]').trigger('click')
    expect(rowForModel(wrapper, 'gpt-6-astra').find('button[aria-label^="admin.accounts.iqRemoveTarget"]').exists()).toBe(true)
    await wrapper.get('[data-testid="iq-add-target"]').trigger('click')
    modelSelects(wrapper).at(-1)!.vm.$emit('update:modelValue', 'new-model')
    await flushPromises()
    expect(lastPatch(wrapper)).toEqual({
      targets: [{ model: 'gpt-6-astra', interval_minutes: 15 }, { model: 'gpt-6.1-sol', enabled: true }, { model: 'new-model', enabled: true, reasoning_effort: 'low', interval_minutes: 5, timeout_seconds: 120 }],
      remove: ['custom-model']
    })
    expect(wrapper.emitted('validity')?.at(-1)).toEqual([true])
  })
  it('keeps the form savable when targets fail to load', async () => {
    fetchTargets.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mount(IQCheckSettings, { props: { accountId: 8 } })
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('iqStatusFailed')
    expect(wrapper.emitted('validity')?.at(-1)).toEqual([true])
    expect(lastPatch(wrapper)).toBeNull()
  })
  it('bulk mode starts with no targets and emits only explicitly added model fields', async () => {
    const wrapper = mount(IQCheckSettings, { props: { bulk: true } })
    await flushPromises()
    expect(fetchTargets).not.toHaveBeenCalled()
    expect(lastPatch(wrapper)).toBeNull()
    expect(rowsOf(wrapper)).toHaveLength(0)
    await wrapper.get('[data-testid="iq-add-target"]').trigger('click')
    modelSelects(wrapper).at(-1)!.vm.$emit('update:modelValue', 'gpt-6.2-sol')
    await rowsOf(wrapper)[0].get('input[type="number"]').setValue('30')
    await flushPromises()
    expect(lastPatch(wrapper)).toEqual({ targets: [{ model: 'gpt-6.2-sol', interval_minutes: 30 }] })
  })
  it('allows replacing a saved target model and removes the previous model in the same patch', async () => {
    fetchTargets.mockResolvedValue([view('gpt-6-astra')])
    const wrapper = mount(IQCheckSettings, { props: { accountId: 8 } })
    await flushPromises()
    const model = modelSelects(wrapper)[0]
    model.vm.$emit('update:modelValue', 'gpt-6.2-astra')
    await flushPromises()
    expect(lastPatch(wrapper)).toEqual({
      targets: [{ model: 'gpt-6.2-astra', enabled: true, reasoning_effort: 'low', interval_minutes: 5, timeout_seconds: 120 }],
      remove: ['gpt-6-astra']
    })
  })
  it('blocks out-of-range values, duplicate and invalid models', async () => {
    fetchTargets.mockResolvedValue([view('gpt-6-astra')])
    const wrapper = mount(IQCheckSettings, { props: { accountId: 8 } })
    await flushPromises()
    await rowsOf(wrapper)[0].get('input[type="number"]').setValue('0')
    expect(wrapper.get('[role="alert"]').text()).toContain('iqIntervalInvalid')
    expect(wrapper.emitted('validity')?.at(-1)).toEqual([false])
    await rowsOf(wrapper)[0].get('input[type="number"]').setValue('5')
    await wrapper.get('[data-testid="iq-add-target"]').trigger('click')
    expect(wrapper.get('[role="alert"]').text()).toContain('iqModelInvalid')
    modelSelects(wrapper).at(-1)!.vm.$emit('update:modelValue', 'gpt-6-astra')
    await flushPromises()
    expect(wrapper.text()).toContain('iqModelDuplicate')
    expect(lastPatch(wrapper)).toBeNull()
  })
  it('allows every saved target to be removed so the IQ target list can be empty', async () => {
    fetchTargets.mockResolvedValue([view('gpt-6-astra'), view('gpt-6.1-sol')])
    const wrapper = mount(IQCheckSettings, { props: { accountId: 8 } })
    await flushPromises()
    for (const row of [...rowsOf(wrapper)]) await row.get('button[aria-label^="admin.accounts.iqRemoveTarget"]').trigger('click')
    expect(rowsOf(wrapper)).toHaveLength(0)
    expect(lastPatch(wrapper)).toEqual({ remove: ['gpt-6-astra', 'gpt-6.1-sol'] })
  })
})

describe('IQ catalog and effort capabilities', () => {
  const value = view('custom')
  beforeEach(() => { fetchModels.mockReset(); fetchTargets.mockResolvedValue([value]) })
  const mountLoaded = async (props: Record<string, unknown> = {}) => { const wrapper = mount(IQCheckSettings, { props: { accountId: 8, ...props } }); await flushPromises(); return wrapper }

  it('fetches actual models, validates declared effort and permits upstream default', async () => {
    fetchModels.mockResolvedValue({ models: [{ id: 'custom', display_name: 'Custom', supported_reasoning_levels: ['ultra'], capability_sources: { supported_reasoning_levels: 'upstream' } }], fetched_at: null, from_cache: false, stale: false })
    const wrapper = await mountLoaded()
    await wrapper.get('[data-testid="iq-sync-models"]').trigger('click'); await flushPromises()
    expect(fetchModels).toHaveBeenLastCalledWith(8, true, expect.any(AbortSignal))
    expect(wrapper.get('[role="alert"]').text()).toContain('iqEffortUnsupported')
    expect(wrapper.emitted('validity')?.at(-1)).toEqual([false])
    effortSelect(wrapper).vm.$emit('update:modelValue', 'upstream_default'); await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(lastPatch(wrapper)).toEqual({ targets: [{ model: 'custom', reasoning_effort: 'upstream_default' }] })
    await wrapper.setProps({ discoveryDisabled: true })
    expect(wrapper.get('[data-testid="iq-sync-models"]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('iqSaveCredentials')
  })
  it('discards catalog results after switching accounts and reports failures', async () => {
    let resolve!: (value: unknown) => void
    fetchModels.mockImplementationOnce(() => new Promise(r => { resolve = r }))
    const wrapper = await mountLoaded()
    await wrapper.get('[data-testid="iq-sync-models"]').trigger('click')
    await wrapper.setProps({ accountId: 9 }); await flushPromises()
    resolve({ models: [{ id: 'old-account', capability_sources: {} }], fetched_at: null }); await flushPromises()
    expect(wrapper.text()).not.toContain('iqModelsReady')
    fetchModels.mockRejectedValueOnce(new Error('offline'))
    await wrapper.get('[data-testid="iq-sync-models"]').trigger('click'); await flushPromises()
    expect(wrapper.text()).toContain('iqModelsFailed')
  })
  it.each([
    ['upstream', 'iqCapabilitiesUpstream'],
    ['reference', 'iqCapabilitiesReference'],
    [undefined, 'iqCapabilitiesUnknown']
  ])('labels %s effort capabilities', async (source, message) => {
    fetchModels.mockResolvedValueOnce({ models: [{ id: 'custom', source: 'upstream', supported_reasoning_levels: ['low'], capability_sources: source ? { supported_reasoning_levels: source } : {} }], fetched_at: null, from_cache: false, stale: false })
    const wrapper = await mountLoaded()
    await wrapper.get('[data-testid="iq-sync-models"]').trigger('click'); await flushPromises()
    expect(wrapper.get('[id$="-effort-source"]').text()).toBe('admin.accounts.' + message)
    expect(lastPatch(wrapper)).toBeNull()
  })
  it('offers GPT-6.1 Sol reference levels and marks unsupported saved levels invalid', async () => {
    fetchTargets.mockResolvedValue([view('gpt-6.1-sol', { reasoning_effort: 'minimal' })])
    const wrapper = await mountLoaded()
    expect(effortSelect(wrapper).props('options').map((option: { value: string }) => option.value)).toEqual(['upstream_default', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'minimal'])
    expect(wrapper.get('[id$="-effort-source"]').text()).toBe('admin.accounts.iqCapabilitiesReference')
    expect(wrapper.emitted('validity')?.at(-1)).toEqual([false])
  })
})
