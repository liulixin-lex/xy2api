import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import OpsErrorLogTable from '../OpsErrorLogTable.vue'
import zhLocale from '@/i18n/locales/zh'
import enLocale from '@/i18n/locales/en'
import type { OpsErrorLog } from '@/api/admin/ops'

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key }),
  }
})

const TooltipStub = { template: '<div><slot /></div>' }
const PaginationStub = { template: '<div class="pagination-stub" />' }

function mountTable(row: Partial<OpsErrorLog>, visibleColumnKeys?: string[]) {
  const base = {
    id: 1,
    created_at: '2026-06-05T23:59:50Z',
    phase: 'upstream',
    type: '',
    error_owner: 'provider',
    error_source: 'upstream_http',
    severity: 'error',
    status_code: 529,
    platform: 'anthropic',
    model: 'claude-opus-4-8',
    resolved: false,
    client_request_id: '',
    request_id: 'req-1',
    message: 'boom',
    user_email: '',
    account_name: '',
    group_name: '',
    ...row,
  } as OpsErrorLog

  return mount(OpsErrorLogTable, {
    props: { rows: [base], total: 1, loading: false, page: 1, pageSize: 20, ...(visibleColumnKeys ? { visibleColumnKeys } : {}) },
    global: { stubs: { 'el-tooltip': TooltipStub, Pagination: PaginationStub } },
  })
}
const ALL_KEYS = ['email', 'user_id', 'api_key', 'account', 'platform', 'model', 'upstream_model', 'inbound_endpoint', 'upstream_endpoint', 'group', 'type', 'category', 'severity', 'status', 'request_type', 'message', 'created_at', 'user_agent', 'client_ip', 'ip_geo', 'actions']

describe('OpsErrorLogTable user/api-key/account columns', () => {
  // 回归:上游错误行(phase=upstream, owner=provider)以前在单一「用户」列里只显示账号、丢失用户。Round 18 (G1): the
  // e-mail, the user id, the key and the account are a column each, all visible together when chosen.
  it('renders the e-mail, user id, api key and account in separate columns for an upstream row', () => {
    const wrapper = mountTable({
      user_id: 2,
      user_email: 'alice@test.com',
      api_key_id: 5,
      api_key_name: 'my-key',
      account_id: 9,
      account_name: 'acct-A',
    }, ['email', 'user_id', 'api_key', 'account'])

    const cells = wrapper.findAll('tbody td:not(.dt-filler)').map((td) => td.text())
    expect(cells).toEqual(['alice@test.com', '2', 'my-key', 'acct-A'])
  })

  // No ellipsis (G4) and two lines at most (G5): a message that fits two lines of the 280px column is written whole; a
  // longer one is read whole in the detail, the cell's button opening it.
  it('writes a short message whole, plain or JSON, and sends a long one to the detail', async () => {
    expect(mountTable({ message: 'upstream said: overloaded' }).get('[data-testid="error-message"]').text()).toBe('upstream said: overloaded')
    const json = JSON.stringify({ error: { message: 'quota exceeded for this key' } })
    expect(mountTable({ message: json }).get('[data-testid="error-message"]').text()).toBe('quota exceeded for this key')
    const plain = `upstream said: ${'x'.repeat(260)} end`
    const long = mountTable({ message: plain })
    expect(long.find('[data-testid="error-message"]').exists()).toBe(false)
    expect(long.text()).not.toContain('...')
    const more = long.get('[data-testid="error-message-long"]')
    expect(more.text()).toBe('admin.usage.cols.longMessage')
    await more.trigger('click')
    expect(long.emitted('openErrorDetail')).toEqual([[1]])
    expect(long.emitted('rowClick')).toBeUndefined()
  })

  it('shows the deleted badge for a soft-deleted api key', () => {
    const wrapper = mountTable({
      api_key_id: 5,
      api_key_name: 'old-key',
      api_key_deleted: true,
    }, ['api_key'])

    expect(wrapper.text()).toContain('old-key')
    expect(wrapper.text()).toContain('admin.ops.errorLog.keyDeletedBadge')
  })
})

