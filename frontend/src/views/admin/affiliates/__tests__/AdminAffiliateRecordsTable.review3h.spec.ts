import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import AdminAffiliateRecordsTable from '../AdminAffiliateRecordsTable.vue'
import AffiliateUserDrawer from '../AffiliateUserDrawer.vue'
import { PageBarStub } from '../../__tests__/accountsViewStubs'

const api = vi.hoisted(() => ({ listInviteRecords: vi.fn(), listRebateRecords: vi.fn(), listTransferRecords: vi.fn(), getUserOverview: vi.fn() }))
vi.mock('@/api/admin/affiliates', () => ({ affiliatesAPI: api, default: api }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }))
vi.mock('vue-i18n', async (importOriginal) => ({ ...(await importOriginal<typeof import('vue-i18n')>()), useI18n: () => ({ t: (key: string) => key }) }))
enableAutoUnmount(afterEach)

const invite = (user: number, code: string) => ({ inviter_id: user, inviter_email: `u${user}@example.test`, inviter_username: `u${user}`, invitee_id: user + 100, invitee_email: `i${user}@example.test`, invitee_username: `i${user}`, aff_code: code, total_rebate: user, created_at: `2026-09-1${user}T08:00:00Z` })
const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, page_size: 20, pages: 1 })
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
const DataTableStub = { props: ['columns', 'data'], template: '<table><tr v-for="(row, index) in data" :key="index" :data-test="\'row-\' + index"><td v-for="column in columns" :key="column.key"><slot :name="\'cell-\' + column.key" :row="row" /></td></tr></table>' }
const mountTable = () =>
  mount(AdminAffiliateRecordsTable, {
    props: { type: 'invites' },
    global: { stubs: { AppLayout: { template: '<main><slot /></main>' }, PageBar: PageBarStub, TablePageLayout: { template: '<div><slot name="filters" /><slot name="table" /></div>' }, ListToolRow: { template: '<div><slot /><slot name="more" /></div>' }, DataTable: DataTableStub, Pagination: true, AffiliateUserDrawer: true } }
  })
const facts = (w: ReturnType<typeof mountTable>) => w.getComponent(AffiliateUserDrawer).props('facts').map((f: { v: string }) => f.v)

beforeEach(() => Object.values(api).forEach((fn) => fn.mockReset()))

describe('affiliate records (3H review fixes)', () => {
  it('3H-1 #15 the drawer never pairs one user with another record\'s facts after the list is replaced', async () => {
    const next = deferred<unknown>()
    api.listInviteRecords.mockResolvedValueOnce(page([invite(1, 'CODE1')])).mockImplementationOnce(() => next.promise)
    const w = mountTable()
    await flushPromises()
    // setValue fires the date's change (its reload), as a pick does.
    await w.get('[data-test="affiliate-start"]').setValue('2026-09-01')
    await w.get('[data-test="row-0"] [data-test="affiliate-user"]').trigger('click')
    expect(w.getComponent(AffiliateUserDrawer).props('userId')).toBe(1)
    expect(facts(w)).toContain('CODE1')
    next.resolve(page([invite(2, 'CODE2')]))
    await flushPromises()
    const drawer = w.getComponent(AffiliateUserDrawer)
    const pairedWrongly = drawer.props('open') && drawer.props('userId') === 1 && facts(w).includes('CODE2')
    expect(pairedWrongly).toBe(false)
    expect(drawer.props('open')).toBe(false)
  })

  it('3H-1 #15 a refresh that still lists the record keeps the drawer on it, wherever it moved', async () => {
    api.listInviteRecords.mockResolvedValueOnce(page([invite(1, 'CODE1'), invite(2, 'CODE2')])).mockResolvedValueOnce(page([invite(3, 'CODE3'), invite(2, 'CODE2'), invite(1, 'CODE1')]))
    const w = mountTable()
    await flushPromises()
    await w.get('[data-test="row-1"] [data-test="affiliate-user"]').trigger('click')
    await w.get('[data-test="affiliate-refresh"]').trigger('click')
    await flushPromises()
    const drawer = w.getComponent(AffiliateUserDrawer)
    expect(drawer.props('open')).toBe(true)
    expect(drawer.props('userId')).toBe(2)
    expect(drawer.props('index')).toBe(1)
    expect(facts(w)).toContain('CODE2')
  })

  it('3H-1 #12 a late answer for an older query does not replace the latest rows', async () => {
    const older = deferred<unknown>()
    api.listInviteRecords.mockResolvedValueOnce(page([invite(1, 'CODE1')])).mockImplementationOnce(() => older.promise).mockResolvedValueOnce(page([invite(3, 'CODE3')]))
    const w = mountTable()
    await flushPromises()
    const start = w.get('[data-test="affiliate-start"]')
    await start.setValue('2026-09-01')
    await start.setValue('2026-09-02')
    await flushPromises()
    older.resolve(page([invite(2, 'CODE2')]))
    await flushPromises()
    expect(api.listInviteRecords.mock.calls.map((call) => call[0].start_at)).toEqual([undefined, '2026-09-01', '2026-09-02'])
    expect(w.get('[data-test="row-0"]').text()).toContain('u3@example.test')
    expect(w.findAll('[data-test^="row-"]')).toHaveLength(1)
  })
})
