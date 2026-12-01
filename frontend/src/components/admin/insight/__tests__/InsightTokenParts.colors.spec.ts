// Review 9 #6: the main chart's Token parts read in the usage list's colours, the dark ramp in the dark theme. The real
// component with its real compiled styles: the figure's final colour and its contrast on the paper.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import InsightTokenParts from '../InsightTokenParts.vue'
import { applyAppStyles, contrast, MEASURED_PAPER, parseColor, sameColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

const row = { input_tokens: 1200, output_tokens: 3400, cache_read_tokens: 5600, cache_creation_tokens: 780 } as never
// Round 13: the usage list's Token marks (styles/inkTiers.css): input green, output blue, cache read violet, write coral
const TOKEN: Record<string, string> = { input: '--tok-in-ink', output: '--tok-out-ink', cache_read: '--tok-cache-ink', hit_rate: '--tok-cache-ink', cache_write: '--tok-cw-ink' }

let remove: (() => void) | undefined
afterEach(() => {
  remove?.()
  document.body.innerHTML = ''
  setTheme('light')
})

const PARTS = ['input', 'output', 'cache_read', 'cache_write', 'hit_rate'] as const

// Round 11 D1 (the lead's C2): one coloured figure in the read-out, the part the chart draws; the rest in ink, and the
// hit rate (a ratio) in ink even while pressed. The pressed part keeps its ramp's step and reads at 4.5:1 or more.
describe('InsightTokenParts colours (review 9 #6, round 11 D1)', () => {
  it.each<Theme>(['light', 'dark'])('%s: no part pressed, every figure in ink', async (theme) => {
    setTheme(theme)
    const w = mount(InsightTokenParts, { props: { row, selected: null }, attachTo: document.body })
    remove = await applyAppStyles({ sfc: [['components/admin/insight/InsightTokenParts.vue', InsightTokenParts]] })
    const ink = parseColor(getComputedStyle(document.documentElement).getPropertyValue('--ink-1'))
    for (const button of w.findAll('button')) expect(sameColor(textColor(button.get('b').element), ink), button.attributes('data-part')).toBe(true)
    w.unmount()
  })

  it.each<Theme>(['light', 'dark'])('%s: the pressed part alone in its Token colour, at least 4.5:1 on the paper; the hit rate in ink', async (theme) => {
    setTheme(theme)
    const w = mount(InsightTokenParts, { props: { row, selected: 'input' }, attachTo: document.body })
    remove = await applyAppStyles({ sfc: [['components/admin/insight/InsightTokenParts.vue', InsightTokenParts]] })
    const root = getComputedStyle(document.documentElement)
    const ink = parseColor(root.getPropertyValue('--ink-1'))
    const surface = parseColor(root.getPropertyValue('--surface-base'))
    for (const selected of PARTS) {
      await w.setProps({ selected })
      for (const button of w.findAll('button')) {
        const part = button.attributes('data-part')!
        const got = textColor(button.get('b').element)
        if (part === selected && part !== 'hit_rate') {
          const want = parseColor(root.getPropertyValue(TOKEN[part]))
          expect(sameColor(got, want), `${part}: ${got} ≠ ${TOKEN[part]} ${want}`).toBe(true)
          for (const paper of [MEASURED_PAPER[theme], surface]) expect(contrast(got, paper), `${part} on ${paper}`).toBeGreaterThanOrEqual(4.5)
        } else {
          expect(sameColor(got, ink), `${part} with ${selected} pressed: ${got} is not ink`).toBe(true)
        }
      }
    }
    w.unmount()
  })
})