describe('OpsErrorLogTable column order', () => {
  it('puts time and response content first for ops without changing time sorting', async () => {
    const wrapper = mountTable({})
    await wrapper.setProps({ summaryFirst: true })

    const headers = wrapper.findAll('thead th')
    expect(headers.slice(0, 3).map((header) => header.text())).toEqual([
      'admin.ops.errorLog.time',
      'admin.ops.errorLog.message',
      'admin.usage.cols.email',
    ])
    expect(wrapper.findAll('tbody td')[1].text()).toBe('boom')

    await headers[0].trigger('click')
    expect(wrapper.emitted('sort')).toEqual([['created_at', 'asc']])
    wrapper.unmount()
  })

  it('preserves the usage column order and visibility by default', async () => {
    const wrapper = mountTable({})
    await wrapper.setProps({ visibleColumnKeys: ['created_at', 'email', 'message'] })

    // Round 18 (G2): the table's blank at the row's end is not a column of its own.
    expect(wrapper.findAll('thead th:not(.dt-filler)').map((header) => header.text())).toEqual([
      'admin.usage.cols.email',
      'admin.ops.errorLog.message',
      'admin.ops.errorLog.time',
    ])
    wrapper.unmount()
  })

  // Round 18 (G1, decision on the errors tab): one field a column — the default row fits 1536px; the rest is optional.
  it('shows one field a column by default, the optional ones hidden, the HTTP code right-aligned', () => {
    const wrapper = mountTable({})
    expect(wrapper.findAll('thead th:not(.dt-filler)').map((th) => th.text())).toEqual([
      'admin.usage.cols.email', 'admin.ops.errorLog.account', 'admin.ops.errorLog.model', 'admin.ops.errorLog.type',
      'usage.errors.category', 'admin.usage.cols.severity', 'admin.ops.errorLog.status', 'admin.ops.errorLog.message',
      'admin.ops.errorLog.time', '',
    ])
    const status = wrapper.findAll('thead th').find((th) => th.text() === 'admin.ops.errorLog.status')!
    expect(status.classes().join(' ')).toMatch(/text-right/)
  })

  it('writes the level, the HTTP code and the request type in three columns', () => {
    const wrapper = mountTable({ severity: 'P1', status_code: 502, request_type: 2 }, ['severity', 'status', 'request_type'])
    expect(wrapper.get('[data-testid="error-severity"]').text()).toBe('P1')
    expect(wrapper.get('[data-testid="error-status-code"]').text()).toBe('502')
    expect(wrapper.get('[data-testid="error-request-type"]').text()).toBe('admin.ops.errorLog.requestTypeStream')
  })

  it('writes the request and the upstream model, the two endpoints, the IP and its region apart', () => {
    const wrapper = mountTable(
      { requested_model: 'gpt-5', upstream_model: 'gpt-5-2025', inbound_endpoint: '/v1/chat/completions', upstream_endpoint: '/v1/responses', client_ip: '1.2.3.4' },
      ['model', 'upstream_model', 'inbound_endpoint', 'upstream_endpoint', 'client_ip', 'ip_geo']
    )
    expect(wrapper.get('[data-testid="error-model"]').text()).toBe('gpt-5')
    expect(wrapper.get('[data-testid="error-upstream-model"]').text()).toBe('gpt-5-2025')
    expect(wrapper.get('[data-testid="error-inbound-endpoint"]').text()).toBe('/v1/chat/completions')
    expect(wrapper.get('[data-testid="error-upstream-endpoint"]').text()).toBe('/v1/responses')
    const tds = wrapper.findAll('tbody td:not(.dt-filler)')
    expect(tds[4].text()).toBe('1.2.3.4')
    expect(tds[5].text()).not.toContain('1.2.3.4')
  })

  it('offers every column of the shared definition (the usage page\'s column settings use the same keys)', async () => {
    const wrapper = mountTable({}, ALL_KEYS)
    expect(wrapper.findAll('thead th:not(.dt-filler)')).toHaveLength(ALL_KEYS.length)
  })
})

