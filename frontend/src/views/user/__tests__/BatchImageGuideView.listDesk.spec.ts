import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { formatListDateTime } from '@/utils/format'
import BatchImageGuideView from '../BatchImageGuideView.vue'

const api = vi.hoisted(() => ({
  listKeys: vi.fn(),
  listJobs: vi.fn(),
  getJob: vi.fn(),
  listItems: vi.fn(),
  listModels: vi.fn(),
}))

vi.mock('@/api', () => ({ keysAPI: { list: api.listKeys } }))
vi.mock('@/api/batchImage', () => ({
  cancelBatchImageJob: vi.fn(),
  deleteBatchImageJobRecord: vi.fn(),
  downloadBatchImageZip: vi.fn(),
  getBatchImageItemContent: vi.fn(),
  getBatchImageJob: api.getJob,
  listBatchImageJobs: api.listJobs,
  listBatchImageItems: api.listItems,
  listBatchImageModels: api.listModels,
  saveBlob: vi.fn(),
  submitBatchImageJob: vi.fn(),
}))
vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn(), fetchPublicSettings: vi.fn(), apiBaseUrl: '' }),
}))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: vi.fn() }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } }) }
})

const key = { id: 7, key: 'sk-batch', name: 'batch key', status: 'active', group: { platform: 'gemini', allow_batch_image_generation: true } }

function job(id: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    object: 'image.batch',
    task_name: `task ${id}`,
    parent_batch_id: null,
    status,
    model: 'gemini-image',
    provider: 'vertex',
    item_count: 4,
    success_count: status === 'completed' ? 3 : 0,
    fail_count: status === 'completed' ? 1 : 0,
    estimated_cost: 0.2,
    hold_amount: 0,
    actual_cost: status === 'completed' ? 0.15 : null,
    created_at: 1_790_000_000,
    submitted_at: null,
    settled_at: null,
    downloaded_at: null,
    ...extra,
  }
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
    <div data-test="columns">{{ columns.map((c) => c.key).join(',') }}</div>
    <div v-for="row in data" :key="row.id" data-test="row">
      <span data-test="open-row" @click="$emit('row-click', row)">open</span>
      <slot name="cell-id" :row="row" /><slot name="cell-model" :row="row" /><slot name="cell-status" :row="row" />
      <slot name="cell-counts" :row="row" /><slot name="cell-actions" :row="row" />
    </div>
  </div>`,
}
const DrawerStub = {
  name: 'UiDrawer',
  props: { open: Boolean, title: String },
  template: '<div v-if="open" data-test="drawer"><h2>{{ title }}</h2><slot name="header" /><slot /></div>',
}
const DialogStub = {
  name: 'BaseDialog',
  props: { show: Boolean, title: String },
  template: '<div v-if="show" data-test="dialog"><slot /><slot name="footer" /></div>',
}
const PagerStub = { name: 'Pagination', props: { total: Number, page: Number, pageSize: Number, totalExact: Boolean }, template: '<div data-test="pager" />' }
const MenuStub = { name: 'UiMenu', props: { open: Boolean, items: Array }, template: '<div data-test="menu">{{ open ? items.map((i) => i.key).join(",") : "" }}</div>' }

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

describe('批量出图任务页:列表页型', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.listKeys.mockResolvedValue({ items: [key] })
    api.listModels.mockResolvedValue({ data: [] })
    api.listItems.mockResolvedValue({ data: [], has_more: false })
  })

  it('点行打开抽屉看详情(不再弹详情对话框),抽屉读出任务并加载明细', async () => {
    api.listJobs.mockResolvedValue({ data: [job('b1', 'completed')], has_more: false })
    api.getJob.mockResolvedValue(job('b1', 'completed'))
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-test="drawer"]').exists()).toBe(false)
    await wrapper.find('[data-test="open-row"]').trigger('click')
    await flushPromises()

    expect(api.getJob).toHaveBeenCalledWith('sk-batch', 'b1')
    expect(api.listItems).toHaveBeenCalledWith('sk-batch', 'b1', '', { limit: 500 })
    const drawer = wrapper.find('[data-test="drawer"]')
    expect(drawer.exists()).toBe(true)
    expect(drawer.find('h2').text()).toBe('task b1')
    expect(drawer.find('[data-test="batch-drawer-head"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false)
  })

  it('列:任务、模型(次行为密钥)、状态、结果、费用、下载、操作;勾选交给 DataTable', async () => {
    api.listJobs.mockResolvedValue({ data: [job('b1', 'completed')], has_more: false })
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-test="columns"]').text()).toBe('id,model,status,counts,cost,downloaded,actions')
    expect(wrapper.findComponent(DataTableStub).props('selectable')).toBe(true)
    expect(wrapper.find('[data-test="row"]').text()).toContain('batch key')
  })

  it('按游标翻页:还有下一页时分页的总数是开放的,工具行只写本页范围', async () => {
    api.listJobs.mockResolvedValue({ data: [job('b1', 'completed'), job('b2', 'running')], has_more: true })
    const wrapper = mountView()
    await flushPromises()

    const pager = wrapper.findComponent(PagerStub)
    expect(pager.props('totalExact')).toBe(false)
    // 一整页再加一:本页删掉记录后,下一页也不会消失
    expect(pager.props('total')).toBe((pager.props('pageSize') as number) + 1)
    expect(wrapper.find('[data-test="list-tool-row"] [data-test="list-range"]').text()).toBe('1–2')
  })

  // 4E: an unnamed job was named by its time in the browser's format, over the same time in the site's format.
  it('未命名的任务只写一次时间,用站点统一的时间格式;有名字的照旧名字在上、时间在下', async () => {
    api.listJobs.mockResolvedValue({ data: [job('b1', 'completed', { task_name: '' }), job('b2', 'completed')], has_more: false })
    const wrapper = mountView()
    await flushPromises()

    const when = formatListDateTime(1_790_000_000 * 1000)
    const [unnamed, named] = wrapper.findAll('[data-test="batch-task"]')
    expect(unnamed.find('.ld-c__p').text()).toBe(when)
    expect(unnamed.find('.ld-c__s').exists()).toBe(false)
    expect(unnamed.text().split(when)).toHaveLength(2)
    expect(named.find('.ld-c__p').text()).toBe('task b2')
    expect(named.find('.ld-c__s').text()).toBe(when)
  })

  it('行的「⋯」:结束且有失败的给重试和删除,进行中的没有可选项', async () => {
    api.listJobs.mockResolvedValue({ data: [job('b1', 'completed'), job('b2', 'running')], has_more: false })
    const wrapper = mountView()
    await flushPromises()

    const rows = wrapper.findAll('[data-test="row"]')
    expect(rows[1].find('[data-test="row-more"]').attributes('disabled')).toBeDefined()
    await rows[0].find('[data-test="row-more"]').trigger('click')
    expect(wrapper.find('[data-test="menu"]').text()).toBe('retry,delete')
  })

  it('使用说明是阅读页:用公共的 pub-prose 样式,步骤不再自带编号', async () => {
    api.listJobs.mockResolvedValue({ data: [], has_more: false })
    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-testid="batch-guide"]').trigger('click')
    const article = wrapper.find('[data-testid="batch-guide-reading"]')
    expect(article.classes()).toContain('pub-prose')
    expect(article.findAll('ol > li')).toHaveLength(4)
    expect(wrapper.find('.bi-read').exists()).toBe(false)
  })
})
