import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import AccountCapacityCell from '../AccountCapacityCell.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
    })
  }
})

const mountCell = (account: Record<string, unknown>) =>
  mount(AccountCapacityCell, {
    attachTo: document.body,
    props: { account: { id: 1, platform: 'openai', type: 'apikey', concurrency: 100, current_concurrency: 8, ...account } as never }
  })
const text = (el: { text: () => string }) => el.text().replace(/\s+/g, '')
/** The chip's v-tip, as the shared tip shows it on hover. */
const tipOf = (el: Element) => {
  vi.useFakeTimers()
  el.dispatchEvent(new Event('mouseenter'))
  vi.advanceTimersByTime(400)
  vi.useRealTimers()
  const tip = document.getElementById('sq-tip')
  const shown = tip && !tip.hidden ? tip.textContent : ''
  el.dispatchEvent(new Event('mouseleave'))
  return shown
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AccountCapacityCell group concurrency', () => {
  it('adds the group concurrency as a third number with a tip when the list is filtered to a group', () => {
    const wrapper = mountCell({ current_group_concurrency: 3 })
    const chip = wrapper.get('[data-cap="concurrency"]')
    expect(wrapper.get('[data-test="capacity-group-current"]').text()).toBe('3')
    expect(text(chip)).toBe('8/100/3')
    expect(tipOf(chip.element)).toBe('admin.accounts.capacity.concurrencyGroup:{"current":8,"max":100,"group":3}')
  })

  it('shows zero for an idle account in the selected group', () => {
    expect(mountCell({ current_group_concurrency: 0 }).get('[data-test="capacity-group-current"]').text()).toBe('0')
  })

  it('keeps two numbers without a tip when no group is selected', () => {
    for (const account of [{}, { current_group_concurrency: null }]) {
      const wrapper = mountCell(account)
      expect(wrapper.find('[data-test="capacity-group-current"]').exists()).toBe(false)
      const chip = wrapper.get('[data-cap="concurrency"]')
      expect(text(chip)).toBe('8/100')
      expect(tipOf(chip.element)).toBe('')
      wrapper.unmount()
    }
  })
})

