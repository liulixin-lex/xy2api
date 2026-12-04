import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'

import SubscriptionsView from '../SubscriptionsView.vue'
import { PageBarStub } from './paperDeskStubs'

const { listSubscriptions, assignSubscription, getAllGroups, listUsers, searchUsageUsers, showError } = vi.hoisted(() => ({
  listSubscriptions: vi.fn(),
  assignSubscription: vi.fn(),
  showError: vi.fn(),
  getAllGroups: vi.fn(),
  listUsers: vi.fn(),
  searchUsageUsers: vi.fn()
}))

vi.mock('@/api/admin', () => ({
  adminAPI: {
    subscriptions: { list: listSubscriptions, assign: assignSubscription },
    groups: { getAll: getAllGroups },
    users: { list: listUsers },
    usage: { searchUsers: searchUsageUsers }
  }
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({
    showError,
    showSuccess: vi.fn()
  })
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: { id?: number }) =>
        key === 'admin.redeem.userPrefix' ? `User #${params?.id}` : key
    })
  }
})

const DataTableStub = {
  props: ['data', 'columns'],
  template: `
    <div>
      <div v-for="row in data" :key="row.id">
        <slot name="cell-user" :row="row" />
        <slot name="cell-usage" :row="row" />
      </div>
    </div>
  `
}

const RouterLinkStub = defineComponent({
  name: 'RouterLink',
  props: { to: { type: Object, required: true } },
  template: '<a :href="`${to.path}?user_id=${to.query.user_id}`"><slot /></a>'
})

