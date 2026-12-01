// Round 13 (P): every capsule, badge and tag is one style — the same hue's wash, the same hue's deeper words and a hairline
// of the hue (styles/capsule.css), coloured as upstream colours its badges: a model, a group and a platform by the
// platform (data-pf), the other kinds by their category (data-cat), a rate by its band (data-tier), a state by its tone.
// Read with the app's real CSS in both themes; words measured on the wash composited over the paper and the page ground.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import GroupBadge from '@/components/common/GroupBadge.vue'
import { applyAppStyles, contrast, over, parseColor, sameColor, setTheme, textColor, type Rgba, type Theme } from '@/__tests__/helpers/appStyles'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

let removeStyles: (() => void) | null = null
afterEach(() => {
  removeStyles?.()
  removeStyles = null
  document.body.innerHTML = ''
})

const COLOURED = ['openai', 'anthropic', 'gemini', 'antigravity', 'kimi', 'zhipu', 'deepseek', 'minimax', 'composite', 'opencode_go', 'typesafe', 'cline']
const token = (name: string, el: Element = document.documentElement) => parseColor(getComputedStyle(el).getPropertyValue(name), el)
const fill = (el: Element) => parseColor(getComputedStyle(el).backgroundColor, el)
/** The hairline: the colour of the 1px inset shadow (the capsule's edge, drawn inside it). */
const hairline = (el: Element): Rgba => {
  const shadow = getComputedStyle(el).boxShadow
  expect(shadow, 'an inset 1px ring').toMatch(/inset/)
  const colour = /(color-mix\(.*\)|ok(?:lab|lch)\([^)]*\)|rgba?\([^)]*\)|#[0-9a-f]{3,8}|var\(.*\)|transparent)/i.exec(shadow)
  if (!colour) throw new Error(`no colour in ${shadow}`)
  return parseColor(colour[1], el)
}
const host = (html: string) => {
  const div = document.createElement('div')
  div.innerHTML = html
  document.body.appendChild(div)
  return [...div.children] as HTMLElement[]
}

describe.each<Theme>(['light', 'dark'])('capsules with the real CSS (%s)', (theme) => {
  const paint = async (options?: Parameters<typeof applyAppStyles>[0]) => {
    setTheme(theme)
    removeStyles = await applyAppStyles(options)
  }
  const grounds = () => [token('--surface-base'), token('--surface-recessed')].map((c) => over(c, theme === 'dark' ? [0, 0, 0, 1] : [255, 255, 255, 1]))

  it('paints a model or platform capsule in its platform: the wash, the deeper words and a hairline of the hue, readable on the wash and on the hover wash', async () => {
    const tags = host(COLOURED.map((pf) => `<span class="capsule capsule--code capsule--hover" data-pf="${pf}">${pf}-model</span>`).join(''))
    await paint()
    for (const [i, pf] of COLOURED.entries()) {
      const tag = tags[i]
      expect(sameColor(textColor(tag), token(`--plat-${pf}-ink`)), `${pf} words`).toBe(true)
      expect(sameColor(fill(tag), token(`--plat-${pf}-soft`)), `${pf} wash`).toBe(true)
      expect(sameColor(hairline(tag), parseColor(`color-mix(in oklab, var(--plat-${pf}) var(--cap-line-mix), transparent)`, tag)), `${pf} hairline`).toBe(true)
      for (const ground of grounds()) {
        expect(contrast(textColor(tag), over(fill(tag), ground)), `${pf} on its wash`).toBeGreaterThanOrEqual(4.5)
        expect(contrast(textColor(tag), over(token('--cap-sel', tag), ground)), `${pf} on the hover wash`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('keeps a capsule without a hook neutral, even inside a coloured container, and gives Grok the neutral hairline', async () => {
    const [box, grok] = host('<div data-pf="openai"><span class="capsule">plain</span></div><span class="capsule" data-pf="grok">grok</span>')
    await paint()
    const plain = box.firstElementChild!
    expect(sameColor(textColor(plain), token('--tone-neutral-ink'))).toBe(true)
    expect(sameColor(fill(plain), token('--tone-neutral-fill'))).toBe(true)
    expect(sameColor(hairline(plain), token('--cap-neutral-line'))).toBe(true)
    // a dark-grey frame around the ink platform would be the heaviest edge on the page
    expect(sameColor(hairline(grok), token('--cap-neutral-line'))).toBe(true)
  })

  it('draws a category tag, a rate band and a state with the same hairline of their own hue', async () => {
    const [cat, off, tier, ok, err] = host(
      '<span class="cat-tag" data-cat="6">SOCKS5</span><span class="cat-tag" data-cat="off">off</span>' +
        '<span class="capsule" data-tier="4">1.2×</span>' +
        '<span class="st-pill"><span class="status-dot status-dot--ok"></span>ok</span><span class="ld-state"><span class="status-dot status-dot--error"></span>err</span>'
    )
    await paint()
    expect(sameColor(hairline(cat), parseColor('color-mix(in oklab, var(--cat-6) var(--cap-line-mix), transparent)', cat))).toBe(true)
    expect(sameColor(hairline(off), token('--cap-neutral-line'))).toBe(true)
    expect(sameColor(textColor(tier), token('--tier-4-ink'))).toBe(true)
    expect(sameColor(hairline(tier), parseColor('color-mix(in oklab, var(--tier-4) var(--cap-line-mix), transparent)', tier))).toBe(true)
    expect(sameColor(hairline(ok), parseColor('color-mix(in oklab, var(--ok) var(--cap-line-mix), transparent)', ok))).toBe(true)
    expect(sameColor(hairline(err), parseColor('color-mix(in oklab, var(--err) var(--cap-line-mix), transparent)', err))).toBe(true)
  })

  it('writes a group’s rate in its band on a window of the page’s own colour, readable inside every platform’s capsule', async () => {
    setActivePinia(createPinia())
    const rates = [0.01, 0.2, 1, 1.2, 1.5]
    const wrappers = COLOURED.slice(0, 6).flatMap((platform) => rates.map((rate) => mount(GroupBadge, { props: { name: 'G', platform, rateMultiplier: rate }, attachTo: document.body })))
    await paint({ sfc: [['components/common/GroupBadge.vue', GroupBadge]] })
    for (const w of wrappers) {
      const badge = w.element as HTMLElement
      const label = badge.querySelector('.group-badge__label') as HTMLElement
      expect(badge.classList.contains('capsule')).toBe(true)
      expect(sameColor(fill(label), token('--cap-window', label)), 'the window').toBe(true)
      expect(sameColor(textColor(label), token(`--tier-${label.dataset.tier}-ink`)), 'the figures in the band’s ink').toBe(true)
      for (const ground of grounds()) {
        const window = over(fill(label), over(fill(badge), ground))
        expect(contrast(textColor(label), window), `${badge.dataset.pf} ${label.textContent}`).toBeGreaterThanOrEqual(4.5)
      }
      w.unmount()
    }
  })
})
