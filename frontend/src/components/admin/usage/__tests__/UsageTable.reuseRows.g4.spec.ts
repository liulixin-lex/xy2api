// Round 19 (R4, the owner: "刷新和滚动流畅丝滑，毫无卡顿"): the usage list's rows are keyed by their record (DataTable's
// rowKey, `${source}:${id}`), no longer reused by place (round 11, G4, retired: a refresh that brought new records on
// top wrote every record into another row, recreating ≈2,200 elements and moving the rows being read). Through the real
// DataTable and the real cells (GroupBadge, PlatformIcon, IpGeoCell, CellEmpty, the detail and tier dialogs, the live
// engine): a row is its record's element, through a sort, a page and new records arriving above it; it reads exactly as
// a freshly mounted row of its record; an async cell follows its record; and what a row opened (focus, a dialog, the
// open row, a live update) stays with its record when new rows are prepended above it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { defineComponent, effectScope, h, isReactive, nextTick, ref } from 'vue'

import { adminUsageColumns } from '../usageColumns'
import UsageTable from '../UsageTable.vue'
import { useLiveTable } from '@/composables/useLiveTable'

vi.mock('@/stores/app', () => ({ useAppStore: () => ({ cachedPublicSettings: null, showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
}))

type Rec = Record<string, any>
const year = new Date().getFullYear()
/** Records that take every branch the cells have, so a reused row switches between all of them. */
const rec = (id: number, over: Rec = {}): Rec => ({
  id, source: 'usage', result: 1, switches: 0, request_id: `req-${id}`, upstream_request_id: `up-${id}`,
  created_at: new Date(year, 10, 20, 6, id % 60, 11).toISOString(),
  user_id: 100 + id, user: { id: 100 + id, email: `user${id}@example.com` }, api_key: { id, name: `key-${id}` },
  account: { id, name: `acc-${id}` }, model: `model-${id}`, reasoning_effort: 'medium',
  inbound_endpoint: '/v1/messages', upstream_endpoint: '/v1/messages',
  group_id: 8, group: { id: 8, name: 'Main', platform: 'anthropic', rate_multiplier: 1, subscription_type: 'standard' },
  stream: true, request_type: 'stream', billing_mode: 'token', image_count: 0,
  input_tokens: 1000 + id, output_tokens: 20 + id, cache_read_tokens: 0, cache_creation_tokens: 0,
  cache_creation_5m_tokens: 0, cache_creation_1h_tokens: 0, cache_ttl_overridden: false,
  input_cost: 0.01, output_cost: 0.002, cache_creation_cost: 0, cache_read_cost: 0,
  actual_cost: 0.012 + id / 1000, total_cost: 0.012, rate_multiplier: 1, account_rate_multiplier: 0.5, account_stats_cost: 0.006,
  duration_ms: 3000 + id, first_token_ms: 900 + id, end_to_end_first_output_ms: 1200 + id,
  ip_address: `203.0.113.${id}`, user_agent: `agent/${id}`,
  ...over
})
const VARIED: Rec[] = [
  rec(1),
  rec(2, { user: { id: 102, email: 'deleted@example.com', deleted_at: '2026-01-01T00:00:00Z' }, api_key: null, result: 2, switches: 3,
    upstream_model: 'model-2-up', model_mapping_chain: 'model-2→mid→model-2-up', upstream_response_model: 'model-2-other',
    upstream_reasoning_effort: 'high', upstream_endpoint: '/v1/responses', native_compaction_v2: true,
    group: { id: 9, name: 'Backup', platform: 'openai', rate_multiplier: 0.5, subscription_type: 'standard' }, origin_group_id: 3, origin_group_name: 'Main',
    cache_read_tokens: 1500, cache_creation_tokens: 40, cache_creation_1h_tokens: 40, cache_ttl_overridden: true, long_context_billing_applied: true,
    first_token_ms: 25000, duration_ms: 90000, end_to_end_first_output_ms: null, ip_address: null, user_agent: null, upstream_request_id: null }),
  rec(3, { source: 'error', actual_cost: null, input_tokens: null, output_tokens: null, result: 3, group: null, group_id: null,
    account: null, first_token_ms: null, duration_ms: null, request_id: null }),
  rec(4, { billing_mode: 'image', image_count: 2, image_size: '1K', group: { id: 10, name: 'Gem', platform: 'gemini', rate_multiplier: 1.5, subscription_type: 'subscription' },
    stream: false, request_type: 'sync', reasoning_effort: null, ip_address: '10.0.0.4' }),
]
// Round 18: every one-field column of the admin list (usageColumns.ts), the IP and its region last.
const COLUMNS = (() => {
  const all = adminUsageColumns((key) => key, { tokenSpeed: true })
  const tail = ['ip_address', 'ip_geo']
  return [...all.filter((c) => !tail.includes(c.key)), ...all.filter((c) => tail.includes(c.key))]
})()
const ADMIN = { viewer: 'admin', showEndToEnd: true, showFallbackOrigin: true, showTokenSpeed: true, showCacheHitRate: true, columns: COLUMNS }

/** A desktop at `width`, mouse-first or touch-first (min-width queries by width). */
const setMedia = (width: number, mouseFirst = true) => vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
  const min = /min-width:\s*(\d+)px/.exec(query)
  const max = /max-width:\s*(\d+)px/.exec(query)
  return {
    matches: query.includes('hover: hover') ? mouseFirst : query.includes('pointer: coarse') ? !mouseFirst : min ? width >= Number(min[1]) : max ? width <= Number(max[1]) : true,
    media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn()
  } as unknown as MediaQueryList
})

