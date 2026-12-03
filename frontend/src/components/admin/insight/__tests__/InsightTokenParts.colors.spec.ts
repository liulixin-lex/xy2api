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
// Round 14: the usage list's Token marks (styles/inkTiers.css), upstream's hues made pure (the owner: 「照上游，缓存读取蓝色，
// 缓存写入淡黄色」): input green, output violet, cache read blue, cache write a clear gold figure
const TOKEN: Record<string, string> = { input: '--tok-in-ink', output: '--tok-out-ink', cache_read: '--tok-cache-ink', hit_rate: '--tok-cache-ink', cache_write: '--tok-cw-ink' }

let remove: (() => void) | undefined
afterEach(() => {
  remove?.()
  document.body.innerHTML = ''
  setTheme('light')
})

const PARTS = ['input', 'output', 'cache_read', 'cache_write', 'hit_rate'] as const

// Round 11 D1 (the lead's C2): one coloured figure in the read-out, the part the chart draws; the rest in ink, and the
// hit rate (a ratio) in ink even while pressed. The pressed part keeps its ramp's step. Round 14 (the owner: 「原版的字体颜色
// 比较淡，你的版本过深」): the figures are upstream's -600 step, 3.3:1 or more on the light paper (the gold one ≈ 3.4), at most
// ≈ 5:1; in dark the glowing inks keep 7:1 or more. Round 16 (the owner of dark: 「太亮了，会晃眼」; port upstream's colours):
// the dark figures are upstream's -400 level, 6.5:1 or more on the paper (the violet output figure the lowest, ≈ 6.9).
// Round 17 (「方案二」): dark's Token figures one notch calmer (L −.06, chroma ×.68; input green ×.70): 5.6:1 or more (output
// violet 5.61 on the paper), where round 16 asked 6.5
const FLOOR: Record<Theme, number> = { light: 3.3, dark: 5.6 }
describe('InsightTokenParts colours (review 9 #6, round 11 D1)', () => {
  it.each<Theme>(['light', 'dark'])('%s: no part pressed, every figure in ink', async (theme) => {
    setTheme(theme)
    const w = mount(InsightTokenParts, { props: { row, selected: null }, attachTo: document.body })
    remove = await applyAppStyles({ sfc: [['components/admin/insight/InsightTokenParts.vue', InsightTokenParts]] })
    const ink = parseColor(getComputedStyle(document.documentElement).getPropertyValue('--ink-1'))
    for (const button of w.findAll('button')) expect(sameColor(textColor(button.get('b').element), ink), button.attributes('data-part')).toBe(true)
    w.unmount()
  })

  it.each<Theme>(['light', 'dark'])('%s: the pressed part alone in its Token colour, readable on the paper (round 14: 3.3:1 light; round 17: 5.6:1 dark); the hit rate in ink', async (theme) => {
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
          for (const paper of [MEASURED_PAPER[theme], surface]) {
            expect(contrast(got, paper), `${part} on ${paper}`).toBeGreaterThanOrEqual(FLOOR[theme])
            if (theme === 'light') expect(contrast(got, paper), `${part} on ${paper}: light, not round 13's deep words`).toBeLessThanOrEqual(5.2)
          }
        } else {
          expect(sameColor(got, ink), `${part} with ${selected} pressed: ${got} is not ink`).toBe(true)
        }
      }
    }
    w.unmount()
  })
})
