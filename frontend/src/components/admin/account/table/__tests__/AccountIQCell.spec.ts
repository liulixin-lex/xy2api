import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import AccountIQCell from '../AccountIQCell.vue'
import { formatShortTime } from '../accountTime'
import type { IQTargetSummary } from '@/types'
import type { TipCard } from '@/utils/tip'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
}))

const target = (model: string, verdict: IQTargetSummary['verdict'], state: IQTargetSummary['state'] = 'idle'): IQTargetSummary =>
  ({ model, enabled: true, verdict, state, gate_active: false, verdict_at: null, last_run_at: null, next_run_at: null })

/** The component's scoped CSS, one rule's body by its selector. */
const css = readFileSync(resolve(__dirname, '../AccountIQCell.vue'), 'utf8').split('<style scoped>')[1]
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`)
  return at < 0 ? null : css.slice(at, css.indexOf('}', at))
}

const mountCell = (targets: IQTargetSummary[]) =>
  mount(AccountIQCell, { props: { account: { id: 1, name: 'acc-1', platform: 'openai', iq_targets: targets, extra: {} } as never } })

describe('AccountIQCell', () => {
  it('shows two model names and counts the rest as +N; two or fewer have no +N', () => {
    const two = mountCell([target('gpt-6-astra', 'smart'), target('gpt-6.1-sol', 'smart')])
    expect(two.findAll('[data-testid="iq-target-tag"]')).toHaveLength(2)
    expect(two.find('[data-test="iq-more"]').exists()).toBe(false)

    const wrapper = mountCell([target('gpt-6-astra', 'smart'), target('gpt-6.1-sol', 'degraded'), target('gpt-5', 'smart', 'paused')])
    expect(wrapper.findAll('[data-testid="iq-target-tag"]').map((el) => el.text())).toEqual(['5', '6-astra'])
    expect(wrapper.get('[data-test="iq-more"]').text()).toBe('admin.accounts.table.iqMore:{"n":1}')
  })

  // One tip card on the records button (12.7), "+N" and the words have none of their own.
  it('lists every model in its card, the folded ones too, with state, last check and recheck', () => {
    const last = new Date(Date.now() - 2 * 86_400_000).toISOString()
    const wrapper = mountCell([
      { ...target('gpt-6-astra', 'smart'), last_run_at: last, next_run_at: new Date(Date.now() + 3 * 60_000).toISOString() },
      { ...target('gpt-6.1-sol', 'degraded'), next_run_at: new Date(Date.now() - 60_000).toISOString() },
      target('gpt-5', 'smart', 'running'),
      { ...target('gpt-5.1', 'smart', 'paused'), next_run_at: new Date(Date.now() + 60_000).toISOString() }
    ])
    const tipOf = (el: Element) => (el as HTMLElement & { __tipText?: () => TipCard }).__tipText
    expect(wrapper.findAll('.iq__v, [data-test="iq-more"]').map((el) => tipOf(el.element))).toEqual([undefined, undefined, undefined])
    expect(tipOf(wrapper.get('[data-test="iq-lines"]').element)!()).toEqual({
      head: ['admin.accounts.table.tip.iqModel', 'admin.accounts.table.tip.iqState', 'admin.accounts.table.tip.iqLastRun', 'admin.accounts.table.tip.iqRecheck'],
      rows: [
        ['5', { text: 'admin.accounts.table.iqStates.checking', tone: 'info' }, '—', '—'],
        ['5.1', { text: 'admin.accounts.table.iqStates.paused', tone: undefined }, '—', '—'],
        ['6-astra', { text: 'admin.accounts.table.iqStates.smart', tone: 'ok' }, formatShortTime(last), 'admin.accounts.table.tip.iqIn:{"time":"common.time.countdown.minutes:{\\"m\\":3}"}'],
        ['6.1-sol', { text: 'admin.accounts.table.iqStates.degraded', tone: 'error' }, '—', 'admin.accounts.table.tip.iqDue']
      ]
    })
  })

  it('says only smart, degraded, checking (queued included) and paused; an unknown idle target shows no word (7d-12)', () => {
    const words = (targets: IQTargetSummary[]) =>
      mountCell(targets).findAll('.iq__v').map((el) => [el.text(), el.classes().find((cls) => cls.startsWith('iq__v--'))])
    expect(words([target('gpt-6-astra', 'smart'), target('gpt-6.1-sol', 'degraded')])).toEqual([
      ['admin.accounts.table.iqStates.smart', 'iq__v--smart'],
      ['admin.accounts.table.iqStates.degraded', 'iq__v--degraded']
    ])
    expect(words([target('gpt-6-astra', 'smart', 'queued'), target('gpt-6.1-sol', 'unknown', 'paused')])).toEqual([
      ['admin.accounts.table.iqStates.checking', 'iq__v--checking'],
      ['admin.accounts.table.iqStates.paused', 'iq__v--paused']
    ])
    const none = mountCell([target('gpt-6-astra', 'unknown')])
    expect(none.find('.iq__v').exists()).toBe(false)
    expect(none.get('.iq__none').text()).toBe('—')
  })

  // Round 17 (#8): no capsule and no dot. Each line is the state word, a space and the model's displayed name — the word in
  // its status ink (smart green, checking amber, degraded red, paused the faint ink), the model in the second ink.
  it('writes each model as a plain line, the state word then the model, with no capsule, dot or spinner', () => {
    const wrapper = mountCell([target('gpt-6-astra', 'smart'), target('gpt-6.1-sol', 'smart', 'running')])
    expect(wrapper.find('.iq-pill').exists()).toBe(false)
    expect(wrapper.find('.iq__lines i').exists()).toBe(false)
    expect(wrapper.find('.iq__lines svg').exists()).toBe(false)
    const lines = wrapper.findAll('.iq__line')
    expect(lines.map((line) => [line.attributes('data-state'), line.get('.iq__v').text(), line.get('.iq__m').text()])).toEqual([
      ['smart', 'admin.accounts.table.iqStates.smart', '6-astra'],
      ['checking', 'admin.accounts.table.iqStates.checking', '6.1-sol']
    ])
    expect(lines[0].text()).toBe('admin.accounts.table.iqStates.smart 6-astra')
  })

  it('colours only the state word — smart ok, checking warn, degraded err, paused ink-4 — and the model in the second ink', () => {
    expect(rule('.iq__v--smart')).toMatch(/color: var\(--ok-ink\);/)
    expect(rule('.iq__v--checking')).toMatch(/color: var\(--warn-ink\);/)
    expect(rule('.iq__v--degraded')).toMatch(/color: var\(--err-ink\);/)
    expect(rule('.iq__v--paused')).toMatch(/color: var\(--ink-4\);/)
    expect(rule('.iq__m')).toMatch(/color: var\(--ink-2\);/)
    // No wash, ring or dot left from the capsules (round 15's --tone-*-fill washes).
    expect(css).not.toMatch(/--tone-[a-z]+-fill|\.iq-pill|box-shadow: inset/)
    expect(rule('.iq__line')).not.toMatch(/background/)
  })

  // Round 17 (#14): the IQ column's switch takes the light blue tone; the scheduling switch keeps its own.
  it('gives its switch the IQ tone', () => {
    expect(mountCell([target('gpt-6-astra', 'smart')]).get('[role="switch"]').attributes('data-tone')).toBe('iq')
  })
  it('disables the list switch when there are no configured targets', () => {
    expect(mountCell([]).get('[role="switch"]').attributes('disabled')).toBeDefined()
  })
})
