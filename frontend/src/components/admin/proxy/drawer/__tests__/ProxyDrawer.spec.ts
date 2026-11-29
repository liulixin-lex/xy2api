import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { Proxy } from '@/types'

const { getProxyAccounts } = vi.hoisted(() => ({ getProxyAccounts: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { proxies: { getProxyAccounts } } }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

import ProxyDrawer from '../ProxyDrawer.vue'

const proxy = (id: number) => ({ id, name: `p${id}`, protocol: 'socks5', host: '203.0.113.9', port: 1080, username: 'u', password: 'secret', status: 'active', expires_at: null, fallback_mode: 'proxy', backup_proxy_id: 2, expiry_warn_days: 7, latency_ms: 88, latency_status: 'success', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z' }) as Proxy
const UiDrawerStub = { props: ['open', 'title'], emits: ['prev', 'next', 'update:open'], template: '<div v-if="open"><slot name="header" /><slot name="tabs" /><slot /><button data-test="next" @click="$emit(\'next\')" /></div>' }

const mountDrawer = (props: Record<string, unknown>) =>
  mount(ProxyDrawer, { props: { open: true, tab: 'overview', proxy: proxy(1), ids: [1, 5], canManage: true, backupName: 'backup', ...props }, global: { stubs: { UiDrawer: UiDrawerStub, ProxyDrawerEdit: true } } })

beforeEach(() => getProxyAccounts.mockReset())

describe('ProxyDrawer', () => {
  it('reads the connection with the password hidden until asked, and walks to the next row', async () => {
    const wrapper = mountDrawer({})
    expect(wrapper.text()).toContain('203.0.113.9:1080')
    expect(wrapper.text()).toContain('admin.proxies.fallbackProxy · backup')
    expect(wrapper.text()).not.toContain('secret')
    await wrapper.get('[aria-label="admin.proxiesDesk.showPassword"]').trigger('click')
    expect(wrapper.text()).toContain('secret')
    await wrapper.get('[data-test="next"]').trigger('click')
    expect(wrapper.emitted('navigate')![0]).toEqual([5])
    expect(getProxyAccounts).not.toHaveBeenCalled()
  })

  it('reads the accounts using the proxy when their tab opens, once per proxy', async () => {
    getProxyAccounts.mockResolvedValue([{ id: 3, name: 'GPT 03', platform: 'openai', type: 'oauth', notes: 'main' }])
    const wrapper = mountDrawer({ tab: 'accounts' })
    await flushPromises()
    expect(getProxyAccounts).toHaveBeenCalledWith(1)
    expect(wrapper.text()).toContain('GPT 03')
    await wrapper.setProps({ tab: 'overview' })
    await wrapper.setProps({ tab: 'accounts' })
    expect(getProxyAccounts).toHaveBeenCalledTimes(1)
  })
})
