import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import BatchImageGuideView from '../BatchImageGuideView.vue'

/* Batch-4 review items 2, 4, 12, 13, 14 and 15: what the page ends up showing and sending, not the parameters alone. */

const api = vi.hoisted(() => ({
  listKeys: vi.fn(),
  listJobs: vi.fn(),
  getJob: vi.fn(),
  listItems: vi.fn(),
  listModels: vi.fn(),
  cancel: vi.fn(),
  submit: vi.fn(),
  showError: vi.fn(),
}))

vi.mock('@/api', () => ({ keysAPI: { list: api.listKeys } }))
vi.mock('@/api/batchImage', () => ({
  cancelBatchImageJob: api.cancel,
  deleteBatchImageJobRecord: vi.fn(),
  downloadBatchImageZip: vi.fn(),
  getBatchImageItemContent: vi.fn(),
  getBatchImageJob: api.getJob,
  listBatchImageJobs: api.listJobs,
  listBatchImageItems: api.listItems,
  listBatchImageModels: api.listModels,
  saveBlob: vi.fn(),
  submitBatchImageJob: api.submit,
}))
vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError: api.showError, showSuccess: vi.fn(), fetchPublicSettings: vi.fn(), apiBaseUrl: '' }),
}))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: vi.fn() }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } }) }
})

function batchKey(id: number, allowed = true) {
  return { id, key: `sk-${id}`, name: `key ${id}`, status: 'active', group: { platform: 'gemini', allow_batch_image_generation: allowed } }
}

function job(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    object: 'image.batch',
    task_name: `task ${id}`,
    parent_batch_id: null,
    status: 'completed',
    model: 'gemini-image',
    provider: 'vertex',
    item_count: 1,
    success_count: 1,
    fail_count: 0,
    estimated_cost: 0.1,
    hold_amount: 0,
    actual_cost: 0.1,
    created_at: 1_790_000_000,
    submitted_at: null,
    settled_at: null,
    downloaded_at: null,
    ...extra,
  }
}

function item(customId: string, status: 'succeeded' | 'failed', prompt = customId) {
  return { custom_id: customId, status, prompt_preview: prompt, mime_type: status === 'succeeded' ? 'image/png' : null, file_extension: null, image_count: status === 'succeeded' ? 1 : 0, error: null }
}

