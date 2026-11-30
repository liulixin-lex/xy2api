// Round 11 (A0 P2-03): a phone's channel cell keeps a short description as the second line and moves a long one,
// whole, into the name's tip — the frozen column no longer grows half a screen tall for one row.
import { describe, expect, it } from 'vitest'
import { descWidth, PHONE_DESC_MAX, phoneDescLine, phoneDescTip } from '../channelDesc'

describe('channel description on a phone', () => {
  it('keeps a short description as the second line, with no tip', () => {
    expect(phoneDescLine('GPT 系列模型')).toBe('GPT 系列模型')
    expect(phoneDescTip('GPT 系列模型', 'OpenAI')).toBeUndefined()
  })

  it('moves a long description, whole, into the tip after the name', () => {
    const long = '一段很长的渠道说明文字，用来检查名称列下方的第二行在列宽内正常换行而不越界'
    expect(descWidth(long)).toBeGreaterThan(PHONE_DESC_MAX)
    expect(phoneDescLine(long)).toBeUndefined()
    expect(phoneDescTip(long, 'Claude')).toBe(`Claude\n${long}`)
  })

  it('counts a wide character as two and ignores an empty description', () => {
    expect(descWidth('ab中')).toBe(4)
    expect(phoneDescLine('   ')).toBeUndefined()
    expect(phoneDescTip(null, 'x')).toBeUndefined()
  })
})
