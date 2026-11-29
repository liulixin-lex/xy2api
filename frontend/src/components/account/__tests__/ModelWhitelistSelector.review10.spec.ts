/**
 * Round 10: in the model whitelist a model with no icon of its own used to show its first letter at half the icon
 * size (7px in a 14px chip) on a gradient tile. The real ModelIcon is mounted: its fallback carries the selector's
 * mws-icon class and, at 14–18px, is a quiet dot drawn by ModelIcon itself (the production sweep measures no text under 12px there).
 */
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn(), showWarning: vi.fn() }) }))
vi.mock('@/api/admin/accounts', () => ({ accountsAPI: { syncUpstreamModels: vi.fn(), syncUpstreamModelsPreview: vi.fn() } }))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: vi.fn() }) }))

import ModelWhitelistSelector from '../ModelWhitelistSelector.vue'

describe('ModelWhitelistSelector icon fallback (round 10)', () => {
  it('marks the letter fallback of an unknown model so it draws as a dot', () => {
    const wrapper = mount(ModelWhitelistSelector, { props: { modelValue: ['zz-synthetic-model'], platform: 'openai' } })
    const fallback = wrapper.get('.model-icon-fallback')
    expect(fallback.classes()).toContain('mws-icon')
    wrapper.unmount()
  })

  it('hides the letter and draws a neutral dot in its place (ModelIcon itself, round 10 T8)', () => {
    const wrapper = mount(ModelWhitelistSelector, { props: { modelValue: ['zz-synthetic-model'], platform: 'openai' } })
    const fallback = wrapper.get('.model-icon-fallback')
    expect(fallback.text()).toBe('')
    expect(fallback.classes()).toContain('model-icon-fallback--dot')
    wrapper.unmount()
  })
})
