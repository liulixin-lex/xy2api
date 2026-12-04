import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import OpsResilienceCard from '../OpsResilienceCard.vue'
import OpsUndeliveredTable from '../OpsUndeliveredTable.vue'

const mocks = vi.hoisted(() => ({ stats: vi.fn(), list: vi.fn(), copy: vi.fn(async () => true) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key, te: () => false }) }))
vi.mock('@/utils/format', () => ({ formatDateTime: (d: string) => d, formatCostFixed: (n: number) => n.toFixed(6) }))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: mocks.copy }) }))
vi.mock('@/api/admin', () => ({ adminAPI: { resilience: { stats: mocks.stats, listUndelivered: mocks.list } } }))

const groups = [
  { id: 3, name: 'G-main', platform: 'openai' },
  { id: 5, name: 'G-side', platform: 'anthropic' }
]
const stubs = { OpsResilienceExplain: true, teleport: true }

function mountCard(props: Record<string, unknown> = {}) {
  return mount(OpsResilienceCard, { props: { refreshToken: 0, groups, ...props }, global: { stubs } })
}

describe('ops resilience card', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.stats.mockResolvedValue({
      window_seconds: 3600,
      scope: 'instance',
      counters: [
        { name: 'keepalive_committed', group_id: 3, label: 'responses', count: 4 },
        { name: 'keepalive_committed', group_id: 5, label: 'chat', count: 2 },
        { name: 'undelivered', group_id: 3, label: 'pre_output', count: 1 }
      ]
    })
  })

  it('puts groups in rows and counters in columns, undelivered first, and sums the totals', async () => {
    const w = mountCard(); await flushPromises()
    expect(mocks.stats).toHaveBeenCalledWith('1h')
    expect(w.get('[data-testid="resilience-totals"]').text()).toContain('keepalive_committed 6')
    const heads = w.findAll('[data-testid="resilience-matrix"] thead th').map((th) => th.text())
    // Round 18 (G1): the group and its platform in columns of their own; the blank column takes the room left (G2).
    expect(heads).toEqual(['admin.resilience.panel.group', 'admin.ops.board.filter.platform', 'undelivered', 'keepalive_committed', ''])
    expect(w.findAll('[data-testid="resilience-matrix"] thead th.is-num').map((th) => th.text())).toEqual(['undelivered', 'keepalive_committed'])
    const rows = w.findAll('[data-testid="resilience-matrix"] tbody tr').map((tr) => tr.find('th').text())
    for (const tr of w.findAll('[data-testid="resilience-matrix"] tbody tr')) expect(tr.find('th').text()).not.toMatch(/OpenAI|Anthropic|openai|anthropic/)
    // The busiest group first, named from the board's groups.
    expect(rows[0]).toContain('G-main')
    expect(rows[1]).toContain('G-side')
  })

  it('keeps only the groups of the board\'s platform', async () => {
    const w = mountCard({ platform: 'anthropic' }); await flushPromises()
    const rows = w.findAll('[data-testid="resilience-matrix"] tbody tr')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('G-side')
    expect(w.get('[data-testid="resilience-totals"]').text()).toContain('keepalive_committed 2')
  })

  it('reloads when the board refreshes and shows the empty state', async () => {
    const w = mountCard(); await flushPromises()
    mocks.stats.mockResolvedValueOnce({ window_seconds: 3600, scope: 'instance', counters: [] })
    await w.setProps({ refreshToken: 1 }); await flushPromises()
    expect(mocks.stats).toHaveBeenCalledTimes(2)
    expect(w.find('[data-testid="resilience-empty"]').exists()).toBe(true)
  })

  it('reports a failed stats request', async () => {
    mocks.stats.mockRejectedValueOnce({ status: 500, message: 'stats down' })
    const w = mountCard(); await flushPromises()
    expect(w.text()).toContain('stats down')
  })

  it('opens a group\'s raw counters and hands the groups to Explain', async () => {
    const w = mountCard(); await flushPromises()
    await w.get('[data-od-id="ops-resilience-group-3"]').trigger('click'); await flushPromises()
    const drawer = w.findComponent({ name: 'OpsResilienceDrawer' })
    expect(drawer.props('groupId')).toBe(3)
    expect(w.text()).toContain('responses')
    expect(w.text()).not.toContain('chat')
  })
})

