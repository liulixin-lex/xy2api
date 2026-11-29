import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}:${JSON.stringify(p)}` : key) }) }
})

import TicketTimeline from '../TicketTimeline.vue'

const messages = [
  { id: 1, author_role: 'user' as const, body: '充值到账后余额没有变化', created_at: '2026-11-28T01:00:00Z' },
  { id: 2, author_role: 'admin' as const, author_name: '值班客服', body: '已核对，正在补发', created_at: '2026-11-28T01:05:00Z' },
  { id: 3, author_role: 'admin' as const, staff_id: 9, body: '已补发，请刷新查看', created_at: '2026-11-28T01:20:00Z' },
  { id: 4, author_role: 'admin' as const, body: '还有问题请随时回复', created_at: '2026-11-28T01:30:00Z' }
]

describe('TicketTimeline', () => {
  it('lists every message in order with who wrote it, staff marked apart from the user', () => {
    const wrapper = mount(TicketTimeline, { props: { messages }, global: { stubs: { TicketMessageBody: { props: ['text'], template: '<p class="body">{{ text }}</p>' } } } })
    const items = wrapper.findAll('[data-testid="ticket-message"]')
    expect(items).toHaveLength(4)
    expect(items.map((li) => li.classes('is-staff'))).toEqual([false, true, true, true])
    expect(wrapper.findAll('[data-testid="ticket-message-author"]').map((e) => e.text())).toEqual([
      'supportTickets.detail.user',
      '值班客服',
      'supportTickets.detail.staffWithId:{"id":9}',
      'supportTickets.detail.staff'
    ])
    expect(items[0].find('time').attributes('datetime')).toBe('2026-11-28T01:00:00Z')
    expect(wrapper.findAll('.body').map((e) => e.text())).toEqual(messages.map((m) => m.body))
  })

  it('names the sides for the user: "you", and staff only by account id', () => {
    const wrapper = mount(TicketTimeline, { props: { messages, viewer: 'user' }, global: { stubs: { TicketMessageBody: true } } })
    expect(wrapper.findAll('[data-testid="ticket-message-author"]').map((e) => e.text())).toEqual([
      'supportTickets.detail.you',
      'supportTickets.detail.staff',
      'supportTickets.detail.staffWithId:{"id":9}',
      'supportTickets.detail.staff'
    ])
    expect(wrapper.text()).not.toContain('值班客服')
  })
})
