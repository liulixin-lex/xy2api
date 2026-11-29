// Review 9 #6: the main chart's Token parts read in the usage list's colours, the dark ramp in the dark theme. The real
// component with its real compiled styles: the figure's final colour and its contrast on the paper.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import InsightTokenParts from '../InsightTokenParts.vue'
import { applyAppStyles, contrast, MEASURED_PAPER, parseColor, sameColor, setTheme, sfcCss, textColor, type Theme } from '@/__tests__/helpers/appStyles'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

const row = { input_tokens: 1200, output_tokens: 3400, cache_read_tokens: 5600, cache_creation_tokens: 780 } as never
const RAMP: Record<string, string> = { input: 'emerald', output: 'violet', cache_read: 'sky', hit_rate: 'sky', cache_write: 'amber' }
const STEP: Record<Theme, number> = { light: 600, dark: 400 }

let remove: (() => void) | undefined
afterEach(() => {
  remove?.()
  document.body.innerHTML = ''
  setTheme('light')
})

describe('InsightTokenParts colours (review 9 #6)', () => {
  it.each<Theme>(['light', 'dark'])('%s: each part’s figure in its ramp’s step for the theme, at least 4.5:1 on the paper', async (theme) => {
    setTheme(theme)
    const w = mount(InsightTokenParts, { props: { row, selected: null }, attachTo: document.body })
    remove = await applyAppStyles({ inline: sfcCss('components/admin/insight/InsightTokenParts.vue', InsightTokenParts as never) })
    const surface = parseColor(getComputedStyle(document.documentElement).getPropertyValue('--surface-base'))
    for (const button of w.findAll('button')) {
      const part = button.attributes('data-part')!
      const figure = button.get('b').element
      const want = parseColor(getComputedStyle(document.documentElement).getPropertyValue(`--color-${RAMP[part]}-${STEP[theme]}`))
      const got = textColor(figure)
      expect(sameColor(got, want), `${part}: ${got} ≠ ${RAMP[part]}-${STEP[theme]} ${want}`).toBe(true)
      for (const paper of [MEASURED_PAPER[theme], surface]) expect(contrast(got, paper), `${part} on ${paper}`).toBeGreaterThanOrEqual(4.5)
    }
    w.unmount()
  })
})
