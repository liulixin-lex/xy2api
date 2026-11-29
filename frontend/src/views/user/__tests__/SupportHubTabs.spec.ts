import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import UserSupportView from '../SupportTicketsView.vue'
import AdminSupportView from '../../admin/SupportTicketsView.vue'

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  route: null as null | { query: Record<string, string> },
  app: { cachedPublicSettings: {} as Record<string, unknown> },
  auth: { canAccessAdmin: false },
}))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key }),
}))
vi.mock('vue-router', async () => ({
  ...(await vi.importActual<typeof import('vue-router')>('vue-router')),
  useRoute: () => mocks.route,
  useRouter: () => ({ replace: mocks.replace }),
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => mocks.app }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => mocks.auth }))

const stubs = {
  AppLayout: { template: '<div><slot /></div>' },
  MyTicketList: { template: '<div data-testid="my-ticket-list" />' },
  SupportChatConversation: { props: ['active'], template: '<div data-testid="conversation" :data-active="active" />' },
  AdminTicketList: { template: '<div data-testid="admin-ticket-list"><slot name="actions" /></div>' },
  AdminSupportChatInbox: { template: '<div data-testid="chat-inbox"><slot name="header" /></div>' },
  SupportAlertToggles: { template: '<div data-testid="alert-toggles" />' },
  // The admin hub's switch and alerts live in the floating bar: render its slots in place.
  PageBar: { template: '<div><slot name="scope" /><slot name="actions" /></div>' },
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.route = reactive({ query: {} })
  mocks.app.cachedPublicSettings = { support_ticket_enabled: true, support_chat_enabled: true }
  mocks.auth.canAccessAdmin = false
})

describe('客户服务 page tabs (user)', () => {
  it('opens the chat by default and switches with ?tab', async () => {
    const wrapper = mount(UserSupportView, { global: { stubs } })
    expect(wrapper.get('[data-testid="support-hub-tabs"] [data-value="chat"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.get('[data-testid="conversation"]').attributes('data-active')).toBe('true')
    await wrapper.get('[data-testid="support-hub-tabs"] [data-value="tickets"]').trigger('click')
    expect(mocks.replace).toHaveBeenCalledWith({ query: { tab: 'tickets' } })
    mocks.route!.query = { tab: 'tickets' }
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="conversation"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="my-ticket-list"]').exists()).toBe(true)
  })

  it('shows only the tickets without the chat switch', () => {
    mocks.app.cachedPublicSettings = { support_ticket_enabled: true, support_chat_enabled: false }
    mocks.route!.query = { tab: 'chat' }
    const wrapper = mount(UserSupportView, { global: { stubs } })
    expect(wrapper.find('[data-testid="support-hub-tabs"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="my-ticket-list"]').exists()).toBe(true)
  })

  it('shows staff only the tickets: they answer chats in the admin inbox', () => {
    mocks.auth.canAccessAdmin = true
    mocks.route!.query = { tab: 'chat' }
    const wrapper = mount(UserSupportView, { global: { stubs } })
    expect(wrapper.find('[data-testid="support-hub-tabs"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="conversation"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="my-ticket-list"]').exists()).toBe(true)
  })
})

describe('客户服务 page tabs (admin)', () => {
  it('opens the inbox by default with the alert toggles, and the tickets with ?tab=tickets', async () => {
    const wrapper = mount(AdminSupportView, { global: { stubs } })
    expect(wrapper.find('[data-testid="chat-inbox"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="support-alert-sound"]').exists()).toBe(true)
    await wrapper.get('[data-testid="support-hub-tabs"] [data-value="tickets"]').trigger('click')
    expect(mocks.replace).toHaveBeenCalledWith({ query: { tab: 'tickets' } })
    mocks.route!.query = { tab: 'tickets' }
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="admin-ticket-list"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="support-hub-tabs"] [data-value="tickets"]').attributes('aria-checked')).toBe('true')
  })

  it('keeps the plain ticket table without the chat switch', () => {
    mocks.app.cachedPublicSettings = { support_ticket_enabled: true, support_chat_enabled: false }
    const wrapper = mount(AdminSupportView, { global: { stubs } })
    expect(wrapper.find('[data-testid="chat-inbox"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-ticket-list"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="support-hub-tabs"]').exists()).toBe(false)
  })
})
