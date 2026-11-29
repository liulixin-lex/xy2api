import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import CdEmail from '../CdEmail.vue'
import { emailParts } from '../cdText'

describe('CdEmail', () => {
  it('splits an e-mail before its last @', () => {
    expect(emailParts('marcus.whitfield@example.com')).toEqual(['marcus.whitfield', '@example.com'])
    expect(emailParts('a"@"b@example.org')).toEqual(['a"@"b', '@example.org'])
    expect(emailParts('no-at-sign')).toEqual(['no-at-sign', ''])
    expect(emailParts('@leading')).toEqual(['@leading', ''])
  })

  it('writes the whole e-mail with a break opportunity before the @, and nothing extra without one', () => {
    const w = mount(CdEmail, { props: { email: 'beichen-data-platform-oncall@example.com' } })
    expect(w.text()).toBe('beichen-data-platform-oncall@example.com')
    expect(w.html()).toContain('beichen-data-platform-oncall<wbr>@example.com')
    const bare = mount(CdEmail, { props: { email: 'operator' } })
    expect(bare.text()).toBe('operator')
    expect(bare.find('wbr').exists()).toBe(false)
  })
})

// Review 10: a capped cell wraps (the table sizes its columns to max-content, so only a max-width lets it wrap), and
// the touch targets are pseudo-elements so the controls' boxes stay inside their cells (measured in the production
// build; numbers in the T5 report).
describe('commerceDesk.css (review 10)', () => {
  const css = readFileSync(resolve(__dirname, '../commerceDesk.css'), 'utf8')
  it('caps a wrapping cell and lets its facts break between them', () => {
    expect(css).toMatch(/\.cd-wrap\s*\{[^}]*max-width:\s*var\(--cd-wrap, 240px\)[^}]*white-space:\s*normal/)
    expect(css).toMatch(/\.cd-facts > span\s*\{[^}]*white-space:\s*nowrap/)
  })
  it('keeps the copy button inside its cell on touch, the 40px target drawn by ::after', () => {
    const coarse = css.slice(css.indexOf('@media (pointer: coarse) {\n  .cd-copy'))
    expect(coarse).toMatch(/\.cd-copy\s*\{[^}]*height:\s*36px[^}]*margin:\s*-6px -6px -6px 0/)
    expect(coarse).toMatch(/\.cd-copy::after\s*\{[^}]*inset:\s*-2px/)
  })
})
