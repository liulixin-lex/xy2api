import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import RedeemView from '../RedeemView.vue'
import { PageBarStub } from './accountsViewStubs'

/**
 * "删除全部未使用" against a small fake server (3H-6): the server lists by status a page at a time (at most 1,000 a
 * page) and deletes by id whatever the status is, as the Go handler does. Only the codes listed when asked and still
 * unused when confirmed may be deleted.
 */
const server = vi.hoisted(() => ({
  codes: new Map<number, string>(),
  deleteCalls: [] as number[][]
}))

const { list, batchDelete, showSuccess, showInfo, showError } = vi.hoisted(() => ({
  list: vi.fn(),
  batchDelete: vi.fn(),
  showSuccess: vi.fn(),
  showInfo: vi.fn(),
  showError: vi.fn()
}))

vi.mock('@/api/admin', () => ({
  adminAPI: {
    redeem: { list, generate: vi.fn(), delete: vi.fn(), batchDelete, batchUpdate: vi.fn(), exportCodes: vi.fn() },
    groups: { getAll: vi.fn().mockResolvedValue([]) }
  }
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess, showError, showInfo }) }))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: vi.fn() }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }
})

const row = (id: number, status: string) => ({ id, code: `CODE-${id}`, type: 'balance', value: 1, status, used_by: null, used_at: null, created_at: '2026-01-01T00:00:00Z', expires_at: null })

beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
  vi.clearAllMocks()
  server.codes = new Map(Array.from({ length: 1002 }, (_, i) => [i + 1, 'unused']))
  server.deleteCalls = []
  list.mockImplementation(async (page: number, pageSize: number, filters?: { status?: string }) => {
    const size = Math.min(pageSize, 1000)
    const ids = [...server.codes].filter(([, status]) => !filters?.status || status === filters.status).map(([id]) => id)
    const items = ids.slice((page - 1) * size, page * size).map((id) => row(id, server.codes.get(id)!))
    return { items, total: ids.length, page, page_size: size, pages: Math.max(1, Math.ceil(ids.length / size)) }
  })
  batchDelete.mockImplementation(async (ids: number[]) => {
    server.deleteCalls.push(ids)
    let deleted = 0
    for (const id of ids) if (server.codes.delete(id)) deleted++
    return { deleted, message: 'ok' }
  })
})

const mountView = () =>
  mount(RedeemView, {
    attachTo: document.body,
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: { template: '<div><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>' },
        DataTable: true,
        Pagination: true,
        ConfirmDialog: {
          props: ['show', 'title', 'message'],
          emits: ['confirm', 'cancel'],
          template: '<div v-if="show" data-test="confirm"><p data-test="confirm-message">{{ message }}</p><button data-test="confirm-ok" @click="$emit(\'confirm\')">ok</button></div>'
        },
        Select: true,
        GroupBadge: true,
        GroupOptionItem: true,
        Icon: true,
        Teleport: true
      }
    }
  })

const pickDeleteUnused = async (wrapper: ReturnType<typeof mountView>) => {
  const tools = wrapper.findAllComponents({ name: 'UiMenu' }).find((menu) => (menu.props('items') as Array<{ key: string }>).some((item) => item.key === 'deleteUnused'))
  if (!tools) throw new Error('the tools menu offers no "delete all unused"')
  tools.vm.$emit('select', { key: 'deleteUnused' })
  await flushPromises()
}

describe('RedeemView "delete all unused" (3H-6)', () => {
  it('lists every page of unused codes, deletes only those still unused when confirmed, and tells deleted / skipped / remaining', async () => {
    const wrapper = mountView()
    await flushPromises()
    // The tools offer the delete only while the list shows the unused codes.
    const status = wrapper.findAllComponents({ name: 'Select' }).find((select) => select.attributes('data-filter') === 'status')!
    status.vm.$emit('update:modelValue', 'unused')
    await flushPromises()

    await pickDeleteUnused(wrapper)
    // Both pages were read before asking: the dialog names all 1,002 unused codes.
    expect(wrapper.get('[data-test="confirm-message"]').text()).toBe('admin.redeem.deleteUnusedCountConfirm:{"count":1002}')
    // While the dialog is open, code 5 is redeemed and a new unused code 3000 is generated.
    server.codes.set(5, 'used')
    server.codes.set(3000, 'unused')

    await wrapper.get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()

    const sent = server.deleteCalls.flat()
    expect(sent).toHaveLength(1001)
    expect(sent).not.toContain(5)
    expect(sent).not.toContain(3000)
    expect(server.codes.get(5)).toBe('used')
    expect([...server.codes].filter(([, value]) => value === 'unused').map(([id]) => id)).toEqual([3000])
    expect(showSuccess).toHaveBeenCalledWith('admin.redeem.unusedCleanupDone:{"deleted":1001,"skipped":1,"remaining":1}')
    wrapper.unmount()
  })
})