const mountTable = (data: Rec[], props: Rec = ADMIN) =>
  mount(UsageTable, { props: { data: data as never, ...props } as never, global: { stubs: { Teleport: true } }, attachTo: document.body })

/** A row as markup, independent of how it got there: attributes sorted, Vue's comment placeholders and empty attributes out. */
function canon(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (!(node instanceof Element)) return ''
  const attrs = [...node.attributes]
    .filter((a) => !a.name.startsWith('data-v-') && !(a.value === '' && (a.name === 'style' || a.name === 'class')))
    .map((a) => `${a.name}="${a.value.replace(/\s+/g, ' ').trim()}"`)
    .sort()
  return `<${node.localName} ${attrs.join(' ')}>${[...node.childNodes].map(canon).join('')}</${node.localName}>`
}
const rowsOf = (w: { element: Element }) => [...w.element.ownerDocument.querySelectorAll<HTMLTableRowElement>('tbody tr')]
const rowOf = (key: string) => document.querySelector<HTMLTableRowElement>(`tbody tr[data-row-id="${key}"]`)!

beforeEach(() => {
  setMedia(1440)
  localStorage.clear()
})
enableAutoUnmount(afterEach)
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('UsageTable rows keyed by record (round 19)', () => {
  /** The records as a refresh brings them: new objects, the same values. */
  const again = (records: Rec[]) => records.map((r) => ({ ...r }))
  it.each([
    ['a sort (the same records in another order)', VARIED, [VARIED[2], VARIED[0], VARIED[3], VARIED[1]]],
    ['new records arriving on top (a live refresh)', VARIED, [rec(21, VARIED[1]), rec(22)].map((r, i) => ({ ...r, id: 21 + i })).concat(again(VARIED))],
    ['a page (other records)', VARIED, [rec(11, VARIED[3]), rec(12, { ...VARIED[2], id: 12 }), rec(13, { ...VARIED[1], id: 13 }), rec(14)].map((r, i) => ({ ...r, id: 11 + i }))],
    ['a shorter page', VARIED, [VARIED[3], VARIED[1]]],
  ])('keeps each record in its own row element through %s, and each row reads as a fresh row of its record', async (_name, before, after) => {
    for (const mouseFirst of [true, false]) {
      setMedia(1440, mouseFirst)
      const keyed = mountTable(before)
      await nextTick()
      const byKey = new Map(rowsOf(keyed).map((tr) => [tr.dataset.rowId, tr]))
      await keyed.setProps({ data: after as never })
      await nextTick()
      const now = rowsOf(keyed)
      expect(now).toHaveLength(after.length)
      // A record still on the page keeps its row element; a new record gets a new one (never another record's).
      for (const tr of now) {
        const own = byKey.get(tr.dataset.rowId)
        if (own) expect(tr).toBe(own)
        else expect([...byKey.values()]).not.toContain(tr)
      }
      const keyedMarkup = now.map(canon)
      keyed.unmount()
      document.body.innerHTML = ''
      // …and each one is exactly what a fresh table renders for its record, in every cell.
      const fresh = mountTable(after)
      await nextTick()
      expect(keyedMarkup).toEqual(rowsOf(fresh).map(canon))
      fresh.unmount()
      document.body.innerHTML = ''
    }
  })

  it('adds only the new rows when records arrive on top: the rows already on screen are not touched', async () => {
    const w = mountTable(VARIED)
    await nextTick()
    const before = rowsOf(w)
    const body = before[0].parentElement!
    const records: MutationRecord[] = []
    const observer = new MutationObserver((list) => records.push(...list))
    observer.observe(body, { childList: true, subtree: true, characterData: true })
    await w.setProps({ data: [rec(31), rec(32)].concat(again(VARIED)) as never })
    await nextTick()
    records.push(...observer.takeRecords())
    observer.disconnect()
    // The two new rows are inserted above the others; no row is removed, nothing inside the old rows changes.
    const added = records.flatMap((r) => [...r.addedNodes]).filter((n) => n instanceof HTMLTableRowElement)
    expect(added.map((tr) => (tr as HTMLElement).dataset.rowId)).toEqual(['usage:31', 'usage:32'])
    expect(records.flatMap((r) => [...r.removedNodes]).filter((n) => n instanceof Element)).toHaveLength(0)
    expect(records.filter((r) => before.some((tr) => tr.contains(r.target)))).toHaveLength(0)
    expect(rowsOf(w).slice(2)).toEqual(before)
  })

  it('an IP lookup answered after a sort lands on its record\'s row, not on the place it was asked from', async () => {
    const pending = new Map<string, (body: unknown) => void>()
    vi.stubGlobal('fetch', vi.fn((url: string) => new Promise((resolve) => {
      const ip = decodeURIComponent(/\/geo\/(.+)\.json/.exec(url)![1])
      pending.set(ip, (body) => resolve({ ok: true, json: async () => body }))
    })))
    const a = rec(41, { ip_address: '198.51.100.41' })
    const b = rec(42, { ip_address: '198.51.100.42' })
    const w = mountTable([a, b])
    await nextTick()
    // The IP and its region are the last two columns (round 18: two cells; the table's blank comes after them).
    const cells = (tr: Element) => [...tr.querySelectorAll('td:not(.dt-filler)')]
    const ipCell = (tr: Element) => cells(tr).pop()!
    const addrCell = (tr: Element) => cells(tr).slice(-2)[0]
    // Ask for the first row's region, then sort before the answer comes back.
    ;(ipCell(rowsOf(w)[0]).querySelector('button') as HTMLButtonElement).click()
    await nextTick()
    expect(ipCell(rowsOf(w)[0]).textContent).toContain('usage.ipGeo.fetching')
    await w.setProps({ data: [b, a] as never })
    await nextTick()
    // The first row now shows b: b was never asked for.
    expect(rowsOf(w)[0].getAttribute('data-row-id')).toBe('usage:42')
    expect(addrCell(rowsOf(w)[0]).textContent).toContain('198.51.100.42')
    expect(ipCell(rowsOf(w)[0]).textContent).toContain('usage.ipGeo.fetch')
    expect(ipCell(rowsOf(w)[0]).textContent).not.toContain('usage.ipGeo.fetching')
    expect(ipCell(rowsOf(w)[1]).textContent).toContain('usage.ipGeo.fetching')
    pending.get('198.51.100.41')!({ ip: '198.51.100.41', country_code: 'US', region: 'Oregon', city: 'Portland' })
    await vi.waitFor(() => expect(ipCell(rowOf('usage:41')).textContent).toContain('US · Oregon · Portland'))
    expect(ipCell(rowOf('usage:42')).textContent).not.toContain('Portland')
    expect(ipCell(rowOf('usage:42')).textContent).toContain('usage.ipGeo.fetch')
  })

  it('keeps the focus on its record\'s control when records arrive above its row; never on another record\'s', async () => {
    const w = mountTable(VARIED)
    await nextTick()
    const tier = (tr: Element) => tr.querySelector<HTMLButtonElement>('[data-testid="usage-tier-details"]')!
    const focused = tier(rowOf('usage:1'))
    focused.focus()
    expect(document.activeElement).toBe(focused)
    // A refresh with the same records keeps the focus where it is.
    await w.setProps({ data: again(VARIED) as never })
    await nextTick()
    expect(document.activeElement).toBe(focused)
    // New records arrive on top: the focused control is still its record's, in its record's row (now the third).
    await w.setProps({ data: [rec(51), rec(52)].concat(again(VARIED)) as never })
    await nextTick()
    expect(document.activeElement).toBe(focused)
    expect(rowsOf(w)[2]).toBe(rowOf('usage:1'))
    expect(rowOf('usage:1').contains(focused)).toBe(true)
    // A sort moves the record's row: wherever the focus ends up, it is never on a control of another record.
    await w.setProps({ data: [VARIED[1], VARIED[0], VARIED[2], VARIED[3]] as never })
    await nextTick()
    const active = document.activeElement as HTMLElement
    expect(active === document.body || rowOf('usage:1').contains(active)).toBe(true)
  })

  it('closes a hover tip when the rows change under it (a sort)', async () => {
    const w = mountTable(VARIED)
    await nextTick()
    await w.find('[data-testid="usage-tier-details"]').trigger('mouseenter')
    await nextTick()
    expect(document.body.textContent).toContain('$0.010000')
    await w.setProps({ data: [VARIED[1], VARIED[0], VARIED[2], VARIED[3]] as never })
    await nextTick()
    // The cost tip goes when the rows change under it (UsageTable's own rule); pointing at an icon again shows its record's.
    expect(w.findAll('.fixed.z-\\[9999\\]')).toHaveLength(0)
  })

  it('returns focus from a dialog to its opener after records arrived above its row and the rows were re-sorted', async () => {
    const w = mountTable(VARIED)
    await nextTick()
    const opener = rowOf('usage:1').querySelector<HTMLButtonElement>('[data-testid="usage-tier-details"]')!
    opener.focus()
    opener.click()
    // The click's task ends (a press under way decides nothing about the focus once it is over).
    await new Promise((resolve) => setTimeout(resolve))
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    // New records on top, then a sort: record 1 keeps its row element, and the opener in it.
    await w.setProps({ data: [rec(61), rec(62)].concat(again(VARIED)) as never })
    await nextTick()
    await w.setProps({ data: [VARIED[1], VARIED[2], VARIED[0], VARIED[3], rec(61), rec(62)] as never })
    await nextTick()
    expect(rowsOf(w)[0].getAttribute('data-row-id')).toBe('usage:2')
    expect(rowsOf(w)[0].contains(opener)).toBe(false)
    expect(rowOf('usage:1').contains(opener)).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    await nextTick()
    const active = document.activeElement as HTMLElement
    expect(active.getAttribute('data-testid')).toBe('usage-tier-details')
    expect(active.closest('tr')!.getAttribute('data-row-id')).toBe('usage:1')
  })

  it('keeps an open detail dialog and the open row with their record through a sort', async () => {
    setMedia(1440, false)
    const open = ref<Rec | null>(null)
    const Page = defineComponent({
      setup: () => () =>
        h(UsageTable, {
          ...ADMIN,
          data: data.value,
          rowOpen: true,
          // As the admin page: the open row is marked by its record's id, never by its place.
          rowClass: (row: Rec) => (open.value && open.value.id === row.id ? 'is-active' : undefined),
          onOpen: (row: Rec) => { open.value = row }
        } as never)
    })
    const data = ref<Rec[]>(VARIED)
    const w = mount(Page, { global: { stubs: { Teleport: true } }, attachTo: document.body })
    await nextTick()
    ;(rowOf('usage:1').querySelector('[data-testid="usage-detail-open"]') as HTMLButtonElement).click()
    await nextTick()
    expect(open.value?.id).toBe(1)
    expect(rowsOf(w)[0].classList.contains('is-active')).toBe(true)
    const openRow = rowOf('usage:1')
    data.value = [VARIED[3], VARIED[2], VARIED[1], VARIED[0]]
    await nextTick()
    // The highlight moved with record 1 (its own row element) to the last row; the first row (record 4) is not marked.
    expect(open.value?.id).toBe(1)
    expect(rowsOf(w)[0].classList.contains('is-active')).toBe(false)
    expect(rowOf('usage:1').classList.contains('is-active')).toBe(true)
    expect(rowsOf(w)[3]).toBe(rowOf('usage:1'))
    expect(rowOf('usage:1')).toBe(openRow)
    // New records on top: the open row stays its record's, still marked; the new rows are not.
    data.value = [rec(71), ...data.value]
    await nextTick()
    expect(rowOf('usage:1')).toBe(openRow)
    expect(openRow.classList.contains('is-active')).toBe(true)
    expect(rowsOf(w)[0].classList.contains('is-active')).toBe(false)
  })

  it('shows the detail dialog of the record it was opened for, whatever the row shows after a sort', async () => {
    setMedia(1440, false)
    const w = mountTable(VARIED, { ...ADMIN })
    await nextTick()
    ;(rowOf('usage:2').querySelector('[data-testid="usage-detail-open"]') as HTMLButtonElement).click()
    await nextTick()
    const detail = () => document.querySelector('[data-testid="usage-request-detail"]')!
    expect(detail().textContent).toContain('model-2')
    await w.setProps({ data: [VARIED[0], VARIED[3], VARIED[2], VARIED[1]] as never })
    await nextTick()
    expect(detail().textContent).toContain('model-2')
    expect(detail().textContent).not.toContain('model-4')
  })
})