describe('admin subscription users', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    listSubscriptions.mockResolvedValue({
      items: [{
        id: 9,
        user_id: 42,
        group_id: 3,
        status: 'active',
        starts_at: '2026-01-01T00:00:00Z',
        expires_at: null,
        daily_usage_usd: 0,
        weekly_usage_usd: 0,
        monthly_usage_usd: 0,
        daily_window_start: null,
        weekly_window_start: null,
        monthly_window_start: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
        user: { email: 'reader@example.com', username: 'Reader' }
      }],
      total: 1,
      pages: 1
    })
    assignSubscription.mockResolvedValue({})
    getAllGroups.mockResolvedValue([])
    listUsers.mockResolvedValue({
      items: [{ id: 42, email: 'reader@example.com' }],
      total: 1,
      pages: 1
    })
    searchUsageUsers.mockResolvedValue([
      { id: 14, email: 'deleted@example.com', deleted: true }
    ])
  })

  const mountView = () => mount(SubscriptionsView, {
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: { template: '<div><slot name="filters" /><slot name="table" /></div>' },
        DataTable: DataTableStub,
        RouterLink: RouterLinkStub,
        Pagination: true,
        BaseDialog: {
          props: ['show'],
          template: '<div v-if="show"><slot /><slot name="footer" /></div>'
        },
        ConfirmDialog: true,
        EmptyState: true,
        Select: true,
        GroupBadge: true,
        GroupOptionItem: true,
        Icon: true,
        Teleport: true
      }
    }
  })

  it('searches current users when assigning a subscription', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const wrapper = mountView()
    try {
      await flushPromises()
      await wrapper.findAll('button')
        .find((button) => button.text() === 'admin.subscriptions.assignSubscription')!
        .trigger('click')
      const search = wrapper.get('[data-assign-user-search] input')
      await search.trigger('focus')
      await search.setValue('  example.com  ')
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()

      expect(listUsers).toHaveBeenCalledWith(1, 30, {
        search: 'example.com', sort_by: 'email', sort_order: 'asc'
      })
      expect(searchUsageUsers).not.toHaveBeenCalled()
      const picker = wrapper.get('[data-assign-user-search]')
      expect(picker.text()).toContain('reader@example.com')
      expect(picker.text()).not.toContain('deleted@example.com')
      await picker.get('button').trigger('click')
      expect((search.element as HTMLInputElement).value).toBe('reader@example.com')
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it.each(['another', ''])('clears the assignment user immediately when input changes to %j', async (keyword) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const wrapper = mountView()
    try {
      await flushPromises()
      await wrapper.findAll('button')
        .find((button) => button.text() === 'admin.subscriptions.assignSubscription')!
        .trigger('click')
      const form = wrapper.get('#assign-subscription-form')
      form.getComponent({ name: 'Select' }).vm.$emit('update:modelValue', 3)
      const search = wrapper.get('[data-assign-user-search] input')
      await search.trigger('focus')
      await search.setValue('reader')
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()
      await wrapper.get('[data-assign-user-search] button').trigger('click')

      await search.setValue(keyword)
      await form.trigger('submit')
      await flushPromises()

      expect(assignSubscription).not.toHaveBeenCalled()
      expect(showError).toHaveBeenCalledWith('admin.subscriptions.pleaseSelectUser')
      expect(listUsers).toHaveBeenCalledTimes(1)

      listUsers.mockResolvedValue({ items: [{ id: 84, email: 'another@example.com' }] })
      await search.trigger('focus')
      await search.setValue('another')
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()
      await wrapper.get('[data-assign-user-search] button').trigger('click')
      await form.trigger('submit')
      await flushPromises()

      expect(assignSubscription).toHaveBeenCalledTimes(1)
      expect(assignSubscription).toHaveBeenCalledWith({
        user_id: 84, group_id: 3, validity_days: 30
      })
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('keeps deleted users available when filtering subscription history', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const wrapper = mountView()
    try {
      await flushPromises()
      const search = wrapper.get('[data-filter-user-search] input')
      await search.trigger('focus')
      await search.setValue('deleted')
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()

      expect(searchUsageUsers).toHaveBeenCalledWith('deleted')
      expect(listUsers).not.toHaveBeenCalled()
      const picker = wrapper.get('[data-filter-user-search]')
      expect(picker.text()).toContain('deleted@example.com')
      await picker.get('button').trigger('click')
      expect(listSubscriptions).toHaveBeenLastCalledWith(
        1, expect.any(Number), expect.objectContaining({ user_id: 14 }), expect.any(Object)
      )
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('shows the user email beside a link to that user filtered usage records', async () => {
    const wrapper = mountView()

    await flushPromises()

    // The name is its own tap target (the whole text on a tap); the link is the button beside it, named after it.
    expect(wrapper.get('[data-test="subscription-user-name"]').text()).toBe('reader@example.com')
    const link = wrapper.getComponent(RouterLinkStub)
    expect(link.attributes('aria-label')).toBe('admin.usage.title · reader@example.com')
    expect(link.props('to')).toEqual({ path: '/admin/usage', query: { user_id: 42 } })
  })

  it('migrates an existing username preference and hidden columns once, retaining both identity fields', async () => {
    localStorage.setItem('subscription-user-column-mode', 'username')
    localStorage.setItem('subscription-hidden-columns', '["status"]')
    const wrapper = mountView()
    await flushPromises()
    const visible = wrapper.getComponent(DataTableStub).props('columns')
    expect(visible.map((col: { key: string }) => col.key)).toEqual(['user', 'username', 'group', 'usage', 'expires_at', 'actions'])
    expect(visible.find((col: { key: string }) => col.key === 'usage')).toMatchObject({ align: 'right' })
    expect(wrapper.get('[data-test="subscription-user-name"]').text()).toBe('reader@example.com')
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({ path: '/admin/usage', query: { user_id: 42 } })
    expect(localStorage.getItem('subscription-user-column-mode')).toBeNull()
    expect(JSON.parse(localStorage.getItem('subscription-hidden-columns')!)).toEqual(expect.arrayContaining(['status', 'user_id', 'group_platform', 'group_rate']))
    wrapper.unmount()

    localStorage.setItem('subscription-hidden-columns', '["username"]')
    const reopened = mountView()
    await flushPromises()
    const columns = reopened.getComponent(DataTableStub).props('columns').map((col: { key: string }) => col.key)
    expect(columns).not.toContain('username')
    expect(columns).toContain('user_id')
  })

  // Round 11 D1 (less noise): the shortcut to the user's usage records is one of the row's quiet tools, shown on the
  // row's hover or focus with a mouse (rowTools.css), not an icon on every row.
  it('marks the usage shortcut beside each user as a quiet row tool', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.get('[data-test="subscription-user-link"]').classes()).toContain('row-tool')
  })

  // Round 11 D1: a window's fill is said once, by its bar; the figure beside it stays in the body ink.
  it('colours a nearly spent window on its bar only, not on its figure', async () => {
    listSubscriptions.mockResolvedValue({
      items: [{
        id: 9, user_id: 42, group_id: 3, status: 'active', starts_at: '2026-01-01T00:00:00Z', expires_at: null,
        daily_usage_usd: 19, weekly_usage_usd: 75, monthly_usage_usd: 10,
        daily_window_start: null, weekly_window_start: null, monthly_window_start: null,
        created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
        user: { email: 'reader@example.com', username: 'Reader' },
        group: { id: 3, name: 'Main', platform: 'openai', rate_multiplier: 1, daily_limit_usd: 20, weekly_limit_usd: 100, monthly_limit_usd: 100 }
      }],
      total: 1,
      pages: 1
    })
    const wrapper = mountView()
    await flushPromises()
    const lines = wrapper.findAll('.sv-win')
    expect(lines).toHaveLength(1)
    expect(lines[0].text()).toContain('admin.subscriptions.daily')
    expect(lines.map((l) => l.get('.sv-win__bar > i').classes().filter((c) => c.startsWith('is-')))).toEqual([['is-err']])
    for (const line of lines) {
      const figure = line.get('[data-test="sv-win-used"]')
      expect(figure.classes().filter((c) => /^ld-(err|warn|ok)$/.test(c))).toEqual([])
    }
  })
})
