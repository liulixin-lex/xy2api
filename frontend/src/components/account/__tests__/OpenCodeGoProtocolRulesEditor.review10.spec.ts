/**
 * Round 10: at phone width the protocol rule's pattern field was 148px and cut its placeholder ("grok-* 或
 * deepseek-v4-flash") and longer patterns. The row is now its own container: narrower than 520px, the pattern takes a
 * line of its own and the protocol with the delete button follow. The production sweep measures the fields uncut.
 */
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

import OpenCodeGoProtocolRulesEditor from '../OpenCodeGoProtocolRulesEditor.vue'

describe('OpenCodeGoProtocolRulesEditor narrow rows (round 10)', () => {
  it('marks every rule row so it can fold', () => {
    const wrapper = mount(OpenCodeGoProtocolRulesEditor, {
      props: { rows: [{ pattern: 'muse-spark-*', protocol: 'anthropic' }, { pattern: 'grok-*', protocol: 'chat_completions' }], platform: 'command_code', plan: 'payg' },
      global: { stubs: { Icon: true } }
    })
    const rows = wrapper.findAll('.ocg-rule')
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.find('input').exists() && row.find('select').exists()).toBe(true)
    wrapper.unmount()
  })

  it('gives the pattern the full line below 520px', () => {
    const source = readFileSync(resolve(__dirname, '../OpenCodeGoProtocolRulesEditor.vue'), 'utf8')
    expect(source).toMatch(/\.ocg-rule \{[^}]*container: ocg-rule \/ inline-size;[^}]*flex-wrap: wrap;/)
    expect(source).toMatch(/@container ocg-rule \(max-width: 519px\) \{\s*\.ocg-rule > input \{\s*flex-basis: 100%;/)
  })
})
