/**
 * Round 10: at phone width (412) the bulk editor's base URL field is 372px; its placeholder listed two URLs
 * ("https://api.anthropic.com 或 https://api.openai.com") and ran past the field. It now gives one example, which
 * the production sweep measures inside the field in both themes.
 */
import { describe, expect, it } from 'vitest'
import en from '@/i18n/locales/en/admin/accounts'
import zh from '@/i18n/locales/zh/admin/accounts'

const placeholder = (locale: any): string => (locale.accounts ?? locale.admin?.accounts ?? locale).bulkEdit.baseUrlPlaceholder

describe('bulk editor base URL placeholder (round 10)', () => {
  it('gives a single example URL that fits a phone-width field', () => {
    for (const text of [placeholder(zh), placeholder(en)]) {
      expect(text.match(/https?:\/\//g)).toHaveLength(1)
      expect(text.length).toBeLessThanOrEqual(28)
    }
  })
})
