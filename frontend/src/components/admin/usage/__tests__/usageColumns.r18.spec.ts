// Round 18 (G1 一列一字段, decision 8, D4, the migration rule): the usage lists' columns, their defaults and the move of a
// saved column choice to the new keys.
import { afterEach, describe, expect, it } from 'vitest'
import {
  ADMIN_ERROR_DEFAULT_HIDDEN,
  ADMIN_USAGE_DEFAULT_VISIBLE,
  ADMIN_USAGE_SPLITS,
  USER_ERROR_DEFAULT_HIDDEN,
  USER_USAGE_DEFAULT_VISIBLE,
  adminErrorColumns,
  adminUsageColumns,
  applyColumnSplits,
  fitsLines,
  migrateAdminUsageHidden,
  migrateUserUsageHidden,
  userErrorColumns,
  userUsageColumns,
  versionedColumnMigration,
} from '../usageColumns'

const t = (key: string) => key
const keys = (cols: { key: string }[]) => cols.map((c) => c.key)

afterEach(() => localStorage.clear())

describe('the usage lists\' columns (G1)', () => {
  it('gives the admin list one field a column, the composites the owner allowed, the numbers right', () => {
    const cols = adminUsageColumns(t, { tokenSpeed: true })
    expect(keys(cols)).toEqual([
      'email', 'user_id', 'api_key', 'account', 'result', 'switches', 'model', 'upstream_model', 'reasoning_effort',
      'upstream_reasoning_effort', 'inbound_endpoint', 'upstream_endpoint', 'group', 'served_group', 'stream',
      'native_compaction', 'billing_mode', 'tokens', 'cost', 'latency', 'token_speed', 'created_at', 'ip_address', 'ip_geo',
      'request_id', 'upstream_request_id', 'user_agent',
    ])
    const right = cols.filter((c) => c.align === 'right').map((c) => c.key)
    expect(right).toEqual(['switches', 'tokens', 'cost', 'latency', 'token_speed'])
    // no column takes the spare width (G2): nothing flexes
    expect(cols.some((c) => 'flex' in c)).toBe(false)
    // the output speed is a column only where the site shows it
    expect(keys(adminUsageColumns(t, { tokenSpeed: false }))).not.toContain('token_speed')
  })

  it('caps the columns that may wrap at natural breaks (G4), the rest stay on one line', () => {
    const wraps = Object.fromEntries(adminUsageColumns(t, { tokenSpeed: false }).filter((c) => c.wrap).map((c) => [c.key, c.wrap]))
    expect(wraps).toEqual({
      email: 180, api_key: 150, account: 130, model: 150, upstream_model: 150, inbound_endpoint: 130, upstream_endpoint: 130,
      group: 170, request_id: 200, upstream_request_id: 200, user_agent: 320,
    })
  })

  it('defaults the admin list to decision 8: 邮箱 | 账号 | 模型 | 分组 | Token | 费用 | 延迟 | 时间', () => {
    expect([...ADMIN_USAGE_DEFAULT_VISIBLE]).toEqual(['account', 'model', 'group', 'tokens', 'cost', 'latency'])
  })

  it('defaults the user list to D4: API 密钥 | 模型 | 入站端点 | 分组 | 类型 | Token | 费用 | 延迟 | 时间', () => {
    expect([...USER_USAGE_DEFAULT_VISIBLE]).toEqual(['api_key', 'model', 'inbound_endpoint', 'group', 'stream', 'tokens', 'cost', 'latency'])
    const cols = userUsageColumns(t, { tokenSpeed: false })
    expect(keys(cols)).toEqual([
      'api_key', 'model', 'reasoning_effort', 'inbound_endpoint', 'group', 'stream', 'native_compaction', 'billing_mode',
      'tokens', 'cost', 'latency', 'created_at', 'ip_address', 'ip_geo', 'user_agent',
    ])
  })

  it('splits the error lists one field a column, the level, the HTTP code and the request type apart', () => {
    const admin = adminErrorColumns(t)
    expect(keys(admin)).toEqual([
      'email', 'user_id', 'api_key', 'account', 'platform', 'model', 'upstream_model', 'inbound_endpoint', 'upstream_endpoint',
      'group', 'type', 'category', 'severity', 'status', 'request_type', 'message', 'created_at', 'user_agent', 'client_ip',
      'ip_geo', 'actions',
    ])
    expect(admin.find((c) => c.key === 'status')!.align).toBe('right')
    expect(admin.find((c) => c.key === 'message')!.wrap).toBe(280)
    expect(keys(admin).filter((k) => !ADMIN_ERROR_DEFAULT_HIDDEN.includes(k as never))).toEqual([
      'email', 'account', 'model', 'type', 'category', 'severity', 'status', 'message', 'created_at', 'actions',
    ])
    const user = userErrorColumns(t)
    expect(keys(user)).toEqual(['key_name', 'model', 'endpoint', 'client_ip', 'ip_geo', 'group', 'type', 'platform', 'category', 'status', 'message', 'created_at', 'user_agent'])
    expect(keys(user).filter((k) => !USER_ERROR_DEFAULT_HIDDEN.includes(k as never))).toEqual([
      'key_name', 'model', 'endpoint', 'group', 'category', 'status', 'message', 'created_at',
    ])
  })
})