// 防回归:组件用 admin.ops.errorLog.* 命名空间。若 i18n 键写错命名空间(如误放到
// errorDetail),真实 vue-i18n 会回退返回 key 本身 → 界面显示原始路径字符串。
// 这里用真实 locale 校验键确实可解析(返回译文而非 key)。
// 防回归:组件用 admin.ops.errorLog.* 命名空间。若键写错命名空间(如误放到
// errorDetail),界面会显示原始路径字符串而非译文。vitest 的 vue-i18n 为 runtime-only
// (无消息编译器,t() 对任何键都回退返回 key),故直接校验 locale 对象的命名空间含这些键。
describe('OpsErrorLogTable i18n keys exist in the errorLog namespace', () => {
  const locales: Record<string, any> = { zh: zhLocale, en: enLocale }
  for (const [name, msgs] of Object.entries(locales)) {
    it(`has apiKey & keyDeletedBadge for ${name}`, () => {
      const errorLog = msgs?.admin?.ops?.errorLog
      expect(errorLog?.apiKey).toBeTruthy()
      expect(errorLog?.keyDeletedBadge).toBeTruthy()
    })
  }
})

// Re-review item 1: the user is the frozen first column on tablets and phones; a long email must not cover the table.
// Round 18 (G4): the e-mail column wraps inside 180px, before its "@" first (BreakText), never cut.
describe('OpsErrorLogTable user cell width', () => {
  it('wraps the e-mail inside the 180px column at its natural breaks, written in full, the balance entry kept', async () => {
    const email = `${'very-long-mailbox-'.repeat(4)}@example.com`
    const wrapper = mount(OpsErrorLogTable, {
      props: { rows: [{ id: 1, created_at: '2026-06-05T23:59:50Z', user_id: 12, user_email: email } as OpsErrorLog], total: 1, loading: false, page: 1, pageSize: 20, userClickable: true },
      global: { stubs: { 'el-tooltip': TooltipStub, Pagination: PaginationStub } },
    })
    const button = wrapper.get('button[data-testid="error-user-cell"]')
    expect(button.classes()).toContain('oel-email')
    expect(button.text()).toBe(email)
    expect(button.html()).not.toContain('truncate')
    const emailHead = wrapper.findAll('thead th').find((th) => th.text() === 'admin.usage.cols.email')!
    expect(emailHead.exists()).toBe(true)
    expect(button.attributes('title')).toContain(email)
    await button.trigger('click')
    expect(wrapper.emitted('userClick')).toEqual([[12, email]])
  })
})

// Browser acceptance (step 1), items 2 and 5: the details column is 44px with an icon header named for screen readers,
// its button 40×40, its block giving back the extra height.
describe('OpsErrorLogTable details column', () => {
  const mountWith = () => mount(OpsErrorLogTable, {
    props: { rows: [{ id: 9, created_at: '2026-06-05T23:59:50Z' } as OpsErrorLog], total: 1, loading: false, page: 1, pageSize: 20 },
    global: { stubs: { 'el-tooltip': TooltipStub, Pagination: PaginationStub, Icon: true } },
  })

  it('is a 44px column whose header is an icon, its button 40px and named with the time', async () => {
    const wrapper = mountWith()
    const th = wrapper.findAll('th').at(-1)!
    expect(th.classes()).toEqual(expect.arrayContaining(['w-11', 'min-w-11', '!px-0']))
    const header = th.get('[data-testid="error-detail-header"]')
    expect(header.attributes('role')).toBe('img')
    expect(header.attributes('aria-label')).toBe('admin.ops.errorLog.details')
    expect(header.text()).toBe('')
    const button = wrapper.get('[data-testid="error-detail-open"]')
    expect(button.classes()).toEqual(expect.arrayContaining(['h-10', 'w-10']))
    expect(button.attributes('aria-label')).toBe('usage.errors.detail.open')
    expect(button.element.parentElement!.classList.contains('-my-2.5')).toBe(true)
    await button.trigger('click')
    expect(wrapper.emitted('openErrorDetail')).toEqual([[9]])
  })
})