describe('the live usage records (G4, round 19 keyed rows): shallow records, updates on the right row', () => {
  const getId = (row: Rec) => `${row.source ?? 'usage'}:${row.id}`

  it('writes a live update into its record\'s own row after a sort and new records on top', async () => {
    let served: Rec[] = VARIED
    const scope = effectScope()
    const table = scope.run(() => useLiveTable<Rec>({
      getId,
      fetchPage: async () => ({ items: served.map((r) => structuredClone(r)), total: served.length }),
      membershipIntervalMs: 0,
      shallowRows: true
    }))!
    const Page = defineComponent({ setup: () => () => h(UsageTable, { ...ADMIN, data: table.rows.value } as never) })
    await table.reload()
    const w = mount(Page, { global: { stubs: { Teleport: true } }, attachTo: document.body })
    await nextTick()
    // Each record is reactive by its own fields only; its nested values are plain.
    expect(isReactive(table.rows.value[0])).toBe(true)
    expect(isReactive(table.rows.value[0].user)).toBe(false)
    const own = new Map(rowsOf(w).map((tr) => [tr.dataset.rowId, tr]))
    served = [rec(81), VARIED[3], VARIED[0], VARIED[2], VARIED[1]]
    await table.reload()
    await nextTick()
    // Each record kept its own row element; the new record has a new one, on top.
    expect(rowsOf(w)[0].getAttribute('data-row-id')).toBe('usage:81')
    expect(rowOf('usage:4')).toBe(own.get('usage:4'))
    expect(rowOf('usage:1')).toBe(own.get('usage:1'))
    // A live update of record 1 (now in the third row) and of its nested user, replaced whole.
    table.mergeRows([['usage:1', { model: 'model-1-live', user: { id: 101, email: 'renamed@example.com' } }]])
    await nextTick()
    expect(rowOf('usage:1')).toBe(rowsOf(w)[2])
    expect(rowOf('usage:1').textContent).toContain('model-1-live')
    expect(rowOf('usage:1').textContent).toContain('renamed')
    // The rows around it (record 4 above, the new record on top) are untouched.
    for (const key of ['usage:4', 'usage:81']) {
      expect(rowOf(key).textContent).not.toContain('model-1-live')
      expect(rowOf(key).textContent).not.toContain('renamed')
    }
    w.unmount()
    scope.stop()
  })
})