/** A list the way the backend pages it: the offset cursor, the limit, has_more when the page came back full. */
function paged<T>(rows: T[], options: { limit?: number; cursor?: string } = {}) {
  const limit = options.limit || 20
  const offset = Number(options.cursor || 0)
  const data = rows.slice(offset, offset + limit)
  return { object: 'list', data, has_more: data.length === limit }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

const passthrough = (name: string, slots: string[]) => ({
  name,
  template: `<div>${slots.map((s) => `<slot name="${s}" />`).join('')}</div>`,
})

const DataTableStub = {
  name: 'DataTable',
  props: { columns: Array, data: Array, selectedKeys: Array, selectable: Boolean },
  emits: ['row-click', 'update:selectedKeys'],
  template: `<div>
    <div v-for="row in data" :key="row.id" data-test="row" :data-id="row.id">
      <span data-test="open-row" @click="$emit('row-click', row)">open</span>
      <template v-for="col in columns" :key="col.key"><slot :name="'cell-' + col.key" :row="row" /></template>
    </div>
  </div>`,
}
const DrawerStub = {
  name: 'UiDrawer',
  props: { open: Boolean, title: String },
  emits: ['next', 'prev', 'update:open'],
  template: '<div v-if="open" data-test="drawer"><h2>{{ title }}</h2><button data-test="drawer-next" @click="$emit(\'next\')" /><slot name="sub" /><slot name="header" /><slot /></div>',
}
const DialogStub = { name: 'BaseDialog', props: { show: Boolean }, template: '<div v-if="show"><slot /></div>' }
const PagerStub = { name: 'Pagination', props: { total: Number, page: Number, pageSize: Number, totalExact: Boolean }, emits: ['update:page'], template: '<div data-test="pager" />' }
const MenuStub = { name: 'UiMenu', props: { open: Boolean, items: Array }, emits: ['select'], template: '<div data-test="menu">{{ open ? items.map((i) => i.key).join(",") : "" }}</div>' }

function mountView() {
  return mount(BatchImageGuideView, {
    global: {
      stubs: {
        AppLayout: passthrough('AppLayout', ['default']),
        PageBar: passthrough('PageBar', ['filters', 'actions', 'bulk']),
        TablePageLayout: passthrough('TablePageLayout', ['filters', 'table', 'pagination']),
        TableToolbar: true,
        Select: true,
        DataTable: DataTableStub,
        UiDrawer: DrawerStub,
        BaseDialog: DialogStub,
        Pagination: PagerStub,
        UiMenu: MenuStub,
      },
    },
  })
}

const rowIds = (wrapper: ReturnType<typeof mountView>) => wrapper.findAll('[data-test="row"]').map((row) => row.attributes('data-id'))
const drawerIds = (wrapper: ReturnType<typeof mountView>) => wrapper.findAll('[data-test="batch-drawer-items"] .bd-item__id').map((node) => node.text())
const submittedPrompts = () => (api.submit.mock.calls.at(-1)?.[1].items || []).map((entry: { prompt: string }) => entry.prompt)

/** A drawer action by its label (the hooks that predate this fix carry no test ids). */
function drawerAction(wrapper: ReturnType<typeof mountView>, label: string) {
  return wrapper.findAll('[data-test="batch-drawer-actions"] button').find((button) => button.text() === label)
}

async function openRow(wrapper: ReturnType<typeof mountView>, id: string) {
  await wrapper.find(`[data-test="row"][data-id="${id}"] [data-test="open-row"]`).trigger('click')
  await flushPromises()
}

describe('批量出图:第四批审查修复', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    api.listKeys.mockResolvedValue({ items: [batchKey(7)], pages: 1 })
    api.listModels.mockResolvedValue({ data: [] })
    api.listItems.mockResolvedValue({ object: 'list', data: [], has_more: false })
    api.submit.mockResolvedValue(job('retry-job', { status: 'queued', parent_batch_id: 'p', success_count: 0, actual_cost: null }))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })

  // 第 2 条
  it('翻到下一项后,上一项迟到的详情不再写回抽屉,取消落在当前这一项', async () => {
    const a = job('a', { status: 'running', success_count: 0, actual_cost: null, created_at: 1_790_000_200 })
    const b = job('b', { status: 'running', success_count: 0, actual_cost: null, created_at: 1_790_000_100 })
    api.listJobs.mockResolvedValue({ object: 'list', data: [a, b], has_more: false })
    const lateA = deferred<typeof a>()
    api.getJob.mockImplementation((_key: string, id: string) => (id === 'a' ? lateA.promise : Promise.resolve(b)))
    api.cancel.mockImplementation(async (_key: string, id: string) => ({ ...(id === 'a' ? a : b), status: 'cancelled' }))
    const wrapper = mountView()
    await flushPromises()

    await openRow(wrapper, 'a')
    await wrapper.find('[data-test="drawer-next"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="drawer"] h2').text()).toBe('task b')

    lateA.resolve(a)
    await flushPromises()
    expect(wrapper.find('[data-test="drawer"] h2').text()).toBe('task b')

    await drawerAction(wrapper, 'batchImage.actions.cancelJob')!.trigger('click')
    await flushPromises()
    expect(api.cancel).toHaveBeenCalledTimes(1)
    expect(api.cancel).toHaveBeenCalledWith('sk-7', 'b')
  })

  // 第 4 条
  it('子任务已补回的条目不再重试:抽屉标出已恢复,重试只提交还没补回的', async () => {
    const parent = job('p', { item_count: 3, success_count: 0, fail_count: 3, actual_cost: 0, created_at: 1_790_000_000 })
    const child = job('c', { parent_batch_id: 'p', item_count: 3, success_count: 1, fail_count: 2, created_at: 1_790_000_500 })
    api.listJobs.mockResolvedValue({ object: 'list', data: [child, parent], has_more: false })
    api.getJob.mockResolvedValue(parent)
    api.listItems.mockImplementation(async (_key: string, id: string) => ({
      object: 'list',
      has_more: false,
      data: id === 'p'
        ? [item('alpha', 'failed'), item('beta', 'failed'), item('gamma', 'failed')]
        : [item('alpha_retry_x1', 'succeeded', 'alpha'), item('beta_retry_x1', 'failed', 'beta'), item('gamma_retry_x1', 'failed', 'gamma')],
    }))
    const wrapper = mountView()
    await flushPromises()

    await openRow(wrapper, 'p')
    const lines = wrapper.findAll('[data-test="batch-item-line"]')
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines) {
      expect(line.element.children).toHaveLength(3)
      expect(line.get('[data-test="batch-item-id"]').text()).toBeTruthy()
      expect(line.get('[data-test="batch-item-state"]').text()).toBeTruthy()
      expect(line.get('[data-test="batch-item-source"]').text()).toBeTruthy()
    }
    expect(wrapper.findAll('.bd-item.is-recovered').map((node) => node.find('.bd-item__id').text())).toEqual(['alpha'])

    await drawerAction(wrapper, 'batchImage.actions.retryFailedItems')!.trigger('click')
    await flushPromises()
    expect(api.submit).toHaveBeenCalledTimes(1)
    expect(submittedPrompts()).toEqual(['beta', 'gamma'])
    expect(api.submit.mock.calls[0][1].parent_batch_id).toBe('p')
  })

  it('两项失败、补回一项:抽屉和行菜单都给重试,提交的只有没补回的那一项', async () => {
    const parent = job('p', { item_count: 2, success_count: 0, fail_count: 2, actual_cost: 0, created_at: 1_790_000_000 })
    const child = job('c', { parent_batch_id: 'p', item_count: 2, success_count: 1, fail_count: 1, created_at: 1_790_000_500 })
    api.listJobs.mockResolvedValue({ object: 'list', data: [child, parent], has_more: false })
    api.getJob.mockResolvedValue(parent)
    api.listItems.mockImplementation(async (_key: string, id: string) => ({
      object: 'list',
      has_more: false,
      data: id === 'p' ? [item('alpha', 'failed'), item('beta', 'failed')] : [item('alpha_retry_x1', 'succeeded', 'alpha'), item('beta_retry_x1', 'failed', 'beta')],
    }))
    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-test="row"][data-id="p"] [data-test="row-more"]').trigger('click')
    expect(wrapper.find('[data-test="menu"]').text()).toContain('retry')

    await openRow(wrapper, 'p')
    expect(drawerAction(wrapper, 'batchImage.actions.retryFailedItems')).toBeDefined()
    await drawerAction(wrapper, 'batchImage.actions.retryFailedItems')!.trigger('click')
    await flushPromises()
    expect(submittedPrompts()).toEqual(['beta'])
  })

  it('重试还在进行时,父任务不再提交同一批失败项', async () => {
    const parent = job('p', { item_count: 2, success_count: 0, fail_count: 2, actual_cost: 0, created_at: 1_790_000_000 })
    const child = job('c', { parent_batch_id: 'p', status: 'running', item_count: 2, success_count: 0, fail_count: 0, actual_cost: null, created_at: 1_790_000_500 })
    api.listJobs.mockResolvedValue({ object: 'list', data: [child, parent], has_more: false })
    api.listItems.mockImplementation(async (_key: string, id: string) => ({
      object: 'list',
      has_more: false,
      data: id === 'p'
        ? [item('alpha', 'failed'), item('beta', 'failed')]
        : [{ ...item('alpha_retry_x1', 'failed', 'alpha'), status: 'pending' }, { ...item('beta_retry_x1', 'failed', 'beta'), status: 'pending' }],
    }))
    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-test="row"][data-id="p"] [data-test="row-more"]').trigger('click')
    wrapper.findComponent(MenuStub).vm.$emit('select', { key: 'retry' })
    await flushPromises()
    expect(api.submit).not.toHaveBeenCalled()
    expect(api.showError).toHaveBeenCalledWith('batchImage.messages.retryNothingLeft')
  })

  // 第 12 条
  it('所有密钥:两把各 15 个任务、每页 20,第一页 20 行还能翻页,第二页是剩下的 10 行', async () => {
    api.listKeys.mockResolvedValue({ items: [batchKey(1), batchKey(2)], pages: 1 })
    const byKey: Record<string, ReturnType<typeof job>[]> = {
      'sk-1': Array.from({ length: 15 }, (_, i) => job(`k1-${i}`, { created_at: 1_790_010_000 - i * 20 })),
      'sk-2': Array.from({ length: 15 }, (_, i) => job(`k2-${i}`, { created_at: 1_790_010_000 - i * 20 - 10 })),
    }
    api.listJobs.mockImplementation(async (apiKey: string, options: { limit?: number; cursor?: string }) => paged(byKey[apiKey], options))
    const wrapper = mountView()
    await flushPromises()

    const firstPage = rowIds(wrapper)
    expect(firstPage).toHaveLength(20)
    const pager = wrapper.findComponent(PagerStub)
    expect(pager.props('totalExact')).toBe(false)
    expect(pager.props('total')).toBe(21)

    pager.vm.$emit('update:page', 2)
    await flushPromises()
    const secondPage = rowIds(wrapper)
    expect(secondPage).toHaveLength(10)
    const everyJob = [...byKey['sk-1'], ...byKey['sk-2']].map((entry) => entry.id).sort()
    expect([...firstPage, ...secondPage].sort()).toEqual(everyJob)
  })

  // 第 13 条
  it('父任务不在本页时,重试子任务单独成行并标出父编号,点开就是它的详情', async () => {
    const child = job('c', { parent_batch_id: 'imgbatch_parent' })
    api.listJobs.mockResolvedValue({ object: 'list', data: [child], has_more: false })
    api.getJob.mockResolvedValue(child)
    const wrapper = mountView()
    await flushPromises()

    expect(rowIds(wrapper)).toEqual(['c'])
    expect(wrapper.find('[data-test="batch-child-mark"]').exists()).toBe(false)
    wrapper.getComponent({ name: 'ListColumnSettings' }).vm.$emit('toggle', 'children')
    await flushPromises()
    expect(wrapper.get('[data-test="batch-child-mark"]').text()).toBe('imgbatch_parent')
    await openRow(wrapper, 'c')
    expect(wrapper.find('[data-test="drawer"] h2').text()).toBe('task c')
    expect(wrapper.find('[data-test="batch-detail-parent"]').text()).toContain('imgbatch_parent')
    wrapper.getComponent({ name: 'ListColumnSettings' }).vm.$emit('reset')
  })

  // 第 14 条
  it('明细超过一页:抽屉读到第 101 项,重试提交排在第 101 位的失败项', async () => {
    const big = job('big', { item_count: 101, success_count: 100, fail_count: 1 })
    api.listJobs.mockResolvedValue({ object: 'list', data: [big], has_more: false })
    api.getJob.mockResolvedValue(big)
    const all = [...Array.from({ length: 100 }, (_, i) => item(`img_${i + 1}`, 'succeeded')), item('img_101', 'failed', 'the last prompt')]
    // A backend that answers 100 a page whatever the limit asked.
    api.listItems.mockImplementation(async (_key: string, _id: string, _status: string, options: { cursor?: string } = {}) => paged(all, { limit: 100, cursor: options.cursor }))
    const wrapper = mountView()
    await flushPromises()

    await openRow(wrapper, 'big')
    const ids = drawerIds(wrapper)
    expect(ids).toHaveLength(101)
    expect(ids.at(-1)).toBe('img_101')

    await drawerAction(wrapper, 'batchImage.actions.retryFailedItems')!.trigger('click')
    await flushPromises()
    expect(submittedPrompts()).toEqual(['the last prompt'])
  })

  // 第 15 条
  it('可出图的密钥排在第 101 位:页面读完所有有效密钥,用它列出任务', async () => {
    const firstPage = Array.from({ length: 100 }, (_, i) => batchKey(1000 + i, false))
    api.listKeys.mockImplementation(async (page: number) => (page === 1 ? { items: firstPage, pages: 2 } : { items: [batchKey(5)], pages: 2 }))
    api.listJobs.mockResolvedValue({ object: 'list', data: [job('on-key-5')], has_more: false })
    const wrapper = mountView()
    await flushPromises()

    expect(api.listKeys).toHaveBeenCalledTimes(2)
    expect(api.listJobs).toHaveBeenCalledWith('sk-5', expect.anything())
    expect(rowIds(wrapper)).toEqual(['on-key-5'])
  })
})
