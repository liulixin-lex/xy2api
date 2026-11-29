/**
 * Round 10: the ticket form is a form dialog (.fd) with explicit rows; in the support widget (compact) it is not, and
 * its rows carry no grid there (the .fd-row rules apply only inside .fd).
 */
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import CreateTicketForm from '../CreateTicketForm.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('@/api/supportTickets', () => ({
  createTicket: vi.fn(),
  SUPPORT_TICKET_BODY_MAX: 5000,
  SUPPORT_TICKET_TITLE_MAX: 120,
  supportTicketLength: (s: string) => s.length,
}))

const summary = { categories: ['Billing', 'Access'], open_count: 0, max_open: 3, notice: '' }

describe('CreateTicketForm rows (round 10)', () => {
  it('marks each field as a row whose first child is its label', () => {
    const wrapper = mount(CreateTicketForm, { props: { summary: summary as never }, global: { stubs: { Select: true } } })
    const form = wrapper.get('[data-testid="ticket-create-form"]').element
    expect(form.classList.contains('fd')).toBe(true)
    const labels = [...form.querySelectorAll('.input-label')]
    expect(labels).toHaveLength(3)
    for (const label of labels) {
      expect(label.parentElement!.classList.contains('fd-row')).toBe(true)
      expect(label.parentElement!.firstElementChild).toBe(label)
    }
  })

  it('is not a form dialog in the compact widget', () => {
    const wrapper = mount(CreateTicketForm, { props: { summary: summary as never, compact: true }, global: { stubs: { Select: true } } })
    expect(wrapper.get('[data-testid="ticket-create-form"]').classes()).not.toContain('fd')
  })
})
