// Round 17 (owner: the endpoint column broke its own label, "入\n站:", and its paths mid-word, "streamGenerateCo\nntent"):
// each line is a label | path grid; the label never wraps; the path may break only after "/" or ":" (a <wbr> there),
// never anywhere; the cap holds "入站: /v1beta/models:streamGenerateContent" on one line (measured in the browser:
// 278px at the table's 13px, see UsageTable.vue .ut-ep).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import UsageTable from '../UsageTable.vue'

vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

const row = {
  id: 9, source: 'usage', result: 1, request_id: 'r-1', created_at: new Date().toISOString(),
  user_id: 12, user: { id: 12, email: 'alice@example.com' }, model: 'gemini-3-pro',
  inbound_endpoint: '/v1beta/models:streamGenerateContent', upstream_endpoint: '/v1/chat/completions',
}
const DataTableStub = {
  props: ['data'],
  template: '<div><div v-for="row in data" :key="row.id"><slot name="cell-endpoint" :row="row" :value="row.endpoint" /></div></div>'
}
const mountCell = (props: Record<string, unknown>, data: Record<string, unknown> = row) =>
  mount(UsageTable, {
    props: { data: [data] as never, columns: [], viewer: 'admin', ...props },
    global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    attachTo: document.body,
  }).get('[data-testid="usage-endpoint"]')

/** A path's pieces as the cell lays them: the text between its <wbr>s. */
/** A path cell's pieces between its <wbr>s, read from the DOM (no markup parsing): text and elements add to the current
 *  piece, a <wbr> starts the next one, Vue's comment placeholders are skipped. */
const pieces = (el: Element) => {
  const out = ['']
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.COMMENT_NODE) continue
    if (node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === 'WBR') out.push('')
    else out[out.length - 1] += node.textContent ?? ''
  }
  return out
}

enableAutoUnmount(afterEach)
afterEach(() => { document.body.innerHTML = '' })

describe('UsageTable endpoint cell (round 17)', () => {
  it('lays each line as a nowrap label and a path that breaks only after "/" or ":"', () => {
    const ep = mountCell({})
    expect(ep.classes()).toContain('ut-ep')
    const lines = ep.findAll('.ut-ep__line')
    expect(lines).toHaveLength(2)
    expect(lines.map((l) => l.get('.ut-ep__k').text())).toEqual(['usage.inbound:', 'usage.upstream:'])
    expect(pieces(lines[0].get('.ut-ep__v').element)).toEqual(['/v1beta/', 'models:', 'streamGenerateContent'])
    expect(pieces(lines[1].get('.ut-ep__v').element)).toEqual(['/v1/', 'chat/', 'completions'])
    // the old one-run line that broke anywhere, label included, is gone
    expect(ep.html()).not.toContain('wrap-anywhere')
    expect(ep.classes()).not.toContain('max-w-[240px]')
  })

  it('writes a shared path once, the user page only the inbound line, and "—" for a missing path', () => {
    const same = mountCell({}, { ...row, upstream_endpoint: ' /v1beta/models:streamGenerateContent ' })
    expect(same.findAll('.ut-ep__line').map((l) => l.text())).toEqual(['usage.inbound / usage.upstream:/v1beta/models:streamGenerateContent'])
    const user = mountCell({ viewer: 'user', showUpstreamEndpoint: false, showAccountBilling: false })
    expect(user.findAll('.ut-ep__line').map((l) => l.get('.ut-ep__k').text())).toEqual(['usage.inbound:'])
    const missing = mountCell({}, { ...row, upstream_endpoint: '' })
    expect(missing.findAll('.ut-ep__v').map((v) => v.text())).toEqual(['/v1beta/models:streamGenerateContent', '—'])
    // a single slash is a whole path: no lone "/" piece
    const root = mountCell({}, { ...row, inbound_endpoint: '/', upstream_endpoint: '/v1/messages' })
    expect(root.findAll('.ut-ep__v').map((v) => pieces(v.element))).toEqual([['/'], ['/v1/', 'messages']])
  })

  it('keeps each piece one unbreakable run, so a hyphen inside a piece is never a break (review, round 17)', () => {
    const ep = mountCell({}, { ...row, inbound_endpoint: '/v1beta/models/production-gemini-regional-stream-endpoint:streamGenerateContent' })
    const runs = ep.findAll('.ut-ep__v')[0].findAll('.ut-ep__p').map((r) => r.text())
    expect(runs).toEqual(['/v1beta/', 'models/', 'production-gemini-regional-stream-endpoint:', 'streamGenerateContent'])
  })

  it('styles the grid: labels nowrap, pieces nowrap (breaks only at the <wbr>s), the cap at 320px unless one piece is longer', () => {
    const src = readFileSync(resolve(__dirname, '../UsageTable.vue'), 'utf8')
    const rule = (sel: string) => new RegExp(`\\${sel}\\s*\\{([^}]*)\\}`).exec(src)?.[1] ?? ''
    expect(rule('.ut-ep')).toMatch(/display:\s*grid/)
    expect(rule('.ut-ep')).toMatch(/grid-template-columns:\s*max-content auto/)
    expect(rule('.ut-ep')).toMatch(/max-width:\s*320px/)
    expect(rule('.ut-ep__line')).toMatch(/display:\s*contents/)
    expect(rule('.ut-ep__k')).toMatch(/white-space:\s*nowrap/)
    expect(rule('.ut-ep')).toMatch(/min-width:\s*min-content/)
    expect(rule('.ut-ep__p')).toMatch(/white-space:\s*nowrap/)
    expect(rule('.ut-ep__v')).not.toMatch(/anywhere/)
  })
})
