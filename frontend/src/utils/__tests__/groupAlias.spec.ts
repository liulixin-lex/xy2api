import { describe, expect, it } from 'vitest'

import { groupAliasFits, groupPillText, hasGroupAlias, isLatinPillText } from '../groupAlias'

describe('pill text', () => {
  it('uses the alias when there is one', () => {
    expect(groupPillText({ name: 'OpenAI 主力池', alias: '主力' })).toBe('主力')
  })

  // Round 18 (G4): a group without an alias shows its whole name — until round 18 its first two Chinese characters or
  // three letters, so 「GPT-不降智（微稳定）」 and 「GPT-不降智（稳定）」 both read 「不降」 and "Gemini Ultra" read "Gem".
  it('shows the whole name of a group without an alias, never an abbreviation', () => {
    expect(groupPillText({ name: 'GPT 主力 备用池', alias: '' })).toBe('GPT 主力 备用池')
    expect(groupPillText({ name: 'Gemini Ultra' })).toBe('Gemini Ultra')
    expect(groupPillText({ name: 'GPT-不降智（微稳定）' })).toBe('GPT-不降智（微稳定）')
    expect(groupPillText({ name: 'GPT-不降智（稳定）' })).toBe('GPT-不降智（稳定）')
    expect(groupPillText({ name: 'g-4 pro', alias: null })).toBe('g-4 pro')
    expect(groupPillText({ name: '  ', alias: '  ' })).toBe('  ')
  })

  // Round 10 (T2): a short name is the pill's text whole, its digits and letters kept beside its Chinese.
  it('shows a short name whole, mixed scripts included, trimmed as an alias would be', () => {
    expect(groupPillText({ name: '测5' })).toBe('测5')
    expect(groupPillText({ name: '林V' })).toBe('林V')
    expect(groupPillText({ name: 'Q画' })).toBe('Q画')
    expect(groupPillText({ name: '07' })).toBe('07')
    expect(groupPillText({ name: '备线' })).toBe('备线')
    expect(groupPillText({ name: ' Zyx ' })).toBe('Zyx')
    expect(groupPillText({ name: '测试5' })).toBe('测试5')
    expect(groupPillText({ name: 'GLM4' })).toBe('GLM4')
  })

  it('tells a real alias from none', () => {
    expect(hasGroupAlias({ alias: '主力' })).toBe(true)
    expect(hasGroupAlias({ alias: '  ' })).toBe(false)
    expect(hasGroupAlias({ alias: null })).toBe(false)
    expect(hasGroupAlias({})).toBe(false)
  })

  it('sets text made of ASCII only at the small size', () => {
    expect(isLatinPillText('Gem')).toBe(true)
    expect(isLatinPillText('主力')).toBe(false)
    expect(isLatinPillText('A主')).toBe(false)
  })
})

describe('alias length', () => {
  // The cases of the backend's TestNormalizeGroupAlias (control characters aside: only the backend checks those), and
  // those where the two used to differ (7j-2): the prolonged sound mark and Bopomofo are wide, a flag's two letters
  // narrow, and a byte-order mark is not trimmed.
  it.each([
    ['', true], ['  中文 ', true], ['ABC', true], ['123', true], ['A稳', true], ['稳A', true], ['ＡＢ', true],
    ['ｶﾀｶ', true], ['αβγ', true], ['😀😀', true],
    ['AB12', false], ['AB稳', false], ['中AB', false], ['ＡＢＣ', false], ['中文字', false], ['ｶﾀｶﾅ', false],
    ['αβγδ', false], ['中文A', false],
    ['AーB', false], ['ㄅㄆㄇ', false], ['🇨🇳A', true], ['中文\uFEFF', false]
  ])('%s fits: %s', (alias, fits) => {
    expect(groupAliasFits(alias)).toBe(fits)
  })

  it('counts wide the CJK symbols the backend does: brackets, trigrams, strokes, Kanbun, hexagrams, vertical and small forms, squared symbols (7m-4)', () => {
    const firsts = [0x2329, 0x2630, 0x268a, 0x2ff0, 0x3190, 0x31c0, 0x31ef, 0x4dc0, 0xfe10, 0xfe30, 0xfe6b, 0x1f202, 0x1f210, 0x1f237, 0x1f23b, 0x1f240, 0x1f260]
    // A wide character and two letters make 7 thirds, one too many; a narrow one would make 6.
    expect(firsts.filter((cp) => groupAliasFits(`${String.fromCodePoint(cp)}AB`))).toEqual([])
  })
})
