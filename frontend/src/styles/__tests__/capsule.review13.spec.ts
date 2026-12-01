// Round 13 (P): every capsule, badge and tag is one style — the same hue's wash, the same hue's deeper words and a hairline
// of the hue (styles/capsule.css), coloured as upstream colours its badges: a model, a group and a platform by the
// platform (data-pf), the other kinds by their category (data-cat), a rate by its band (data-tier), a state by its tone.
// Round 14, the owner (12-01): 「原版的字体、边框颜色都比较淡，你的版本颜色过深，对比度和饱和度过高」, 「各种边框不要过于明显……淡化边框、
// 渐变过渡」 and, of a group's rate, 「倍率部分不要白色的窗口，照上游用一层深一点的底（bg-black/10）衬出来，边框淡化」. So the words are
// upstream's -600 step (3.3:1 or more on the paper, lighter than round 13's 4.5:1 words), the hairline is the hue at 14% in
// both themes (was 30% / 22%; the neutral one 8% / 10%), and a group's rate sits on a shade of the capsule's own hue
// (--cap-window, 15% light / 22% dark, with a soft inset edge), written in the capsule's own ink, not a rate band's.
// Read with the app's real CSS in both themes; words measured on the wash composited over the paper and the page ground.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import GroupBadge from '@/components/common/GroupBadge.vue'
import GroupAliasPill from '@/components/common/GroupAliasPill.vue'
import AccountGroupPills from '@/components/admin/account/table/AccountGroupPills.vue'
import type { AdminGroup } from '@/types'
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

  /** Round 14's floors for a capsule's words: light, upstream's -600 step (a gold word is the lightest, ≈ 3.5:1 on the
   *  paper, ≈ 3:1 on its wash); dark, round 12's glowing inks */
  const FLOOR = theme === 'light' ? { paper: 3.3, wash: 2.8 } : { paper: 9, wash: 6 }

  it('round 14: draws the hairline at 14% of the hue in both themes and the neutral one at 8% / 10% of the ink (faint borders)', async () => {
    host('<span class="capsule">x</span>')
    await paint()
    const root = getComputedStyle(document.documentElement)
    expect(root.getPropertyValue('--cap-line-mix').trim()).toBe('14%')
    expect(sameColor(token('--cap-neutral-line'), parseColor(`color-mix(in oklab, var(--ink-1) ${theme === 'light' ? 8 : 10}%, transparent)`))).toBe(true)
    // the window under a group's rate: the capsule's own hue at 15% (light) / 22% (dark), with a soft inset edge, no white
    expect(root.getPropertyValue('--cap-window-mix').trim()).toBe(theme === 'light' ? '15%' : '22%')
    expect(root.getPropertyValue('--cap-window-edge')).toMatch(/^\s*inset /)
  })

  it('paints a model or platform capsule in its platform: the wash, the -600 words and a faint hairline of the hue, readable on the wash and on the hover wash', async () => {
    const tags = host(COLOURED.map((pf) => `<span class="capsule capsule--code capsule--hover" data-pf="${pf}">${pf}-model</span>`).join(''))
    await paint()
    for (const [i, pf] of COLOURED.entries()) {
      const tag = tags[i]
      expect(sameColor(textColor(tag), token(`--plat-${pf}-ink`)), `${pf} words`).toBe(true)
      expect(sameColor(fill(tag), token(`--plat-${pf}-soft`)), `${pf} wash`).toBe(true)
      expect(sameColor(hairline(tag), parseColor(`color-mix(in oklab, var(--plat-${pf}) var(--cap-line-mix), transparent)`, tag)), `${pf} hairline`).toBe(true)
      expect(contrast(textColor(tag), grounds()[0]), `${pf} on the paper`).toBeGreaterThanOrEqual(FLOOR.paper)
      // light words, not round 13's deep ones: at most ≈ 5:1 on the paper
      if (theme === 'light') expect(contrast(textColor(tag), grounds()[0]), `${pf} on the paper`).toBeLessThanOrEqual(5.2)
      for (const ground of grounds()) {
        expect(contrast(textColor(tag), over(fill(tag), ground)), `${pf} on its wash`).toBeGreaterThanOrEqual(FLOOR.wash)
        expect(contrast(textColor(tag), over(token('--cap-sel', tag), ground)), `${pf} on the hover wash`).toBeGreaterThanOrEqual(FLOOR.wash)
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

  // Round 14: 「倍率部分不要白色的窗口，照上游用一层深一点的底衬出来」 — round 13 wrote the rate in its band's ink on a window of the
  // page's own colour, which read as a white patch of another colour inside the capsule.
  it('writes a group’s rate in the capsule’s own ink on a shade of the capsule’s own hue, readable inside every platform’s capsule', async () => {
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
      // the window: the capsule's own hue at --cap-window-mix, worked out on the capsule
      expect(sameColor(fill(label), token('--cap-window', label)), 'the window').toBe(true)
      expect(sameColor(fill(label), parseColor(`color-mix(in oklab, var(--plat-${badge.dataset.pf}) var(--cap-window-mix), transparent)`, badge)), 'the window is the capsule’s hue').toBe(true)
      expect(getComputedStyle(label).boxShadow, 'a soft inset edge').toMatch(/inset/)
      for (const ground of grounds()) {
        const wash = over(fill(badge), ground)
        const window = over(fill(label), wash)
        // a shaded ground, not a white one: a step deeper than the wash in light, a step brighter in dark
        const L = (c: Rgba) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
        if (theme === 'light') expect(L(window), `${badge.dataset.pf} window deeper than its wash`).toBeLessThan(L(wash))
        else expect(L(window), `${badge.dataset.pf} window brighter than its wash`).toBeGreaterThan(L(wash))
        expect(contrast(textColor(label), window), `${badge.dataset.pf} ${label.textContent}`).toBeGreaterThanOrEqual(theme === 'light' ? 2.7 : 4.3)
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
  // shaded window — upstream's -600 words, ≈ 3:1 on the window in light, 4.5:1 in dark.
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
        const floor = theme === 'light' ? 2.7 : 4.3
        expect(contrast(textColor(was), window), `${badge.dataset.pf} struck ${was.textContent} on ${name}`).toBeGreaterThanOrEqual(floor)
        expect(contrast(textColor(own), window), `${badge.dataset.pf} own ${own.textContent} on ${name}`).toBeGreaterThanOrEqual(floor)
      }
      w.unmount()
    }
  })

  /** A dot's colour: its fill, or the hollow ring's colour for "not taking part". */
  const dotColour = (dot: HTMLElement): Rgba => (dot.classList.contains('status-dot--off') ? hairline(dot) : fill(dot))

  // Review 13 #2: a group pill keeps its scheduling dot on its platform's tint; in light the OpenAI green dot read 3.10:1
  // on the OpenAI tint and 2.84:1 on a ticked row under the pointer. The dot takes its state's word step (--ok-ink …), a
  // step deeper than the state's mark. Round 14 lightened those words to upstream's -600 step (the gold one ≈ 3.5:1 on the
  // paper), so in light a dot keeps 3:1 on the bare paper and 2.6:1 on any tint, row and hover; dark keeps 3:1 everywhere.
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
        const ink = { ok: '--ok-ink', back: '--warn-ink', trial: '--info-ink' }[state]
        if (ink) expect(sameColor(dotColour(dot), token(ink)), `${state} dot in ${ink}`).toBe(true)
        expect(contrast(dotColour(dot), rowGrounds()[0][1]), `${pill.dataset.pf} ${state} dot on the paper`).toBeGreaterThanOrEqual(3)
        for (const [name, ground] of rowGrounds()) {
          const tint = over(fill(pill), ground)
          const hovered = over(token('--pf-sel', pill), tint)
          for (const [where, under] of [['tint', tint], ['hovered dot zone', hovered]] as const) {
            expect(contrast(dotColour(dot), under), `${pill.dataset.pf} ${state} dot on the ${where} over ${name}`).toBeGreaterThanOrEqual(theme === 'light' ? 2.6 : 3)
            measured++
          }
        }
      }
    }
    expect(measured).toBe(6 * 12 * 5 * 2)
    for (const w of aliases) {
      const pill = w.element as HTMLElement
      const dot = pill.querySelector('.status-dot') as HTMLElement
      for (const [name, ground] of rowGrounds()) expect(contrast(fill(dot), over(fill(pill), ground)), `alias ${pill.dataset.pf} on ${name}`).toBeGreaterThanOrEqual(3)
    }
  })
})
