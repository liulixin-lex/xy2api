import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import accounts from '@/i18n/locales/en/admin/accounts'
import UpstreamFingerprintDialog from '../UpstreamFingerprintDialog.vue'

const { getInventory, queueProbe } = vi.hoisted(() => ({
  getInventory: vi.fn(),
  queueProbe: vi.fn()
}))

vi.mock('@/api/admin/accounts', () => ({
  getUpstreamFingerprints: getInventory,
  refreshUpstreamFingerprints: queueProbe
}))

enableAutoUnmount(afterEach)

function mountDialog(canRefresh: boolean) {
  return mount(UpstreamFingerprintDialog, {
    props: { canRefresh },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages: { en: { admin: accounts } } })],
      stubs: { BaseDialog: { template: '<div><slot /><slot name="footer" /></div>' } }
    }
  })
}

describe('UpstreamFingerprintDialog', () => {
  it('displays the cached fingerprint and queues a managed probe', async () => {
    getInventory.mockResolvedValue({
      enabled: true,
      hosts: [{
        host: 'relay.example.test',
        account_ids: [7, 9],
        snapshot: {
          family: 'ranxi',
          version: '2.27.0',
          features: ['excel_bps_enabled'],
          history_range: 'history_omit_display_cleanup',
          checked_at: '2026-12-05T00:00:00Z'
        }
      }]
    })
    queueProbe.mockResolvedValue(undefined)
    const wrapper = mountDialog(true)
    await flushPromises()
    expect(wrapper.text()).toContain('relay.example.test')
    expect(wrapper.text()).toContain('Ranxi family')
    expect(wrapper.text()).toContain('2.27.0')
    expect(wrapper.text()).toContain('Includes history omission and output display cleanup')
    const queue = wrapper.findAll('button').find((button) => button.text() === 'Queue probe')
    expect(queue).toBeDefined()
    await queue?.trigger('click')
    await flushPromises()
    expect(queueProbe).toHaveBeenCalledOnce()
    expect(wrapper.text()).toContain('Probe queued')
  })

  it('shows why a host with an underscore was skipped', async () => {
    getInventory.mockResolvedValue({
      enabled: true,
      hosts: [{ host: 'my_relay.example.test', account_ids: [7], probe_status: 'invalid_hostname', snapshot: null }]
    })
    const wrapper = mountDialog(true)
    await flushPromises()
    expect(wrapper.text()).toContain('my_relay.example.test')
    expect(wrapper.text()).toContain('Probe skipped because the hostname contains an underscore')
  })

  it('shows redacted results and probe status without account IDs or a queue control', async () => {
    getInventory.mockResolvedValue({
      enabled: true,
      hosts: [
        { snapshot: null },
        { snapshot: { family: 'unknown', probe_status: 'proxy_configured', checked_at: '2026-12-05T00:00:00Z' } }
      ]
    })
    const wrapper = mountDialog(false)
    await flushPromises()
    expect(wrapper.text()).toContain('Pending')
    expect(wrapper.text()).toContain('Probe skipped because the account uses a proxy')
    expect(wrapper.text()).not.toContain('#')
    expect(wrapper.find('strong').exists()).toBe(false)
    expect(wrapper.findAll('button').map((button) => button.text())).toEqual(['Refresh results'])
  })
})