// Round 9: the level, the type and the platform are tags in their own hue again (.hue-tag, 12px); the deleted key 12px.
describe('OpsErrorLogTable badges', () => {
  const mountRow = (row: Partial<OpsErrorLog>, visibleColumnKeys?: string[]) =>
    mount(OpsErrorLogTable, {
      props: { rows: [{ id: 1, created_at: '2026-06-05T23:59:50Z', status_code: 502, ...row } as OpsErrorLog], total: 1, loading: false, page: 1, pageSize: 20, ...(visibleColumnKeys ? { visibleColumnKeys } : {}) },
      global: { stubs: { 'el-tooltip': TooltipStub, Pagination: PaginationStub, Icon: true } },
    })
  const tag = (wrapper: ReturnType<typeof mountRow>, text: string) => wrapper.findAll('span.hue-tag').find((el) => el.text() === text)

  it('draws each level in its hue: P0 red, P1 orange, P2 amber, P3 sky', () => {
    for (const [severity, hue] of [['P0', 'red'], ['P1', 'orange'], ['P2', 'amber'], ['P3', 'sky']]) {
      expect(tag(mountRow({ severity: severity as OpsErrorLog['severity'] }), severity)!.classes()).toContain(`hue-tag--${hue}`)
    }
  })

  it('draws the type in its hue and the platform, by its display name, in the platform colour', () => {
    const wrapper = mountRow({ phase: 'upstream', error_owner: 'provider', platform: 'anthropic' }, ['type', 'platform'])
    expect(tag(wrapper, 'admin.ops.errorLog.typeUpstream')!.classes()).toContain('hue-tag--red')
    expect(tag(wrapper, 'Anthropic')!.attributes('data-pf')).toBe('anthropic')
    // Round 14 ("some capsules are coloured, some still are not"): internal is coloured too, violet
    const internal = mountRow({ phase: 'internal', error_owner: 'platform' })
    expect(tag(internal, 'admin.ops.errorLog.typeInternal')!.classes()).toContain('hue-tag--violet')
  })

  it('reads a phase with an unusual owner as its phase, in the phase colour, not a grey raw name (round 14)', () => {
    for (const [phase, owner, label, hue] of [
      ['request', 'platform', 'admin.ops.errorLog.typeRequest', 'amber'],
      ['routing', 'client', 'admin.ops.errorLog.typeRouting', 'purple'],
      ['auth', 'platform', 'admin.ops.errorLog.typeAuth', 'blue'],
    ]) {
      expect(tag(mountRow({ phase, error_owner: owner }), label)!.classes()).toContain(`hue-tag--${hue}`)
    }
    // a phase the console does not know stays as written, neutral
    expect(tag(mountRow({ phase: 'mystery', error_owner: 'client' }), 'mystery')!.classes()).toEqual(['hue-tag'])
  })

  it('draws the category as a capsule in its colour', () => {
    const wrapper = mountRow({ phase: 'upstream', error_owner: 'provider' })
    const cat = wrapper.find('[data-testid="ops-error-category"]')
    expect(cat.classes()).toContain('cat-tag')
    expect(cat.attributes('data-cat')).toBeTruthy()
  })

  it('writes the deleted key as a small mark after its id, the id once', () => {
    const wrapper = mountRow({ api_key_id: 3, api_key_deleted: true }, ['api_key'])
    const deleted = wrapper.findAll('span').find((el) => el.text() === 'admin.ops.errorLog.keyDeletedBadge')!
    expect(deleted.classes()).toContain('oel-mark')
    expect(wrapper.get('[data-testid="error-api-key"]').text()).toBe('#3admin.ops.errorLog.keyDeletedBadge')
  })
})
