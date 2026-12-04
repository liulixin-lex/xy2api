/**
 * Round 18 (G4): a group's pill is never cut. A real alias keeps the pill's 50px; a group without one shows its whole
 * name on one line and the pill is as wide as it (until round 18: its first two Chinese characters, cut at 50px).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import GroupAliasPill from '../GroupAliasPill.vue'

describe('GroupAliasPill (round 18)', () => {
  it('shows the alias, or the whole name of a group without one', () => {
    expect(mount(GroupAliasPill, { props: { group: { name: 'OpenAI 主力池', alias: '主力' } } }).get('.alias-pill__text').text()).toBe('主力')
    expect(mount(GroupAliasPill, { props: { group: { name: 'GPT-不降智（微稳定）', alias: '' } } }).get('.alias-pill__text').text()).toBe('GPT-不降智（微稳定）')
    expect(mount(GroupAliasPill, { props: { group: { name: 'Gemini Ultra' } } }).get('.alias-pill__text').text()).toBe('Gemini Ultra')
  })

  it('grows with its text from the 50px pill and cuts nothing', () => {
    const sfc = readFileSync(resolve(__dirname, '../GroupAliasPill.vue'), 'utf8')
    const pill = /\.alias-pill \{([^}]*)\}/.exec(sfc)![1]
    expect(pill).toMatch(/min-width: var\(--pill-width\);/)
    expect(pill).not.toMatch(/(^|[^-])width: var\(--pill-width\)/)
    expect(pill).toMatch(/white-space: nowrap;/)
    expect(sfc).not.toMatch(/overflow: hidden/)
  })

  it('is read by a screen reader by default (the alias column’s only value), hidden only when the caller says so', () => {
    const shown = mount(GroupAliasPill, { props: { group: { name: 'Enterprise East', alias: 'EE' } } })
    expect(shown.attributes('aria-hidden')).toBeUndefined()
    expect(shown.text()).toBe('EE')
    const decorative = mount(GroupAliasPill, { props: { group: { name: 'Enterprise East', alias: 'EE' }, decorative: true } })
    expect(decorative.attributes('aria-hidden')).toBe('true')
  })
})