describe('moving a saved column choice to the new keys', () => {
  it('shows an old visible column as its primary part, and starts the split-out parts hidden', () => {
    const hidden = applyColumnSplits(new Set(['endpoint']), ADMIN_USAGE_SPLITS)
    expect(hidden.has('endpoint')).toBe(false)
    expect(hidden.has('inbound_endpoint')).toBe(true)
    // the user was visible: the e-mail stays visible, the user id starts hidden
    expect(hidden.has('email')).toBe(false)
    expect(hidden.has('user_id')).toBe(true)
    for (const key of ['upstream_endpoint', 'upstream_model', 'ip_geo', 'native_compaction', 'served_group']) expect(hidden.has(key)).toBe(true)
  })

  // The owner's columns: 用户, 账号, 模型, 推理强度, 端点, 分组, 类型, Token, 延迟, 时间 visible.
  it('turns the owner\'s choice into 邮箱, 账号, 模型, 推理强度, 入站端点, 分组, 类型, Token, 延迟, 时间', () => {
    const hidden = new Set(['api_key', 'billing_mode', 'cost', 'ip_address', 'request_id', 'upstream_request_id', 'user_agent'])
    migrateAdminUsageHidden(hidden, 'upstream-request-id-hidden-by-default')
    const visible = keys(adminUsageColumns(t, { tokenSpeed: true })).filter((k) => !hidden.has(k))
    expect(visible).toEqual(['email', 'account', 'model', 'reasoning_effort', 'inbound_endpoint', 'group', 'stream', 'tokens', 'latency', 'created_at'])
  })

  it('moves the user list\'s endpoint to the inbound endpoint, its new parts hidden', () => {
    const hidden = new Set<string>(['user_agent'])
    migrateUserUsageHidden(hidden)
    const visible = keys(userUsageColumns(t, { tokenSpeed: true })).filter((k) => !hidden.has(k))
    expect(visible).toEqual(['api_key', 'model', 'reasoning_effort', 'inbound_endpoint', 'group', 'stream', 'billing_mode', 'tokens', 'cost', 'latency', 'created_at', 'ip_address'])
  })

  it('runs once per saved set (by its version) and never on a set saved after it', () => {
    let runs = 0
    // nothing saved: the version is marked current at once
    const fresh = versionedColumnMigration('k', 'k-version', 'v2', () => runs++)
    expect(localStorage.getItem('k-version')).toBe('v2')
    expect(fresh(new Set())).toBe(false)
    expect(runs).toBe(0)
    // a set saved under an older version: migrated once, then current
    localStorage.setItem('k', '[]')
    localStorage.setItem('k-version', 'v1')
    const migrate = versionedColumnMigration('k', 'k-version', 'v2', (_hidden, from) => {
      runs++
      expect(from).toBe('v1')
    })
    expect(migrate(new Set())).toBe(true)
    expect(migrate(new Set())).toBe(false)
    expect(runs).toBe(1)
  })
})