describe('ops undelivered requests', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.list.mockResolvedValue({
      items: [{
        id: 9, gateway_request_id: 'gw-7f3a', request_id: 'r1', client_request_id: '', user_id: 2, api_key_id: 4, group_id: 3, platform: 'openai',
        model: 'gpt-5.5', inbound_endpoint: '/v1/responses', disconnect_stage: 'pre_output', duration_ms: 125400,
        estimated_upstream_cost: 0, billed: false, created_at: '2026-10-15T08:00:00Z'
      }],
      total: 1, page: 1, page_size: 20, pages: 1
    })
  })

  const mountTable = () => mount(OpsUndeliveredTable, { props: { refreshToken: 0, groups }, global: { stubs } })

  it('lists undelivered requests with their group, stage and duration', async () => {
    const w = mountTable(); await flushPromises()
    expect(mocks.list).toHaveBeenCalledWith({ page: 1, page_size: 20 })
    const table = w.get('[data-testid="resilience-undelivered-table"]').text()
    expect(table).toContain('/v1/responses')
    expect(table).toContain('2m 5s')
    expect(table).toContain('admin.resilience.undelivered.notBilled')
    expect(table).toContain('G-main')
  })

  it('copies the gateway key from the row\'s drawer', async () => {
    const w = mountTable(); await flushPromises()
    await w.get('[data-od-id="ops-undelivered-9"]').trigger('click'); await flushPromises()
    await w.get('[data-od-id="ops-undelivered-copy-gateway"]').trigger('click')
    expect(mocks.copy).toHaveBeenCalledWith('gw-7f3a')
  })

  it('reloads when the board refreshes and shows the empty state', async () => {
    const w = mountTable(); await flushPromises()
    mocks.list.mockResolvedValueOnce({ items: [], total: 0, page: 1, page_size: 20, pages: 0 })
    await w.setProps({ refreshToken: 1 }); await flushPromises()
    expect(w.find('[data-testid="resilience-undelivered-empty"]').exists()).toBe(true)
  })
})

/* Review item 20: each list commits only its newest read, so a late answer cannot replace the page or window shown. */
describe('ops lists keep the newest read', () => {
  function deferred<T>() {
    let resolve!: (v: T) => void
    const promise = new Promise<T>((r) => (resolve = r))
    return { promise, resolve }
  }
  const row = (id: number, model: string) => ({
    id, gateway_request_id: `gw-${id}`, request_id: `r${id}`, client_request_id: '', user_id: 2, api_key_id: 4, group_id: 3, platform: 'openai',
    model, inbound_endpoint: '/v1/responses', disconnect_stage: 'pre_output', duration_ms: 1000, estimated_upstream_cost: 0, billed: false, created_at: '2026-10-15T08:00:00Z'
  })
  const pageOf = (n: number) => ({ items: [row(n, `model-page-${n}`)], total: 60, page: n, page_size: 20, pages: 3 })
  beforeEach(() => vi.clearAllMocks())

  it('undelivered: a page-2 answer landing after page 3 was asked for does not replace page 3', async () => {
    const waits: Array<ReturnType<typeof deferred<ReturnType<typeof pageOf>>>> = []
    mocks.list.mockImplementation(() => {
      const d = deferred<ReturnType<typeof pageOf>>()
      waits.push(d)
      return d.promise
    })
    const w = mount(OpsUndeliveredTable, { props: { refreshToken: 0, groups }, global: { stubs } })
    waits[0]!.resolve(pageOf(1))
    await flushPromises()
    const next = () => w.get('[aria-label="pagination.next"]')
    await next().trigger('click') // page 2: A
    await w.setProps({ refreshToken: 1 }) // the board's refresh, page 2 again: B
    waits[2]!.resolve(pageOf(2)) // B lands, loading ends
    await flushPromises()
    await next().trigger('click') // page 3: C
    waits[3]!.resolve(pageOf(3))
    await flushPromises()
    expect(w.text()).toContain('model-page-3')
    waits[1]!.resolve(pageOf(2)) // A, the leftover page-2 answer
    await flushPromises()
    expect(w.text()).toContain('model-page-3')
    expect(w.text()).not.toContain('model-page-2')
    expect(w.text()).toContain('41–41')
  })

  it('resilience: a refresh for the old window answering late does not replace the new window', async () => {
    const waits: Array<ReturnType<typeof deferred<unknown>>> = []
    mocks.stats.mockImplementation(() => {
      const d = deferred<unknown>()
      waits.push(d)
      return d.promise
    })
    const w = mount(OpsResilienceCard, { props: { refreshToken: 0, groups }, global: { stubs } })
    await w.setProps({ refreshToken: 1 }) // 1h again
    w.findComponent({ name: 'UiSegmented' }).vm.$emit('update:modelValue', '5m')
    await flushPromises()
    expect(mocks.stats).toHaveBeenLastCalledWith('5m')
    waits[2]!.resolve({ window_seconds: 300, scope: 'instance', counters: [{ name: 'keepalive_committed', group_id: 3, label: 'x', count: 7 }] })
    await flushPromises()
    waits[1]!.resolve({ window_seconds: 3600, scope: 'instance', counters: [{ name: 'keepalive_committed', group_id: 3, label: 'x', count: 99 }] })
    waits[0]!.resolve({ window_seconds: 3600, scope: 'instance', counters: [] })
    await flushPromises()
    expect(w.get('[data-testid="resilience-totals"]').text()).toContain('keepalive_committed 7')
  })
})

