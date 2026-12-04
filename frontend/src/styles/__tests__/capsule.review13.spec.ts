// Round 13 (P): every capsule, badge and tag is one style — the same hue's wash, the same hue's deeper words and a hairline
// of the hue (styles/capsule.css), coloured as upstream colours its badges: a model, a group and a platform by the
// platform (data-pf), the other kinds by their category (data-cat), a rate by its band (data-tier), a state by its tone.
// Round 14, the owner (12-01): 「原版的字体、边框颜色都比较淡，你的版本颜色过深，对比度和饱和度过高」, 「各种边框不要过于明显……淡化边框、
// 渐变过渡」 and, of a group's rate, 「倍率部分不要白色的窗口，照上游用一层深一点的底（bg-black/10）衬出来，边框淡化」. So the words are
// upstream's -600 step (3.3:1 or more on the paper, lighter than round 13's 4.5:1 words), the hairline is the hue at 14% in
// both themes (was 30% / 22%; the neutral one 8% / 10%), and a group's rate sits on a shade of the capsule's own hue
// (--cap-window, 15% light / 22% dark, with a soft inset edge), written in the capsule's own ink, not a rate band's.
// Round 15, the owner: 「与周围衔接过渡流畅不突兀」 and, of dark, 「不要过于深过于沉过于高对比度……淡色、纯色即可」. No capsule draws a
// hairline any more (capsule.css, status.css, the group and alias pills, the IQ pills, the monitor's platform tag): the
// wash and the words alone, as upstream's badges; --cap-line is gone and --pf-line stays for other borders. In dark the washes are
// clear tints of the hue (L ≈ .345) and the chosen / hover wash is the mark mixed into that wash (--sel-into), so the
// words read 6:1 or more on the wash and 5:1 or more on the hover wash (round 14: 6:1 on both).
// Round 16, the owner of dark: 「太亮了，会晃眼」, then 「参考这类配色……可以直接移植或略微更改」 (upstream sub2api's mainline): a dark
// capsule is upstream's wash close to the page (-900/20) with a -400-level word, 6.5:1 on the paper, 6:1 on the wash, 5.2:1
// on the hover wash; a group's rate sits in upstream's lighter pocket (the capsule's own mark at 12% over the wash), and
// the unknown scheduling dot is --ink-3 in both themes.
// Round 17 (「方案二」, the owner's pick from a live preview): the dark words one notch calmer (L −.06, chroma ×.68; the
// greens ×.70) on the same washes and pocket: 5.5:1 on the paper, 4.9:1 on the wash, 4.35:1 on the hover wash; a group's
// rate in the pocket 4.3:1 on the paper, 4.1:1 on a hovered row and 3.8:1 on a ticked one (Zhipu at worst) — under the
// 4.5 line, recorded as measured and reported as open (round 16: 5 / 5 / 4.5).
// Read with the app's real CSS in both themes; words measured on the wash composited over the paper and the page ground.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import GroupBadge from '@/components/common/GroupBadge.vue'
import GroupAliasPill from '@/components/common/GroupAliasPill.vue'
import AccountGroupPills from '@/components/admin/account/table/AccountGroupPills.vue'
import AccountIQCell from '@/components/admin/account/table/AccountIQCell.vue'
import type { AdminGroup, IQTargetSummary } from '@/types'
import { applyAppStyles, contrast, over, parseColor, sameColor, setTheme, textColor, type Rgba, type Theme } from '@/__tests__/helpers/appStyles'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, te: () => true }) }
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
/** OKLCH lightness of an opaque colour. */
const okL = ([r, g, b]: Rgba) => {
  const lin = (v: number) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }
  const [R, G, B] = [r, g, b].map(lin)
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
}
/** The colour of an inset ring (the hollow "not taking part" dot is drawn as one). */
const ringColour = (el: Element): Rgba => {
  const shadow = getComputedStyle(el).boxShadow
  expect(shadow, 'an inset ring').toMatch(/inset/)
  const colour = /(color-mix\(.*\)|ok(?:lab|lch)\([^)]*\)|rgba?\([^)]*\)|#[0-9a-f]{3,8}|var\(.*\)|transparent)/i.exec(shadow)
  if (!colour) throw new Error(`no colour in ${shadow}`)
  return parseColor(colour[1], el)
}
/** Round 15: a capsule draws no ring — its computed box-shadow is none (jsdom: "currentcolor none"), never an inset edge. */
const expectNoRing = (el: Element, what: string) => {
  const shadow = getComputedStyle(el).boxShadow
  expect(shadow, `${what}: no inset ring`).not.toMatch(/inset/)
  expect(shadow, `${what}: no shadow at all`).toMatch(/^(?:currentcolor )?none$|^$/)
}
/** A stylesheet as written (for rules jsdom skips, such as those inside @media). */
const source = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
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

  /** The floors for a capsule's words: light, upstream's -600 step (a gold word is the lightest, ≈ 3.5:1 on the paper,
   *  ≈ 3:1 on its wash); dark (round 16), upstream's -400-level word on a wash near the page: 6.5:1 on the paper, 6:1 on
   *  the wash, 5.2:1 on the hover wash (round 15: glowing words, 9:1 on the paper, 6:1 and 5:1) */
  // round 17 (dark): 5.5:1 on the paper, 4.9:1 on the wash, 4.35:1 on the hover wash (Zhipu 5.56 / 4.94 / 4.39)
  const FLOOR = theme === 'light' ? { paper: 3.3, wash: 2.8, hover: 2.8 } : { paper: 5.5, wash: 4.9, hover: 4.35 }

  it('keeps the line tokens at 14% of the hue and the neutral one at 8% / 10% of the ink, for the borders that still borrow them (round 15: not the capsules)', async () => {
    const [plain, pf] = host('<span class="capsule">x</span><span class="capsule" data-pf="openai">y</span>')
    await paint()
    const root = getComputedStyle(document.documentElement)
    expect(root.getPropertyValue('--cap-line-mix').trim()).toBe('14%')
    expect(sameColor(token('--cap-neutral-line'), parseColor(`color-mix(in oklab, var(--ink-1) ${theme === 'light' ? 8 : 10}%, transparent)`))).toBe(true)
    // --cap-line is gone (no capsule draws a line; final review: it had no reader left); the platform's --pf-line still
    // resolves for the borders that borrow it (the plaza's pricing zone)
    expect(getComputedStyle(plain).getPropertyValue('--cap-line').trim(), 'no --cap-line on a capsule').toBe('')
    expect(getComputedStyle(pf).getPropertyValue('--cap-line').trim(), 'no --cap-line on a platform capsule').toBe('')
    const pfLine = parseColor('color-mix(in oklab, var(--plat-openai) var(--cap-line-mix), transparent)', pf)
    expect(sameColor(token('--pf-line', pf), pfLine), '--pf-line').toBe(true)
    // the window under a group's rate: light (round 15), the capsule's own hue at 12% (was 15%) with a soft inset edge;
    // dark (round 16), upstream's lighter pocket — the capsule's own hue at 10% over the wash, no edge (round 15 had the
    // page's near-black #05080d at 24% and a shadow line)
    expect(root.getPropertyValue('--cap-window-mix').trim()).toBe(theme === 'light' ? '12%' : '10%')
    expect(root.getPropertyValue('--cap-window-tint').trim()).toBe('')
    expect(root.getPropertyValue('--cap-window-edge').trim()).toMatch(theme === 'light' ? /^inset / : /^none$/)
  })

  it('paints a model or platform capsule in its platform: the wash and the -600 words, no hairline (round 15), readable on the wash and on the hover wash', async () => {
    const tags = host(COLOURED.map((pf) => `<span class="capsule capsule--code capsule--hover" data-pf="${pf}">${pf}-model</span>`).join(''))
    await paint()
    for (const [i, pf] of COLOURED.entries()) {
      const tag = tags[i]
      expect(sameColor(textColor(tag), token(`--plat-${pf}-ink`)), `${pf} words`).toBe(true)
      expect(sameColor(fill(tag), token(`--plat-${pf}-soft`)), `${pf} wash`).toBe(true)
      expectNoRing(tag, pf)
      // the hover wash: light, the mark at --sel-mix over nothing; dark (round 15), the mark at --sel-into mixed into the wash
      const hoverWash = theme === 'light' ? `color-mix(in oklab, var(--plat-${pf}) var(--sel-mix), transparent)` : `color-mix(in oklab, var(--plat-${pf}) var(--sel-into), var(--plat-${pf}-soft))`
      expect(sameColor(token('--cap-sel', tag), parseColor(hoverWash, tag)), `${pf} hover wash`).toBe(true)
      expect(contrast(textColor(tag), grounds()[0]), `${pf} on the paper`).toBeGreaterThanOrEqual(FLOOR.paper)
      // light words, not round 13's deep ones: at most ≈ 5:1 on the paper
      if (theme === 'light') expect(contrast(textColor(tag), grounds()[0]), `${pf} on the paper`).toBeLessThanOrEqual(5.2)
      for (const ground of grounds()) {
        expect(contrast(textColor(tag), over(fill(tag), ground)), `${pf} on its wash`).toBeGreaterThanOrEqual(FLOOR.wash)
        expect(contrast(textColor(tag), over(token('--cap-sel', tag), ground)), `${pf} on the hover wash`).toBeGreaterThanOrEqual(FLOOR.hover)
      }
    }
  })

  it('keeps a capsule without a hook neutral, even inside a coloured container, and draws no ring around it or Grok (round 15)', async () => {
    const [box, grok] = host('<div data-pf="openai"><span class="capsule">plain</span></div><span class="capsule" data-pf="grok">grok</span>')
    await paint()
    const plain = box.firstElementChild!
    expect(sameColor(textColor(plain), token('--tone-neutral-ink'))).toBe(true)
    expect(sameColor(fill(plain), token('--tone-neutral-fill'))).toBe(true)
    expectNoRing(plain, 'a neutral capsule')
    expectNoRing(grok, 'Grok')
    // where a border still borrows Grok's line, it is the neutral one: a dark-grey frame would be the heaviest edge on the page
    expect(sameColor(token('--pf-line', grok), token('--cap-neutral-line'))).toBe(true)
  })

  it('draws a category tag, a rate band, every state pill and a hue tag without a ring (round 15): the wash and the word alone', async () => {
    const [cat, off, tier, ok, err, back, info, exempt, slow, red, amber, pfTag] = host(
      '<span class="cat-tag" data-cat="6">SOCKS5</span><span class="cat-tag" data-cat="off">off</span>' +
        '<span class="capsule" data-tier="4">1.2×</span>' +
        '<span class="st-pill"><span class="status-dot status-dot--ok"></span>ok</span><span class="ld-state"><span class="status-dot status-dot--error"></span>err</span>' +
        '<span class="pf-state"><span class="status-dot status-dot--back"></span>back</span><span class="set-state"><span class="status-dot status-dot--info"></span>info</span>' +
        '<span class="st-pill" data-tone="exempt">exempt</span><span class="ld-state" data-tone="slow">slow</span>' +
        '<span class="hue-tag hue-tag--red">red</span><span class="hue-tag hue-tag--amber">amber</span><span class="hue-tag" data-pf="kimi">kimi</span>'
    )
    await paint()
    for (const [el, what] of [[cat, 'category'], [off, 'off'], [tier, 'rate band'], [ok, 'ok'], [err, 'error'], [back, 'back'], [info, 'info'], [exempt, 'exempt'], [slow, 'slow'], [red, 'hue tag'], [amber, 'amber hue tag'], [pfTag, 'platform hue tag']] as const) expectNoRing(el, what)
    expect(sameColor(textColor(tier), token('--tier-4-ink'))).toBe(true)
    // a state pill is its tone's wash and word (the slow pill reads the pills' --tone-slow-fill, round 15); --st-line is gone
    for (const [el, tone, ink] of [[ok, 'ok', '--tone-ok-ink'], [err, 'err', '--tone-err-ink'], [back, 'warn', '--tone-warn-ink'], [info, 'info', '--tone-info-ink'], [exempt, 'exempt', '--tone-exempt-ink'], [slow, 'slow', '--slow-ink']] as const) {
      expect(sameColor(fill(el), token(`--tone-${tone}-fill`)), `${tone} wash`).toBe(true)
      expect(sameColor(textColor(el), token(ink)), `${tone} word`).toBe(true)
      expect(getComputedStyle(el).getPropertyValue('--st-line').trim(), `${tone}: no --st-line`).toBe('')
    }
    expect(source('styles/status.css')).not.toMatch(/--st-line/)
    expect(source('styles/capsule.css')).not.toMatch(/--st-line/)
  })

  // Round 15: a status category tag and a badge are pills too — they take the pills' fills (a clear tint in dark), not the
  // banners' faint --*-soft
  it('paints the status category tags and the success, warning and danger badges with the pills\' tone fills', async () => {
    const els = host(
      '<span class="cat-tag" data-cat="ok">ok</span><span class="cat-tag" data-cat="warn">warn</span><span class="cat-tag" data-cat="err">err</span>' +
        '<span class="badge badge-success">ok</span><span class="badge badge-warning">warn</span><span class="badge badge-danger">err</span>'
    )
    await paint()
    for (const [i, tone] of ['ok', 'warn', 'err', 'ok', 'warn', 'err'].entries()) {
      const what = `${i < 3 ? 'category' : 'badge'} ${tone}`
      expect(sameColor(fill(els[i]), token(`--tone-${tone}-fill`)), `${what} wash`).toBe(true)
      expect(sameColor(textColor(els[i]), token(`--${tone}-ink`)), `${what} word`).toBe(true)
      expectNoRing(els[i], what)
      // in dark the pill's tint differs from the banner's faint wash (in light the pills read the status washes), except
      // the warning: round 16 made the yellow banner the yellow pill wash itself; the words 6:1 on it in dark (round 16
      // too; round 17's calmer words 4.9:1, the red 4.94), 3.3:1 in light (the amber-gold warning word 3:1, as on every
      // yellow wash)
      if (theme === 'dark') expect(sameColor(fill(els[i]), token(`--${tone}-soft`)), `${what}: ${tone === 'warn' ? 'the' : 'not the'} banner wash`).toBe(tone === 'warn')
      for (const ground of grounds()) expect(contrast(textColor(els[i]), over(fill(els[i]), ground)), `${what} on its wash`).toBeGreaterThanOrEqual(theme === 'dark' ? 4.9 : tone === 'warn' ? 3 : 3.3)
    }
  })

  // Round 15: under the pointer a capsule keeps only the outer halo of its own hue (jsdom skips @media, so the rule is read)
  it('lets a hovered capsule take the hover wash and an outer 3px halo of its hue at 12%, no inset edge', () => {
    const hover = /@media \(hover: hover\) \{\s*\.capsule--hover:hover \{([^}]*)\}/.exec(source('styles/capsule.css'))
    expect(hover, 'the hover rule').not.toBeNull()
    expect(hover![1]).toMatch(/background: var\(--cap-sel\);/)
    expect(hover![1]).toMatch(/box-shadow: 0 0 0 3px color-mix\(in oklab, var\(--cap\) 12%, transparent\);/)
    expect(hover![1]).not.toMatch(/inset/)
  })

  // Round 15: the group and alias pills, the IQ pills, the monitor's platform and rate tags, a plan's platform tag and the
  // platform-type badge drop their hairline too. Round 17 (#8): the IQ check drops its capsule altogether — a state word in
  // its status ink and the model in the second ink, no wash, ring or dot (the inks: AccountIQCell.spec.ts).
  it('draws the IQ lines with no capsule, and the monitor\'s platform and rate tags, a plan\'s platform and the platform-type badge as a wash and a word, no ring', async () => {
    const target = (model: string, verdict: IQTargetSummary['verdict'], state: IQTargetSummary['state'] = 'idle'): IQTargetSummary =>
      ({ model, enabled: true, verdict, state, gate_active: false, verdict_at: null, last_run_at: null, next_run_at: null })
    const iq = [
      mount(AccountIQCell, { props: { account: { id: 1, name: 'a', platform: 'openai', iq_targets: [target('gpt-6-astra', 'smart'), target('gpt-6.1-sol', 'degraded')], extra: {} } as never }, attachTo: document.body }),
      mount(AccountIQCell, { props: { account: { id: 2, name: 'b', platform: 'openai', iq_targets: [target('gpt-6-astra', 'smart', 'queued')], extra: {} } as never }, attachTo: document.body })
    ]
    // Round 18 (layout 「B」): the user's rate is a figure in its band's colour in a column of the status row, no longer a tag (MonitorRow specs)
    const [prov] = host('<span class="mprov" data-pf="openai">OpenAI</span>')
    await paint({ files: ['components/user/monitor/monitorDesk.css'], sfc: [['components/admin/account/table/AccountIQCell.vue', AccountIQCell]] })
    expect(iq.flatMap((w) => w.findAll('.iq-pill'))).toHaveLength(0)
    const lines = iq.flatMap((w) => w.findAll('.iq__line').map((p) => p.element as HTMLElement))
    expect(lines.map((line) => line.dataset.state)).toEqual(['smart', 'degraded', 'checking'])
    for (const line of lines) {
      expectNoRing(line, `IQ ${line.dataset.state}`)
      expect(fill(line)[3], `IQ ${line.dataset.state}: no wash`).toBe(0)
    }
    expectNoRing(prov, 'the monitor\'s platform tag')
    expect(sameColor(fill(prov), token('--plat-openai-soft')), 'the monitor\'s platform tag wash').toBe(true)
    // scoped rules read from the components: a plan's platform tag draws no shadow, the platform-type badge no outline
    const plan = /\.pd-plan__plat\[data-pf\] \{([^}]*)\}/.exec(source('components/payment/SubscriptionPlanCard.vue'))
    expect(plan, 'the plan\'s platform tag').not.toBeNull()
    expect(plan![1]).toMatch(/background: var\(--pf-fill\);/)
    expect(plan![1]).not.toMatch(/box-shadow|outline|border:/)
    const badge = source('components/common/PlatformTypeBadge.vue')
    expect(badge.slice(badge.indexOf('<style'))).not.toMatch(/outline|box-shadow|--pf-line|--cap-line/)
    iq.forEach((w) => w.unmount())
  })

  // Round 14: 「倍率部分不要白色的窗口，照上游用一层深一点的底衬出来」 — round 13 wrote the rate in its band's ink on a window of the
  // page's own colour, which read as a white patch of another colour inside the capsule. Round 15: in light the window is
  // the hue at 12% (15% left three platforms' rates at 3.2:1), the rate 3.3:1 or more on the paper (3.1:1 on the page and
  // the row states, 3.10 at worst: Gemini on a ticked row under the pointer); in dark the brighter window left
  // the rate at 4.3:1 on the clearer wash, so the window was a shade (the near-black #05080d at 24%), the rate 7:1 or more.
  // Round 16: the dark wash sits near the page (L ≈ .255), so the window is upstream's lighter pocket again — the
  // capsule's own mark at 10% over the wash, L .29–.35 over the paper, lighter than the wash, no edge — and the rate
  // reads 5:1 or more on the paper and the page. Round 17: the calmer words read 4.3:1 or more there (Zhipu 4.34 on the
  // paper, 4.63 on the page).
  it('round 19: platform groups take their upstream plan colour, usage groups stay indigo, fork platforms keep their own', async () => {
    setActivePinia(createPinia())
    const badge = (props: Record<string, string>) => mount(GroupBadge, { props: { name: 'G', ...props }, attachTo: document.body })
    const standard = badge({ platform: 'openai' })
    const subscription = badge({ platform: 'openai', subscriptionType: 'subscription' })
    const usage = badge({ platform: 'openai', subscriptionType: 'subscription', tone: 'usage' })
    const fork = badge({ platform: 'cline', subscriptionType: 'subscription' })
    await paint({ sfc: [['components/common/GroupBadge.vue', GroupBadge]] })
    const dark = theme === 'dark'
    for (const [el, word, wash] of [
      [standard.element, dark ? '#4ade80' : '#15803d', dark ? 'rgb(20 83 45 / 20%)' : '#f0fdf4'],
      [subscription.element, dark ? '#34d399' : '#047857', dark ? 'rgb(6 78 59 / 30%)' : '#d1fae5'],
      [usage.element, 'var(--cat-6-ink)', 'var(--cat-6-soft)'],
      [fork.element, 'var(--plat-cline-ink)', 'var(--plat-cline-soft)']
    ] as const) {
      expect(sameColor(textColor(el), parseColor(word, el))).toBe(true)
      expect(sameColor(fill(el), parseColor(wash, el))).toBe(true)
    }
    for (const w of [standard, subscription, usage, fork]) w.unmount()
  })

  it('writes a group’s rate in the capsule’s own ink on a shade of the capsule’s wash, readable inside every platform’s capsule', async () => {
    setActivePinia(createPinia())
    const rates = [0.01, 0.2, 1, 1.2, 1.5]
    const wrappers = COLOURED.slice(0, 6).flatMap((platform) => rates.map((rate) => mount(GroupBadge, { props: { name: 'G', platform, rateMultiplier: rate }, attachTo: document.body })))
    await paint({ sfc: [['components/common/GroupBadge.vue', GroupBadge]] })
    for (const w of wrappers) {
      const badge = w.element as HTMLElement
      const label = badge.querySelector('.group-badge__label') as HTMLElement
      expect(badge.classList.contains('capsule')).toBe(true)
      // no rate band on the label: one capsule, one colour
      expect(label.dataset.tier, 'no band hook on the rate').toBeUndefined()
      expect([...label.classList].some((c) => /^rate-t\d$/.test(c)), 'no band class on the rate').toBe(false)
      expect(sameColor(textColor(label), token('--cap-ink', badge)), 'the figures in the capsule’s own ink').toBe(true)
      // the window, worked out on the capsule: the capsule's own hue, 12% in light, 10% in dark (round 16; round 15's dark
      // window was the near-black #05080d at 24%)
      expect(sameColor(fill(label), token('--cap-window', label)), 'the window').toBe(true)
      // Round 19: group and subscription may have a different hue from a platform chip.
      expect(sameColor(fill(label), parseColor(`color-mix(in oklab, var(--cap-ink) ${theme === 'light' ? 12 : 10}%, transparent)`, badge)), 'the window’s tint').toBe(true)
      // light keeps a soft inset edge; dark draws none (upstream's pocket is a fill alone)
      if (theme === 'light') expect(getComputedStyle(label).boxShadow, 'a soft inset edge').toMatch(/inset/)
      else expect(getComputedStyle(label).boxShadow, 'no edge in dark').not.toMatch(/inset/)
      for (const [i, ground] of grounds().entries()) {
        const wash = over(fill(badge), ground)
        const window = over(fill(label), wash)
        // light: a shaded ground, a step deeper than the wash; dark (round 16): upstream's lighter pocket, a step lighter
        // than the wash, over the paper at L .29–.35 (no white haze)
        const L = (c: Rgba) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
        if (theme === 'light') expect(L(window), `${badge.dataset.pf} window deeper than its wash`).toBeLessThan(L(wash))
        else {
          expect(L(window), `${badge.dataset.pf} window lighter than its wash`).toBeGreaterThan(L(wash))
          if (i === 0) {
            // Round 19: the upstream indigo-900/20 wash has the darkest pocket of these groups (L .286).
            expect(okL(window), `${badge.dataset.pf} window L over the paper`).toBeGreaterThanOrEqual(badge.dataset.pf === 'zhipu' ? 0.285 : 0.29)
            expect(okL(window), `${badge.dataset.pf} window L over the paper`).toBeLessThanOrEqual(0.35)
          }
        }
        expect(contrast(textColor(label), window), `${badge.dataset.pf} ${label.textContent}`).toBeGreaterThanOrEqual(theme === 'dark' ? 4.3 : i === 0 ? 3.3 : 3.1)
      }
      w.unmount()
    }
  })

  /** Every ground a table row can give a capsule: the paper, the page, a hovered row, a ticked row, a ticked row under
   *  the pointer (DataTable: --color-bg-row-hover, --color-bg-selected, --color-bg-selected-hover; all opaque). */
  const rowGrounds = () =>
    ['--surface-base', '--surface-recessed', '--color-bg-row-hover', '--color-bg-selected', '--color-bg-selected-hover'].map((n) => [n, over(token(n), theme === 'dark' ? [0, 0, 0, 1] : [255, 255, 255, 1])] as const)

  // Review 13 #1: a user's own rate strikes the group's; the struck figure was the capsule's ink at 60% opacity on the
  // window, 2.63:1 in light and 4.12:1 in dark. Round 14: both figures are the capsule's own full ink (not faded) on its
  // shaded window. Round 15's windows (12% of the hue in light, a near-black shade in dark): in light 3.3:1 or more on
  // the paper and 3.1:1 on the page and every row state; 7:1 or more in dark, on every row state. Round 16's dark window
  // is upstream's lighter pocket: 5:1 or more on the paper, the page and a hovered row, 4.5:1 on a ticked row and a
  // ticked row under the pointer.
  it('writes a struck group rate beside a user’s own rate in the capsule’s full ink on every row, every platform', async () => {
    setActivePinia(createPinia())
    const pairs = [[1.5, 0.9], [0.2, 1.2], [1, 0.01]]
    const wrappers = COLOURED.flatMap((platform) => pairs.map(([rate, own]) => mount(GroupBadge, { props: { name: 'G', platform, rateMultiplier: rate, userRateMultiplier: own }, attachTo: document.body })))
    await paint({ sfc: [['components/common/GroupBadge.vue', GroupBadge]] })
    for (const w of wrappers) {
      const badge = w.element as HTMLElement
      const label = badge.querySelector('.group-badge__label') as HTMLElement
      const was = badge.querySelector('.group-badge__was') as HTMLElement
      const own = badge.querySelector('.group-badge__own') as HTMLElement
      expect(was.tagName).toBe('S')
      expect(textColor(was)[3], 'the struck figure is not faded').toBe(1)
      expect(sameColor(textColor(was), token('--cap-ink', badge)), 'struck in the capsule’s ink').toBe(true)
      expect(sameColor(textColor(own), token('--cap-ink', badge)), 'own rate in the capsule’s ink').toBe(true)
      for (const [name, ground] of rowGrounds()) {
        const window = over(fill(label), over(fill(badge), ground))
        // dark: round 16 5:1 (4.5:1 on a ticked row); round 17's calmer words 4.1:1 (hovered row 4.12) and 3.8:1 on a
        // ticked row (3.80 ticked under the pointer, Zhipu)
        const floor = theme === 'dark' ? (/selected/.test(name) ? 3.8 : 4.1) : name === '--surface-base' ? 3.3 : 3.1
        expect(contrast(textColor(was), window), `${badge.dataset.pf} struck ${was.textContent} on ${name}`).toBeGreaterThanOrEqual(floor)
        expect(contrast(textColor(own), window), `${badge.dataset.pf} own ${own.textContent} on ${name}`).toBeGreaterThanOrEqual(floor)
      }
      w.unmount()
    }
  })

  /** A dot's colour: its fill, or the hollow ring's colour for "not taking part". */
  const dotColour = (dot: HTMLElement): Rgba => (dot.classList.contains('status-dot--off') ? ringColour(dot) : fill(dot))

  // Review 13 #2: a group pill keeps its scheduling dot on its platform's tint; in light the OpenAI green dot read 3.10:1
  // on the OpenAI tint and 2.84:1 on a ticked row under the pointer. The dot takes its state's word step (--ok-ink …), a
  // step deeper than the state's mark. Round 14 lightened those words to upstream's -600 step (the gold one ≈ 3.5:1 on the
  // paper), so in light a dot keeps 3:1 on the bare paper and 2.6:1 on any tint, row and hover; dark keeps 3:1 everywhere.
  // Round 15: the gold word is the lighter amber-gold #bb7a00 (3.56:1 on the paper, was 3.92), so the light "back" dot
  // keeps 2.4:1 (2.41 at worst: the rose MiniMax pill, its dot zone hovered on a ticked row under the pointer); the pills
  // draw no ring (the dark observe dot moved to --ink-2 to keep 3:1 on the brighter tint; round 16's wash near the page
  // brings it back to --ink-3, as in light). The dark dot zone under the pointer is the mark at --sel-into over the
  // pill's wash (--pf-sel there already holds the wash: it painted it twice).
  it('keeps every scheduling dot in its state’s word step, clear on its platform’s tint, every state, every row, the dot zone hovered too', async () => {
    const stateOf: Record<string, Record<string, unknown>> = {
      ok: { group_status: 'pass' }, back: { group_status: 'rear' }, trial: { group_status: 'trial' }, unknown: { group_status: 'unknown' },
      exempt: { exempt: true }, stopped: { stop: true }
    }
    const batches = [COLOURED.slice(0, 6), COLOURED.slice(6)]
    const wrappers = Object.entries(stateOf).flatMap(([state, how]) => batches.map((platforms) => {
      const groups = platforms.map((platform, i) => ({ id: i + 1, name: `G${i}`, platform, status: 'active' }) as AdminGroup)
      const ids = groups.map((g) => String(g.id))
      const quality = {
        group_status: Object.fromEntries(ids.map((id) => [id, how.group_status ?? 'pass'])),
        stop: how.stop ? ({ reason: 'synthetic' } as never) : null,
        rear: [], trial: [],
        exemptions: how.exempt ? groups.map((g) => ({ group_id: g.id }) as never) : []
      }
      return [state, mount(AccountGroupPills, { props: { account: { id: 7, name: 'a' } as never, groups, quality: quality as never }, attachTo: document.body })] as const
    }))
    const aliases = COLOURED.map((platform) => mount(GroupAliasPill, { props: { group: { name: 'Alias', platform }, tone: 'ok' }, attachTo: document.body }))
    await paint({ sfc: [['components/admin/account/table/AccountGroupPills.vue', AccountGroupPills], ['components/common/GroupAliasPill.vue', GroupAliasPill]] })
    let measured = 0
    for (const [state, w] of wrappers) {
      for (const pill of w.findAll('[data-test="group-pill"]').map((p) => p.element as HTMLElement)) {
        const dot = pill.querySelector('.status-dot') as HTMLElement
        expect(pill.dataset.pf, 'the pill takes its platform').toBeTruthy()
        expect(dot, `${state} dot`).toBeTruthy()
        const ink = { ok: '--ok-ink', back: '--warn-ink', trial: '--info-ink', unknown: '--ink-3' }[state]
        if (ink) expect(sameColor(dotColour(dot), token(ink)), `${state} dot in ${ink}`).toBe(true)
        expectNoRing(pill, `${pill.dataset.pf} group pill`)
        expect(contrast(dotColour(dot), rowGrounds()[0][1]), `${pill.dataset.pf} ${state} dot on the paper`).toBeGreaterThanOrEqual(3)
        const floor = theme === 'dark' ? 3 : state === 'back' ? 2.4 : 2.6
        for (const [name, ground] of rowGrounds()) {
          const tint = over(fill(pill), ground)
          const hovered = over(parseColor('color-mix(in oklab, var(--cap-ink) 10%, transparent)', pill), tint)
          for (const [where, under] of [['tint', tint], ['hovered dot zone', hovered]] as const) {
            expect(contrast(dotColour(dot), under), `${pill.dataset.pf} ${state} dot on the ${where} over ${name}`).toBeGreaterThanOrEqual(floor)
            measured++
          }
        }
      }
    }
    expect(measured).toBe(6 * 12 * 5 * 2)
    // jsdom skips @media, so the hover rules the model above stands for are read from the component
    const pills = source('components/admin/account/table/AccountGroupPills.vue')
    // Round 19: in both themes the zone tints the group's existing wash once with its own word colour.
    expect(pills).toMatch(/\.pill\[data-pf\] \.pill__dot:hover,\s*\.pill\[data-pf\] \.pill__text:hover:not\(:disabled\) \{\s*background: color-mix\(in oklab, var\(--cap-ink\) 10%, transparent\);/)
    for (const w of aliases) {
      const pill = w.element as HTMLElement
      const dot = pill.querySelector('.status-dot') as HTMLElement
      expectNoRing(pill, `${pill.dataset.pf} alias pill`)
      for (const [name, ground] of rowGrounds()) expect(contrast(fill(dot), over(fill(pill), ground)), `alias ${pill.dataset.pf} on ${name}`).toBeGreaterThanOrEqual(3)
    }
  })
})
