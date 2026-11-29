/**
 * Round 10 (T8): on a narrow settings sheet a switch row was a two-column grid "label | auto"; a switch with paragraphs
 * under it (Passkey sign-in, collaboration plaintext) widened the auto column to the paragraphs and squeezed the label
 * to one character a line (T5 worked around it on those two rows). Now the narrow switch row is a wrapping line: the
 * label takes what is left beside the switch (never under 10em), and a value wider than the rest of the line goes under
 * the label as a whole. Layout is measured in the production build (T8 report); this pins the rules and the markup.
 */
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import SettingsRow from '../SettingsRow.vue'

const source = readFileSync(resolve(__dirname, '../SettingsRow.vue'), 'utf8')
const narrow = source.slice(source.indexOf('@container setsec (max-width: 620px)'))
const rule = (sel: string) => {
  const i = narrow.indexOf(`${sel} {`)
  return i < 0 ? '' : narrow.slice(i, narrow.indexOf('}', i))
}

describe('SettingsRow switch row on a narrow sheet (round 10)', () => {
  it('is a wrapping line, not a label | auto grid', () => {
    expect(rule('.set-row--switch')).toMatch(/display: flex;/)
    expect(rule('.set-row--switch')).toMatch(/flex-wrap: wrap;/)
    expect(narrow).not.toMatch(/grid-template-columns: minmax\(0, 1fr\) auto/)
  })

  it('gives the label the rest of the line and never less than 10em', () => {
    expect(rule('.set-row--switch .set-row__k')).toMatch(/flex: 1 1 0;/)
    expect(rule('.set-row--switch .set-row__k')).toMatch(/min-width: min\(10em, 100%\);/)
  })

  it('lets a wide value move under the label as a whole', () => {
    expect(rule('.set-row--switch .set-row__v')).toMatch(/flex: 0 1 auto;/)
    expect(rule('.set-row--switch .set-row__v')).toMatch(/max-width: 100%;/)
  })

  it('marks a switch row and keeps the value in one box', () => {
    const w = mount(SettingsRow, { props: { label: 'Passkey', control: 'switch' }, slots: { default: '<button role="switch"></button><p>para</p>' } })
    expect(w.classes()).toContain('set-row--switch')
    expect(w.get('.set-row__v').findAll('*').length).toBe(2)
  })

  it('the two rows T5 had to turn into field rows are switch rows again', () => {
    const settings = readFileSync(resolve(__dirname, '../../../../views/admin/SettingsView.vue'), 'utf8')
    const resilience = readFileSync(resolve(__dirname, '../../../../views/admin/settings/GatewayResilienceSettings.vue'), 'utf8')
    expect(settings).not.toMatch(/set-row--switch-block|set-switch-line/)
    expect(resilience).not.toMatch(/rs-switch-block|rs-switch-line/)
    expect(settings).toMatch(/control="switch"\s+class="set-passkey"\s+data-testid="passkey-settings"/)
    expect(resilience).toMatch(/control="switch" data-testid="resilience-row-collaborationPlaintext"/)
  })
})
