/**
 * Round 18 (G4): BreakText writes each unbreakable piece in a nowrap span, a break mark (an empty span whose ::before is
 * a zero-width space) or the value's own space between pieces, and nothing else may break (word-break: keep-all,
 * overflow-wrap: normal). Not a <wbr>: Chromium breaks at one even under white-space: nowrap, so a one-line column's
 * group names wrapped (measured on /keys and /admin/orders/plans). An e-mail's two parts are inline blocks, so a line
 * breaks before the "@" first.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import BreakText from '../BreakText.vue'

describe('BreakText', () => {
  it('writes a name in unbreakable pieces with a break opportunity only between them', () => {
    const wrapper = mount(BreakText, { props: { text: 'GPT-企业专线（不降智）', kind: 'name' } })
    expect(wrapper.text()).toBe('GPT-企业专线（不降智）')
    expect(wrapper.findAll('.bt-seg').map((seg) => seg.text())).toEqual(['GPT-', '企业专线', '（不降智）'])
    expect(wrapper.findAll('.bt-br')).toHaveLength(2)
    expect(wrapper.classes()).toEqual(['bt', 'bt--name'])
  })

  it('keeps the value’s own spaces as the break between pieces', () => {
    const wrapper = mount(BreakText, { props: { text: 'Gemini Ultra', kind: 'name' } })
    expect(wrapper.element.textContent).toBe('Gemini Ultra')
    expect(wrapper.findAll('.bt-br')).toHaveLength(0)
    expect(wrapper.findAll('.bt-seg')).toHaveLength(2)
  })

  it('writes an e-mail as two parts, the break before "@" between them and a break after each dot inside', () => {
    const wrapper = mount(BreakText, { props: { text: 'customer.success@corp.example.com', kind: 'email' } })
    const parts = wrapper.findAll('.bt-part')
    expect(parts.map((part) => part.text())).toEqual(['customer.success', '@corp.example.com'])
    expect(wrapper.element.querySelectorAll(':scope > .bt-br')).toHaveLength(1)
    expect(parts[0].findAll('.bt-br')).toHaveLength(1)
    expect(parts[1].findAll('.bt-br')).toHaveLength(2)
    expect(wrapper.element.textContent).toBe('customer.success@corp.example.com')
  })

  it('keeps the value’s exact spaces in the text: repeated, leading, trailing (fix pass, R-logic #15)', () => {
    for (const [text, kind] of [['team  alpha', 'plain'], [' a  b ', 'plain'], ['A  B（C D）', 'name'], [' x.y@z.com  ', 'email']] as const) {
      const wrapper = mount(BreakText, { props: { text, kind } })
      expect(wrapper.element.textContent).toBe(text)
      // The spaces sit in spans that preserve them (a selection copies what is shown); the break marks are separate.
      wrapper.findAll('.bt-sp').forEach((sp) => expect(sp.text().length === 0 || /^ +$/.test(sp.element.textContent!)).toBe(true))
    }
    expect(mount(BreakText, { props: { text: 'team  alpha' } }).find('.bt-sp').element.textContent).toBe('  ')
  })

  it('takes numbers and nothing', () => {
    expect(mount(BreakText, { props: { text: 12345 } }).text()).toBe('12345')
    expect(mount(BreakText, { props: { text: null as unknown as string } }).text()).toBe('')
  })

  it('lets nothing else break: keep-all, no overflow-wrap, nowrap pieces, the white-space of its column', () => {
    const source = readFileSync(resolve(__dirname, '../BreakText.vue'), 'utf8')
    expect(source).toMatch(/\.bt \{\s*word-break: keep-all;\s*overflow-wrap: normal;\s*\}/)
    // pre: a piece never wraps and keeps any space inside it exactly (re-check: "（A  B）" copied as "（A B）").
    expect(source).toMatch(/\.bt-seg \{\s*white-space: pre;\s*\}/)
    expect(source).toMatch(/\.bt-br::before \{\s*content: '\\200b';\s*\}/)
    // The value's spaces: preserved, the wrap mode left to the column.
    expect(source).toMatch(/\.bt-sp \{\s*white-space-collapse: preserve;\s*\}/)
    // No <wbr>: it breaks even under nowrap in Chromium.
    expect(source).not.toMatch(/h\('wbr'\)/)
    expect(source).toMatch(/\.bt-part \{\s*display: inline-block;\s*max-width: 100%;\s*\}/)
    // The root does not set white-space: a one-line column keeps it on one line.
    expect(/\.bt \{[^}]*white-space/.test(source)).toBe(false)
  })

  // Fix pass: free text (notes, error messages, user agents) wraps as prose — a Chinese sentence has no spaces, so its
  // pieces may break between characters, and a very long unbroken token breaks last rather than spill; the strict kinds
  // (name, email, path, slug) keep their natural points only.
  it('lets free text wrap as prose: between CJK characters and, last, inside a very long token', () => {
    const source = readFileSync(resolve(__dirname, '../BreakText.vue'), 'utf8')
    expect(source).toMatch(/\.bt--plain \{\s*word-break: normal;\s*overflow-wrap: break-word;\s*\}/)
    expect(source).toMatch(/\.bt--plain \.bt-seg \{\s*white-space: inherit;\s*\}/)
    const plain = mount(BreakText, { props: { text: '上游返回了一个非常长的中文错误信息', kind: 'plain' } })
    expect(plain.classes()).toContain('bt--plain')
    expect(plain.text()).toBe('上游返回了一个非常长的中文错误信息')
    expect(mount(BreakText, { props: { text: 'GPT-企业专线（不降智）', kind: 'name' } }).classes()).not.toContain('bt--plain')
  })
})
