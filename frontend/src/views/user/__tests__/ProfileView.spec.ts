import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ProfileView from '@/views/user/ProfileView.vue'

const {
  fetchPublicSettingsMock,
  refreshUserMock,
  authState
} = vi.hoisted(() => ({
  fetchPublicSettingsMock: vi.fn(),
  refreshUserMock: vi.fn(),
  authState: {
    user: null as Record<string, unknown> | null,
    refreshUser: vi.fn()
  }
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => authState
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({
    fetchPublicSettings: fetchPublicSettingsMock
  })
}))

vi.mock('@/utils/format', () => ({
  formatDate: () => 'April 2026'
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => key
    })
  }
})

describe('ProfileView', () => {
  beforeEach(() => {
    refreshUserMock.mockReset()
    fetchPublicSettingsMock.mockReset()
    refreshUserMock.mockResolvedValue(undefined)
    authState.refreshUser = refreshUserMock
    authState.user = {
      id: 1,
      username: 'alice',
      email: 'alice@example.com',
      role: 'user',
      balance: 10,
      concurrency: 2,
      status: 'active',
      allowed_groups: null,
      balance_notify_enabled: true,
      balance_notify_threshold: null,
      balance_notify_extra_emails: [],
      created_at: '2026-04-20T00:00:00Z',
      updated_at: '2026-04-20T00:00:00Z'
    }
    fetchPublicSettingsMock.mockResolvedValue({
      contact_info: '',
      balance_low_notify_enabled: false,
      balance_low_notify_threshold: 0,
      linuxdo_oauth_enabled: true,
      wechat_oauth_enabled: true,
      wechat_oauth_open_enabled: true,
      wechat_oauth_mp_enabled: false,
      oidc_oauth_enabled: true,
      oidc_oauth_provider_name: 'OIDC'
    })
  })

  it('renders the simplified single-column profile shell without separate stat cards', async () => {
    const wrapper = mount(ProfileView, {
      global: {
        stubs: {
          AppLayout: { template: '<div><slot /></div>' },
          StatCard: { template: '<div class="stat-card" />' },
          ProfileInfoCard: { template: '<div data-testid="profile-info-card" />' },
          ProfileBalanceNotifyCard: { template: '<div data-testid="profile-balance-notify-card" />' },
          ProfilePasswordForm: { template: '<div data-testid="profile-password-form" />' },
          ProfileTotpCard: { template: '<div data-testid="profile-totp-card" />' },
          MCPConnectionsCard: { template: '<div data-testid="mcp-connections-card" />' },
          Icon: true
        }
      }
    })

    await flushPromises()

    expect(wrapper.findAll('.stat-card')).toHaveLength(0)
    expect(wrapper.get('[data-testid="profile-shell"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="profile-shell"]').html()).toContain('profile-info-card')
    expect(wrapper.get('[data-testid="profile-shell"]').html()).toContain('profile-password-form')
    expect(wrapper.get('[data-testid="profile-shell"]').html()).toContain('profile-totp-card')
  })

  it('puts turning 2FA off alone in the last, danger section, only while 2FA is on', async () => {
    const reload = vi.fn()
    const TotpStub = {
      name: 'ProfileTotpCard',
      emits: ['status'],
      setup(_: unknown, { expose }: { expose: (api: Record<string, unknown>) => void }) {
        expose({ reload })
      },
      template: '<div data-testid="profile-totp-card" />'
    }
    const wrapper = mount(ProfileView, {
      global: {
        stubs: {
          AppLayout: { template: '<div><slot /></div>' },
          ProfileInfoCard: true,
          ProfileBalanceNotifyCard: true,
          ProfilePasswordForm: true,
          ProfilePasskeyCard: true,
          ProfileTotpCard: TotpStub,
          MCPConnectionsCard: true,
          TotpDisableDialog: { name: 'TotpDisableDialog', emits: ['success', 'close'], template: '<div data-testid="totp-disable-dialog" />' }
        }
      }
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="profile-danger"]').exists()).toBe(false)

    wrapper.findComponent({ name: 'ProfileTotpCard' }).vm.$emit('status', { enabled: true, feature_enabled: true })
    await flushPromises()
    const sections = wrapper.findAll('section[data-settings-section]')
    expect(sections.at(-1)!.attributes('data-testid')).toBe('profile-danger')

    await wrapper.get('[data-testid="profile-totp-disable"]').trigger('click')
    const dialog = wrapper.get('[data-testid="totp-disable-dialog"]')
    expect(dialog.exists()).toBe(true)
    wrapper.findComponent({ name: 'TotpDisableDialog' }).vm.$emit('success')
    await flushPromises()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="totp-disable-dialog"]').exists()).toBe(false)
  })
})
