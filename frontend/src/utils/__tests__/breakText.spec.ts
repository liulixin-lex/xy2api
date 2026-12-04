/**
 * Round 18 (G4): a long value wraps only at its natural points (utils/breakText.ts). The break offsets per kind, and that
 * the pieces always put the value back together exactly (nothing dropped, nothing added).
 */
import { describe, expect, it } from 'vitest'
import { breakGroups, breakOffsets, joinPieces, type BreakKind } from '../breakText'

/** The value as BreakText writes it: pieces, the value's own spaces, '|' where a break mark is, '‖' between groups. */
const shown = (text: string, kind: BreakKind) =>
  breakGroups(text, kind)
    .map((group) => group.map((piece) => piece.text + (piece.after === '' ? '|' : piece.after ?? '')).join(''))
    .join('‖')
const rebuilt = (text: string, kind: BreakKind) => joinPieces(breakGroups(text, kind))

describe('breakText', () => {
  it('breaks an e-mail before its "@" first, then after a dot in either part, never at "-" or "_"', () => {
    const email = 'customer.success.team2026@enterprise-mail.com'
    expect(shown(email, 'email')).toBe('customer.|success.|team2026‖@enterprise-mail.|com')
    expect(breakOffsets(email, 'email')).toEqual([9, 17, 25, 42])
    expect(breakGroups(email, 'email')).toHaveLength(2)
    expect(shown('huang_qiang_longname_202@qq.com', 'email')).toBe('huang_qiang_longname_202‖@qq.|com')
    // A masked or malformed address still breaks only at its dots.
    expect(shown('ab***@x.io', 'email')).toBe('ab***‖@x.|io')
    expect(shown('no-at-sign.example', 'email')).toBe('no-at-sign.|example')
  })

  it('breaks a path after "/", ":", "?", "&" and "=", never leaving a piece of separators alone', () => {
    expect(shown('/v1beta/models:streamGenerateContent', 'path')).toBe('/v1beta/|models:|streamGenerateContent')
    expect(breakOffsets('/v1beta/models:streamGenerateContent', 'path')).toEqual([8, 15])
    expect(shown('/v1/chat/completions', 'path')).toBe('/v1/|chat/|completions')
    expect(shown('https://api.example.com/v1?a=1&b=2', 'path')).toBe('https://|api.example.com/|v1?|a=|1&|b=|2')
  })

  it('breaks an id or a model after "-", "_", "." and "/", never inside a number', () => {
    expect(shown('gpt-image-2.5-sunburst', 'slug')).toBe('gpt-|image-|2.5-|sunburst')
    expect(breakOffsets('gpt-image-2.5-sunburst', 'slug')).toEqual([4, 10, 14])
    expect(shown('req_01HX_abc', 'slug')).toBe('req_|01HX_|abc')
    expect(shown('openai/gpt-4o', 'slug')).toBe('openai/|gpt-|4o')
    expect(shown('claude-3.5.sonnet', 'slug')).toBe('claude-|3.5.|sonnet')
  })

  it('breaks a name before an opening bracket, after "-" and at spaces, never inside a word or a bracket', () => {
    expect(shown('GPT-企业专线（不降智）', 'name')).toBe('GPT-|企业专线|（不降智）')
    expect(breakOffsets('GPT-企业专线（不降智）', 'name')).toEqual([4, 8])
    expect(shown('GPT-不降智（微稳定）', 'name')).toBe('GPT-|不降智|（微稳定）')
    expect(shown('Gemini Ultra 企业版', 'name')).toBe('Gemini Ultra 企业版')
    expect(breakOffsets('Gemini Ultra 企业版', 'name')).toEqual([7, 13])
    // Inside brackets nothing breaks, not even at a "-" or a space.
    expect(shown('A (b-c d)', 'name')).toBe('A (b-c d)')
    expect(breakOffsets('A (b-c d)', 'name')).toEqual([2])
    expect(shown('拼车特价', 'name')).toBe('拼车特价')
    expect(breakOffsets('拼车特价', 'name')).toEqual([])
  })

  it('breaks plain text at its spaces only', () => {
    expect(shown('hello wide world', 'plain')).toBe('hello wide world')
    expect(breakOffsets('hello wide world', 'plain')).toEqual([6, 11])
    expect(breakOffsets('不降智稳定', 'plain')).toEqual([])
  })

  it('puts every value back together exactly', () => {
    const samples: Array<[string, BreakKind]> = [
      ['customer.success.team2026@enterprise-mail.com', 'email'],
      ['/v1beta/models:streamGenerateContent', 'path'],
      ['https://api.example.com/v1?a=1&b=2', 'path'],
      ['gpt-image-2.5-sunburst', 'slug'],
      ['GPT-企业专线（不降智）', 'name'],
      ['Gemini  Ultra 企业版', 'name'],
      ['a  b', 'plain'],
      ['team  alpha', 'plain'],
      [' a  b ', 'plain'],
      ['A  B（C D）', 'name'],
      ['  lead-trail  ', 'slug'],
      ['  x.y@z.com ', 'email'],
      ['', 'plain']
    ]
    // Exactly: repeated, leading and trailing spaces included (fix pass, R-logic #15).
    for (const [text, kind] of samples) expect(rebuilt(text, kind)).toBe(text)
  })

  it('keeps repeated spaces as one break opportunity, leading and trailing spaces as none', () => {
    expect(shown('team  alpha', 'plain')).toBe('team  alpha')
    expect(breakOffsets('team  alpha', 'plain')).toEqual([6])
    expect(breakOffsets(' a  b ', 'plain')).toEqual([4])
    expect(shown('A  B（C D）', 'name')).toBe('A  B|（C D）')
  })
})
