import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

import AccountSwitch from '../AccountSwitch.vue'
import AccountSchedCell from '../AccountSchedCell.vue'

// Round 17 (#14, 「淡蓝 2」): the IQ column's switch is a light blue when on — #8ebdf3 in light, #8fbcef in dark — its
// knob unchanged; the scheduling switch keeps the shared green (the owner may still pick the brand blue: one line).
const css = readFileSync(resolve(__dirname, '../AccountSwitch.vue'), 'utf8').split('<style scoped>')[1]
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`)
  return at < 0 ? null : css.slice(at, css.indexOf('}', at))
}

describe('AccountSwitch tones (round 17)', () => {
  it('carries its tone, none for the group board\'s pin', () => {
    expect(mount(AccountSwitch, { props: { checked: true, label: 'IQ', tone: 'iq' } }).attributes('data-tone')).toBe('iq')
    expect(mount(AccountSwitch, { props: { checked: true, label: 'pin' } }).attributes('data-tone')).toBeUndefined()
  })

  it('paints the IQ tone light blue in light and dark, the scheduling tone and the untoned switch the shared green', () => {
    expect(rule(".account-switch[data-tone='iq']")).toMatch(/--acc-switch-on: #8ebdf3;/)
    expect(rule(".dark .account-switch[data-tone='iq']")).toMatch(/--acc-switch-on: #8fbcef;/)
    expect(rule(".account-switch[data-tone='sched']")).toMatch(/--acc-switch-on: var\(--color-switch-on\);/)
    expect(rule('.account-switch')).toMatch(/--acc-switch-on: var\(--color-switch-on\);\s*--acc-switch-on-hover: var\(--color-switch-on-hover\);/)
    expect(rule(".account-switch[aria-checked='true']")).toMatch(/background: var\(--acc-switch-on\);/)
    // The knob is the shared one whatever the tone.
    expect(rule(".account-switch[aria-checked='true'] .account-switch__thumb")).toMatch(/background: var\(--color-switch-thumb\);/)
    expect(css.match(/#8ebdf3|#8fbcef/g)).toHaveLength(2)
    // A toned switch is a step deeper under the pointer from its own fill.
    expect(rule('.account-switch[data-tone]')).toMatch(/--acc-switch-on-hover: color-mix\(in oklab, var\(--acc-switch-on\) 86%, var\(--ink-1\)\);/)
  })

  it('gives the scheduling column its own tone', () => {
    const cell = mount(AccountSchedCell, {
      props: { account: { id: 1, name: 'a', schedulable: true, priority: 1 } as never, showPriority: false, save: async () => {} },
      global: { stubs: { UiPopover: true, AccountPriorityCell: true } }
    })
    expect(cell.get('[role="switch"]').attributes('data-tone')).toBe('sched')
  })
})
