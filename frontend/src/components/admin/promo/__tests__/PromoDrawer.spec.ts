import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import PromoDrawer from '../PromoDrawer.vue'
import { promoRegisterLink, promoState } from '../promoState'
import type { PromoCode } from '@/types'

const { getUsages } = vi.hoisted(() => ({ getUsages: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { promo: { getUsages } } }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const UiDrawerStub = { props: ['open', 'title'], template: '<div><slot name="header" /><slot name="tabs" /><slot /></div>' }
const t = (key: string) => key
const promo = (over: Partial<PromoCode> = {}): PromoCode => ({
  id: 4,
  code: 'WELCOME',
  bonus_amount: 5,
  max_uses: 10,
  used_count: 3,
  status: 'active',
  expires_at: null,
  notes: null,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  ...over
})

describe('promoState', () => {
  it('reads expired before used up before the status', () => {
    const now = Date.parse('2026-11-29T00:00:00Z')
    expect(promoState(promo({ expires_at: '2026-11-01T00:00:00Z', used_count: 10 }), t, now)).toEqual({ tone: 'back', label: 'admin.promo.statusExpired' })
    expect(promoState(promo({ used_count: 10 }), t, now)).toEqual({ tone: 'observe', label: 'admin.promo.statusMaxUsed' })
    expect(promoState(promo({ max_uses: 0, used_count: 99 }), t, now).tone).toBe('ok')
    expect(promoState(promo({ status: 'disabled' }), t, now)).toEqual({ tone: 'off', label: 'admin.promo.statusDisabled' })
  })

  it('builds the sign-up link with the code encoded', () => {
    expect(promoRegisterLink('A B&C', 'https://example.com')).toBe('https://example.com/register?promo=A%20B%26C')
  })
})

describe('PromoDrawer', () => {
  beforeEach(() => {
    getUsages.mockReset()
    getUsages.mockResolvedValue({ items: [{ id: 1, promo_code_id: 4, user_id: 9, bonus_amount: 5, used_at: '2026-11-20T02:00:00Z', user: { email: 'a@example.com' } }], total: 1 })
  })

  it('loads the usage records only when that tab shows', async () => {
    const wrapper = mount(PromoDrawer, {
      props: { open: true, tab: 'overview', promo: promo(), ids: [4], canEdit: true, canDelete: false },
      global: { stubs: { UiDrawer: UiDrawerStub, UiSegmented: true, Icon: true, Pagination: true } }
    })
    await flushPromises()
    expect(getUsages).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="promo-drawer-delete"]').exists()).toBe(false)
    await wrapper.get('[data-test="promo-drawer-edit"]').trigger('click')
    expect(wrapper.emitted('edit')?.[0]?.[0]).toMatchObject({ id: 4 })

    await wrapper.setProps({ tab: 'usages' })
    await flushPromises()
    expect(getUsages).toHaveBeenCalledWith(4, 1, 20)
    expect(wrapper.findAll('[data-test="promo-usage"]')).toHaveLength(1)
    const cells = wrapper.get('[data-test="promo-drawer-usages"]').findAll('tbody td:not(.dt-filler)')
    expect(cells.map(cell => cell.text())).toEqual(['a@example.com', expect.stringContaining('2026-11-20'), '+$5.00'])
    expect(cells[2].classes()).toContain('text-right')
  })
})