/** The component's scoped CSS, one rule's body by its selector. */
const css = readFileSync(resolve(__dirname, '../AccountCapacityCell.vue'), 'utf8').split('<style scoped>')[1]
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`)
  return at < 0 ? null : css.slice(at, css.indexOf('}', at))
}

// The same limits as before (7e-14). Round 17 (#7): centred — the concurrency's figure on top, its 64px bar under it,
// then a line per other limit, its short name and its value.
describe('AccountCapacityCell look', () => {
  // Round 18 (G5): at most two lines — the concurrency's capsule over its bar, then one line for the other limits: the
  // most used one, "+N" for the rest (listed in its tip).
  it('keeps the concurrency on top with the only bar and one line under it: the most used other limit, "+N" for the rest', () => {
    const wrapper = mountCell({
      platform: 'anthropic', type: 'oauth', current_concurrency: 3, concurrency: 20,
      window_cost_limit: 30, current_window_cost: 4.2, max_sessions: 5, active_sessions: 2, base_rpm: 60, current_rpm: 12
    })
    // Sessions are 40% used, the window cost 14%, the RPM 20%: the sessions show, the other two fold.
    expect(wrapper.findAll('[data-cap]').map((value) => value.attributes('data-cap'))).toEqual(['concurrency', 'sessions'])
    expect(wrapper.find('svg').exists()).toBe(false)
    // The concurrency is named to screen readers only (the header is just "容量"); the other by its short name.
    expect(wrapper.get('.cap__lead .sr-only').text()).toBe('admin.accounts.capacity.labels.concurrency')
    expect(wrapper.findAll('.cap__l').map((label) => label.text())).toEqual(['admin.accounts.capacity.labels.sessions'])
    // One bar, the concurrency's, between its capsule and the one other line.
    expect(wrapper.findAll('.xy-thin')).toHaveLength(1)
    expect([...wrapper.get('.cap').element.children].map((el) => el.classList[0])).toEqual(['cap__lead', 'xy-thin', 'cap__line'])
    const more = wrapper.get('[data-test="capacity-more"]')
    expect(more.text()).toBe('+2')
    expect(more.attributes('aria-label')).toContain('admin.accounts.capacity.moreLimits')
    // The folded limits' tip: a line each, a whole amount without ".00".
    const folded = tipOf(more.element)
    expect(folded).toContain('admin.accounts.capacity.labels.windowCost $4.20/$30')
    expect(folded).toContain('admin.accounts.capacity.labels.rpm')
    // Only the concurrency: its capsule and its bar.
    const alone = mountCell({})
    expect(alone.findAll('.cap__line')).toHaveLength(0)
    expect(alone.get('[data-cap="concurrency"]').text()).toBe('8/100')
  })

  it('writes a quota line as its name, a space and its value: "总额 $276.43/$500"', () => {
    const line = mountCell({ quota_limit: 500, quota_used: 276.43 }).get('.cap__line')
    expect(line.text()).toBe('admin.accounts.capacity.labels.total $276.43/$500')
    expect(line.get('.cap__l').text()).toBe('admin.accounts.capacity.labels.total')
    expect(line.get('[data-cap="quota_total"]').text()).toBe('$276.43/$500')
  })

  it('tones each limit by use, on the thresholds of the badges before the redesign; nothing in use stays neutral (12.4)', () => {
    const tone = (account: Record<string, unknown>, key: string) => mountCell(account).get(`[data-cap="${key}"]`).attributes('data-tone')
    // Concurrency (round 10, by load): green while low, amber from 70%, red when full; nothing running is faint.
    expect([0, 1, 69, 70, 99, 100].map((n) => tone({ current_concurrency: n }, 'concurrency'))).toEqual(['neutral', 'green', 'green', 'yellow', 'yellow', 'red'])
    // Window cost (limit $30, reserve $10 by default): green, yellow from 80%, orange at the limit, red past the reserve.
    const anthropic = { platform: 'anthropic', type: 'oauth', window_cost_limit: 30 }
    expect([0, 1, 24, 30, 40].map((cost) => tone({ ...anthropic, current_window_cost: cost }, 'window_cost'))).toEqual(['neutral', 'green', 'yellow', 'orange', 'red'])
    // RPM (base 50, buffer 10 by default): tiered turns red past the buffer; sticky-exempt stops at orange.
    const rpm = { ...anthropic, window_cost_limit: 0, base_rpm: 50 }
    expect([40, 50, 60].map((n) => tone({ ...rpm, current_rpm: n }, 'rpm'))).toEqual(['yellow', 'orange', 'red'])
    expect(tone({ ...rpm, rpm_strategy: 'sticky_exempt', current_rpm: 60 }, 'rpm')).toBe('orange')
    // Sessions and quotas: red at the limit, yellow from 80%.
    expect([0, 3, 4, 5].map((n) => tone({ ...anthropic, window_cost_limit: 0, max_sessions: 5, active_sessions: n }, 'sessions'))).toEqual(['neutral', 'green', 'yellow', 'red'])
    expect([0, 10, 80, 100].map((used) => tone({ quota_daily_limit: 100, quota_daily_used: used }, 'quota_daily'))).toEqual(['neutral', 'green', 'yellow', 'red'])
  })

  // Round 18 (owner decision 2): the concurrency's figure is a capsule — monospace digits, the slashes quiet, a 4px wash
  // whose colour follows the bar: grey at zero, green in use, yellow from 70%, red when full. Right-aligned (G3).
  it('writes the concurrency in a capsule tinted like its bar, the slashes quiet; the other line\'s name in the third ink, its value in the second', () => {
    const tone = (n: number) => mountCell({ current_concurrency: n }).get('[data-cap="concurrency"]')
    expect(tone(0).classes()).toContain('cap__pill')
    expect([0, 30, 80, 100].map((n) => tone(n).attributes('data-tone'))).toEqual(['neutral', 'green', 'yellow', 'red'])
    expect(tone(30).findAll('.cap__s').map((slash) => slash.text())).toEqual(['/'])
    expect(rule('.cap__pill')).toMatch(/padding: 1px 7px;/)
    // R-render #16: the other limits' line ends inside the same 7px as the capsule's digits (one figure edge).
    expect(rule('.cap__line')).toMatch(/padding-inline-end: 7px;/)
    expect(rule('.cap__pill')).toMatch(/border-radius: 4px;/)
    expect(rule('.cap__pill')).toMatch(/font-family: var\(--font-mono/)
    expect(rule('.cap__s')).toMatch(/color: var\(--ink-4\);/)
    expect(rule(".cap__pill[data-tone='neutral']")).toMatch(/color: var\(--ink-3\);/)
    expect(rule(".cap__pill[data-tone='green']")).toMatch(/background: var\(--ok-soft\);[\s\S]*color: var\(--ok-ink\);/)
    expect(css).toMatch(/\.cap__pill\[data-tone='yellow'\],\s*\.cap__pill\[data-tone='orange'\] \{\s*background: var\(--warn-soft\);\s*color: var\(--warn-ink\);/)
    expect(rule(".cap__pill[data-tone='red']")).toMatch(/background: var\(--err-soft\);[\s\S]*color: var\(--err-ink\);/)
    expect(rule('.cap__l')).toMatch(/color: var\(--ink-3\);/)
    expect(rule('.cap__line .cap__v')).toMatch(/color: var\(--ink-2\);/)
    expect(rule('.cap__line .cap__v--red')).toMatch(/color: var\(--err-ink\);/)
    // Right-aligned: the capsule, the 64px bar and the line end where the header's label does; the line is one line.
    expect(rule('.cap')).toMatch(/align-items: flex-end;/)
    expect(rule('.cap')).toMatch(/text-align: right;/)
    expect(rule('.cap__bar')).toMatch(/width: 64px;/)
    expect(rule('.cap__line')).toMatch(/white-space: nowrap;/)
  })

  it('keeps a group\'s share as the third number inside the same capsule', () => {
    const pill = mountCell({ current_group_concurrency: 2 }).get('[data-cap="concurrency"]')
    expect(pill.classes()).toContain('cap__pill')
    expect(pill.findAll('.cap__s')).toHaveLength(2)
    expect(pill.get('[data-test="capacity-group-current"]').text()).toBe('2')
  })

  it('draws the bar at the share in use in the value\'s colour: low green, high amber, full red', () => {
    const bar = (account: Record<string, unknown>) => mountCell(account).get('.xy-thin')
    expect(bar({ current_concurrency: 0 }).attributes('data-tone')).toBe('neutral')
    expect(bar({ current_concurrency: 30 }).attributes('data-tone')).toBe('ok')
    expect(bar({ current_concurrency: 80 }).attributes('data-tone')).toBe('warn')
    expect(bar({ current_concurrency: 100 }).attributes('data-tone')).toBe('err')
    expect(bar({ current_concurrency: 50 }).get('i').attributes('style')).toContain('scaleX(0.5)')
  })

  it('counts the 5h and 7d windows of a loaded usage answer among the other limits (they may pass 100%)', () => {
    const wrapper = mount(AccountCapacityCell, {
      props: {
        account: { id: 1, platform: 'anthropic', type: 'oauth', concurrency: 8, current_concurrency: 4 } as never,
        usage: { five_hour: { utilization: 22.4, resets_at: null }, seven_day: { utilization: 112, resets_at: null } } as never
      },
      attachTo: document.body
    })
    // The most used window shows, the other folds behind "+1".
    expect(wrapper.findAll('[data-cap]').map((value) => [value.attributes('data-cap'), value.text()])).toEqual([
      ['concurrency', '4/8'], ['seven_day', '112%']
    ])
    expect(wrapper.get('[data-cap="seven_day"]').classes()).toContain('cap__v--red')
    expect(tipOf(wrapper.get('[data-test="capacity-more"]').element)).toBe('5h 22%')
    // Without a usage answer there are no window lines.
    expect(mountCell({}).find('[data-cap="five_hour"]').exists()).toBe(false)
  })
})

describe('AccountCapacityCell fit', () => {
  it('abbreviates an amount from $1,000, the tip keeping the exact one', () => {
    const wrapper = mountCell({ platform: 'anthropic', type: 'oauth', window_cost_limit: 1500, current_window_cost: 1234.5 })
    expect(text(wrapper.get('[data-cap="window_cost"]'))).toBe('$1.23K/$1.50K')
    expect(tipOf(wrapper.get('[data-cap="window_cost"]').element)).toBe('admin.accounts.capacity.windowCost.normal\n$1234.50 / $1500.00')
  })
})
