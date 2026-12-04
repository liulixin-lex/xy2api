// Round 11 review item 6: the usage cells read their fixed words from a map filled once (not translated in every
// row). With the real vue-i18n, a change of language (or of the language's messages) still rewrites every cell.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'

import UsageTable from '../UsageTable.vue'

vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn(), cachedPublicSettings: null }) }))

const row = {
  id: 1, source: 'usage', result: 1, switches: 0, created_at: '2026-11-20T06:54:11Z', user_id: 2, user: { id: 2, email: 'a@example.com' },
  model: 'model-a', input_tokens: 10, output_tokens: 2, cache_read_tokens: 0, cache_creation_tokens: 0, actual_cost: 0.001, total_cost: 0.001,
  billing_mode: 'token', stream: true, duration_ms: 900, first_token_ms: 300, inbound_endpoint: '/v1/messages', upstream_endpoint: '/v1/responses'
}

// Round 18: the endpoint cells carry no label any more; the latency's "first token" word is the row's fixed word here.
const messages = (ttft: string, stream: string) => ({ usage: { stream, latencyFirstToken: ttft, duration: 'dur' } })

afterEach(() => {
  document.body.innerHTML = ''
})

describe('the cells’ fixed words', () => {
  it('follow a change of language and of its messages', async () => {
    const i18n = createI18n({ legacy: false, locale: 'zh', fallbackLocale: 'zh', missingWarn: false, fallbackWarn: false, messages: { zh: messages('首字', '流式'), en: messages('TTFT', 'Stream') } })
    const columns = ['latency', 'stream'].map((key) => ({ key, label: key }))
    const wrapper = mount(UsageTable, { props: { data: [row] as never, columns, viewer: 'admin' }, global: { plugins: [i18n] }, attachTo: document.body })
    await flushPromises()
    const endpoint = () => wrapper.get('[data-testid="usage-latency-cell"]').text()
    const kind = () => wrapper.get('[data-testid="request-type-badge"]').text()
    expect(endpoint()).toContain('首字')
    expect(kind()).toBe('流式')

    i18n.global.locale.value = 'en'
    await flushPromises()
    expect(endpoint()).toContain('TTFT')
    expect(kind()).toBe('Stream')

    i18n.global.setLocaleMessage('en', messages('First', 'Streamed'))
    await flushPromises()
    expect(endpoint()).toContain('First')
    expect(kind()).toBe('Streamed')
    wrapper.unmount()
  })
})
