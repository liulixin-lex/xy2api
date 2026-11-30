import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import UpstreamBalanceCell from '@/components/account/UpstreamBalanceCell.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const src = resolve(__dirname, '../../..')
/** The stylesheet of a .css file or of a .vue file's <style> blocks, comments dropped. */
function cssOf(path: string): string {
  const text = readFileSync(resolve(src, path), 'utf8')
  const css = path.endsWith('.vue') ? [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n') : text
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}
/** The declarations of every rule whose selector list is exactly `selector` (outside or inside @media). */
function rules(css: string, selector: string): string[] {
  const out: string[] = []
  for (const [, head, body] of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) if (head.trim() === selector) out.push(body)
  return out
}

// Round 11 D1 (less noise): one separation per region. A filled block draws no line around itself, counters inside a
// sheet stand open, an empty value draws no affordance line, and a cell head keeps its buttons together.
describe('quieter admin surfaces (round 11 D1)', () => {
  it('lets the risk page\'s counters stand open on the runtime sheet, no grid of boxed cells', () => {
    const css = cssOf('views/admin/RiskControlView.vue')
    const grid = rules(css, '.rc-nums').join('\n')
    const cell = rules(css, '.rc-nums__cell').join('\n')
    expect(grid).toMatch(/display: grid/)
    expect(grid).toMatch(/gap: 14px 24px/)
    expect(grid + cell).not.toMatch(/border/)
  })

  it('marks a code in a list by its recessed ground alone, without a hairline around it', () => {
    const pill = rules(cssOf('components/admin/commerceDesk/commerceDesk.css'), '.cd-code--pill .cd-code__t').join('\n')
    expect(pill).toMatch(/background: var\(--surface-recessed\)/)
    expect(pill).not.toMatch(/box-shadow|border:/)
  })

  it('draws no dotted line under the dash of a balance that has not been read, and keeps the line under a figure', () => {
    const css = cssOf('components/account/UpstreamBalanceCell.vue')
    expect(rules(css, '.ubal').join('\n')).toMatch(/border-bottom: 1px dotted/)
    expect(rules(css, '.ubal--none').join('\n')).toMatch(/border-bottom-color: transparent/)
    const pending = mount(UpstreamBalanceCell, { props: { item: { account_id: 1, state: 'pending', amount_usd: null, unlimited: false, basis: 'wallet', upstream_kind: 'sub2api', reason: null, observed_at: null, last_attempt_at: null } as never, now: Date.now() } })
    const value = pending.get('[data-testid="upstream-balance-value"]')
    expect(value.text()).toBe('—')
    expect(value.classes()).toEqual(['ubal', 'ubal--none'])
    expect(value.attributes('tabindex')).toBe('0') // its reason is still one hover, focus or tap away
  })

  it('keeps an ops chart head\'s own buttons together on its first line from 1280px', () => {
    const css = cssOf('views/admin/ops/ops.css')
    const media = css.match(/@media \(min-width: 1280px\) \{([^@]*?)\n\}/)
    expect(media).not.toBeNull()
    expect(rules(media![1], ':is(.ops-thr, .ops-errc, .ops-swc) > .cell-head > .cell-head__read').join('')).toMatch(/flex: 1 1 0/)
    expect(rules(media![1], ':is(.ops-thr, .ops-errc, .ops-swc) > .cell-head > .cell-head__spacer').join('')).toMatch(/display: none/)
  })
})