describe('two lines at most (G5)', () => {
  // Without layout (jsdom) the check falls back to its estimate; in a browser it measures (below).
  it('without layout: lets a short message stay in its cell and sends a long one to the detail (the estimate)', () => {
    expect(fitsLines('upstream said: overloaded', 280)).toBe(true)
    expect(fitsLines('x'.repeat(70), 280)).toBe(true)
    expect(fitsLines('x'.repeat(90), 280)).toBe(false)
    // a CJK character counts twice
    expect(fitsLines('余额不足'.repeat(9), 280)).toBe(true)
    expect(fitsLines('余额不足'.repeat(12), 280)).toBe(false)
  })

  // R18 fix (R-logic #11 / R-rules F10): in a browser the message is laid out as the cell shows it (BreakText, breaks at
  // spaces only) inside the column's width, and its line boxes are counted — three whole words that each take a line
  // do not fit two lines, though their character count is well inside the old estimate. A fake layout stands in for
  // Chromium here: 8px a character, lines broken only at spaces.
  it('measures the rendered lines: words that need three lines, or a piece wider than the column, do not fit', () => {
    const CH = 8
    const original = Element.prototype.getClientRects
    const scroll = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth')
    const layout = (el: Element) => {
      const width = parseFloat((el.closest('div') as HTMLElement).style.width)
      const words = (el.textContent ?? '').replace(/\u200b/g, '').split(' ')
      let lines = 1
      let x = 0
      let widest = 0
      for (const word of words) {
        const w = word.length * CH
        if (x > 0 && x + w > width) {
          lines++
          x = 0
        }
        x += w + CH
        widest = Math.max(widest, w)
      }
      return { lines, widest }
    }
    Element.prototype.getClientRects = function (this: Element) {
      if (!this.classList.contains('bt')) return original.call(this)
      const { lines } = layout(this)
      return Array.from({ length: lines }, (_, i) => ({ top: i * 20, bottom: i * 20 + 20, height: 20, width: 10, left: 0, right: 10 })) as unknown as DOMRectList
    }
    Object.defineProperty(Element.prototype, 'scrollWidth', {
      configurable: true,
      get(this: Element) {
        const bt = this.querySelector?.('.bt')
        if (!bt) return 0
        const width = parseFloat((this as HTMLElement).style.width)
        return Math.max(width, layout(bt).widest)
      },
    })
    try {
      const three = 'UPSTREAM_TIMEOUT_ERROR PROVIDER_DISCONNECTED RETRIES_EXHAUSTED'
      // (the old estimate let it through)
      expect(three.length).toBeLessThan((260 / 6.5) * 2 * 0.9)
      expect(fitsLines(three, 260)).toBe(false)
      expect(fitsLines('UPSTREAM_TIMEOUT_ERROR PROVIDER_DISCONNECTED', 260)).toBe(true)
      expect(fitsLines('upstream said: overloaded', 260)).toBe(true)
      // one piece wider than the column (no space to break at): the cell would grow past its cap — not a fit
      expect(fitsLines('x'.repeat(40), 260)).toBe(false)
      // nothing is left in the page
      expect(document.body.querySelector('.bt')).toBeNull()
    } finally {
      Element.prototype.getClientRects = original
      if (scroll) Object.defineProperty(Element.prototype, 'scrollWidth', scroll)
      else delete (Element.prototype as unknown as Record<string, unknown>).scrollWidth
    }
  })
})
