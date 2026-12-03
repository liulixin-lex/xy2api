/**
 * Round 13 (T), revised in round 14: the words' ink tiers and the small marks' colours (styles/inkTiers.css), checked on
 * the computed colour pairs, both themes, on every row state of a table (plain, hovered, ticked, ticked and hovered, the
 * target wash, the usage list's open row).
 *
 * Round 14, the owner (12-01): 「原版的字体、边框颜色都比较淡，你的版本颜色过深，对比度和饱和度过高」 and 「Token 列的颜色也不对：
 * 照上游，缓存读取蓝色，缓存写入淡黄色」. So the light tiers step out to upstream's own grays instead of holding 4.5:1 each:
 * - the tiers, value → second → time and ids → label → empty dash, step down; value ≈ 12:1, second ≈ 6:1, time and ids
 *   ≈ 4.5:1, labels ≈ 3:1, the empty dash upstream's own gray-400 (≈ 2.5:1) — each lighter than round 13's step, none
 *   lighter than the upstream gray it stands for; the dark tiers are round 12's inks (the second softened to --ink-2);
 * - a table body takes the tiers for the old palette's text steps and the theme's inks;
 * - the Token marks take upstream's hues, pure: input green, output violet, cache read blue, cache write yellow (a light
 *   yellow mark, a clear gold figure, never ochre); figures 3.3:1 or more on the paper, marks lighter than their figures
 *   and still visible (1.5:1); in dark every figure 9:1 on the paper;
 * - the ⓘ and row tools: a faint grey at rest (≈ upstream gray-400), blue under the pointer;
 * - the latency bands four distinct pure hues — good green, warn gold, slow orange, crit red — words 3.3:1 on the paper,
 *   each bar its band's lighter mark in the same hue.
 * Round 15 (the owner: the gold figures read earthy, the greens heavy): in light the cache-write figure and the warn
 * band's words are an amber-gold (#bb7a00, H 72, chroma .135, as upstream's text-amber-600) under a light yellow mark
 * (H 86); the input-token figure and the good band are upstream's green-600 step (#009c47, L .605, 3.6:1 on the card).
 * Round 16 (the owner of dark: 「太亮了，会晃眼」; port upstream sub2api's mainline colours): the dark figures and latency words
 * are upstream's -400 level (L .70–.84, chroma .12–.185; figures 6.5:1 on the paper, 5.5:1 on every row), the marks and
 * bars its -500 level, a step deeper than their words and 3:1 or more on every row (rounds 14–15: 9:1 and 7:1).
 * Colours are read from the stylesheets and mixed the way the browser mixes them (color-mix in oklab).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hexOf } from './colourValue'

const SRC = resolve(__dirname, '../..')
const read = (p: string) => readFileSync(resolve(SRC, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
// Round 17: the dark theme's oklch() values (「方案二」) read as the browser paints them, #rrggbb (colourValue.ts)
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], hexOf(m[2].trim())]))
const block = (css: string, head: string) => { const at = css.indexOf(head); expect(at, head).toBeGreaterThanOrEqual(0); return css.slice(at, css.indexOf('\n}', at)) }

const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const unlin = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
function oklab(h: string): number[] {
  const [r, g, b] = rgb(h).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function fromOklab([L, A, B]: number[]): string {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, unlin(v))) * 255).toString(16).padStart(2, '0')).join('')
}
const hue = (h: string) => { const [, a, b] = oklab(h); return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 }
const chroma = (h: string) => { const [, a, b] = oklab(h); return Math.hypot(a, b) }

const tiers = read('styles/inkTiers.css')
const tokensCss = read('styles/tokens.css')
const base = tokens(tokensCss.slice(0, tokensCss.indexOf('\n.dark {')))
const baseDark = tokens(block(tokensCss, '\n.dark {'))
const THEME = {
  light: {
    ...base,
    ...tokens(block(read('styles/theme/graphite-light.css'), ':root[data-palette="graphite"]:not([data-theme="dark"]) {')),
    ...tokens(block(tiers, ':root {')),
  },
  dark: {
    ...base,
    ...baseDark,
    ...tokens(block(read('styles/theme/graphite-dark.css'), ':root[data-palette="graphite"][data-theme="dark"] {')),
    ...tokens(block(tiers, ':root {')),
    ...tokens(block(tiers, '\n.dark {')),
  },
}
type Theme = keyof typeof THEME
function colour(t: Theme, value: string): string {
  const v = value.trim()
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase()
  const ref = /^var\((--[a-z0-9_-]+)(?:,.*)?\)$/.exec(v)
  if (ref) return colour(t, THEME[t][ref[1]])
  const mix = /^color-mix\(in oklab, (.+?) ([\d.]+)%, (.+)\)$/.exec(v)
  if (mix) { const p = Number(mix[2]) / 100, a = oklab(colour(t, mix[1])), b = oklab(colour(t, mix[3])); return fromOklab(a.map((x, i) => x * p + b[i] * (1 - p))) }
  throw new Error(`unresolved ${v}`)
}
const tok = (t: Theme, name: string) => colour(t, `var(${name})`)
/** Every ground a body word sits on: the row states (DataTable), the usage list's open row (usage.css .is-active). */
const rows = (t: Theme) => [
  ...['--color-bg-surface', '--color-bg-row-hover', '--color-bg-selected', '--color-bg-selected-hover', '--color-bg-target'].map((n) => [n, tok(t, n)]),
  ['usage open row', colour(t, 'color-mix(in oklab, var(--surface-base) 91%, var(--accent))')],
] as const
/** The request drawer's surface (the drawer is a panel on --surface-elevated) and the page under a bar at the edge. */
const grounds = (t: Theme) => [...rows(t), ['drawer', tok(t, '--surface-elevated')], ['page', tok(t, '--surface-recessed')]] as const
const minOnRows = (t: Theme, fg: string) => Math.min(...rows(t).map(([, bg]) => contrast(fg, bg)))
const THEMES: Theme[] = ['light', 'dark']

const paper = (t: Theme) => tok(t, '--surface-base')
const onPaper = (t: Theme, n: string) => contrast(tok(t, n), paper(t))
const near = (h: number, centre: number, tol: number) => Math.min(Math.abs(h - centre), 360 - Math.abs(h - centre)) <= tol
const lightness = (h: string) => oklab(h)[0]
/** Round 15: a yellow word in light is an amber-gold — H 68–76, chroma .125 or more (round 14's olive gold, H 80 at L .60,
    read earthy); a dark yellow word a light gold near yellow's centre (H 90 ± 12), chroma .11 or more (round 17,
    「方案二」: one notch calmer, .105 or more — the amber word is L .766, chroma .109). */
const expectYellowWord = (t: Theme, n: string, mark: string) => {
  const [h, c] = [hue(tok(t, n)), chroma(tok(t, n))]
  if (t === 'light') {
    expect(h, `${n} H ${h.toFixed(1)}`).toBeGreaterThanOrEqual(68)
    expect(h, `${n} H ${h.toFixed(1)}`).toBeLessThanOrEqual(76)
    expect(c, n).toBeGreaterThanOrEqual(0.125)
  } else {
    expect(near(h, 90, 12), `${t} ${n} H ${h.toFixed(0)}`).toBe(true)
    expect(c, n).toBeGreaterThanOrEqual(0.105)
  }
  // the word and its mark one colour: 15° or less apart
  expect(near(h, hue(tok(t, mark)), 15), `${t} ${n} vs ${mark}`).toBe(true)
}
/** Upstream sub2api's gray steps (Tailwind v3 gray), the words our tiers stand for */
const UPSTREAM = { gray300: '#d1d5db', gray400: '#9ca3af', gray500: '#6b7280' }

describe('round 14: ink tiers and mark colours', () => {
  it('light: value, second, time-and-id, label and empty tiers step down to upstream\'s lighter ladder (12 / 6 / 4.5 / 3 / 2.5 :1)', () => {
    const ladder = ['--tx-1', '--tx-2', '--tx-3', '--tx-4', '--tx-empty'].map((n) => [n, onPaper('light', n)] as const)
    const band: Record<string, [number, number]> = { '--tx-1': [10, 13.5], '--tx-2': [5, 7.5], '--tx-3': [4.3, 5.3], '--tx-4': [2.7, 3.6], '--tx-empty': [2.0, 2.7] }
    for (const [n, c] of ladder) {
      expect(c, `${n} on the paper`).toBeGreaterThanOrEqual(band[n][0])
      expect(c, `${n} on the paper`).toBeLessThanOrEqual(band[n][1])
    }
    // the order holds on every row state, not only on the paper
    for (const [, bg] of rows('light')) {
      const cs = ladder.map(([n]) => contrast(tok('light', n), bg))
      for (let i = 1; i < cs.length; i++) expect(cs[i], `${ladder[i][0]} under ${ladder[i - 1][0]} on ${bg}`).toBeLessThan(cs[i - 1])
    }
    // the reading tiers (value, second) still read 4.5:1 on every row state
    for (const n of ['--tx-1', '--tx-2']) expect(minOnRows('light', tok('light', n)), n).toBeGreaterThanOrEqual(4.5)
    // none lighter than the upstream gray it stands for (second gray-500, label gray-400, the empty dash gray-400 itself:
    // upstream's faint dash, never down at gray-300)
    expect(onPaper('light', '--tx-2')).toBeGreaterThanOrEqual(contrast(UPSTREAM.gray500, '#ffffff'))
    expect(onPaper('light', '--tx-4')).toBeGreaterThanOrEqual(contrast(UPSTREAM.gray400, '#ffffff'))
    expect(onPaper('light', '--tx-empty')).toBeGreaterThanOrEqual(contrast(UPSTREAM.gray400, '#ffffff') - 0.05)
    expect(onPaper('light', '--tx-empty')).toBeGreaterThan(contrast(UPSTREAM.gray300, '#ffffff'))
  })

  it('dark: value, second, time-and-id and label tiers step down and each reads 4.5:1 or more on every row', () => {
    const ladder = ['--tx-1', '--tx-2', '--tx-3', '--tx-4', '--tx-empty'].map((n) => [n, minOnRows('dark', tok('dark', n))] as const)
    for (const [n, c] of ladder) expect(c, `dark ${n}`).toBeGreaterThanOrEqual(4.5)
    for (let i = 1; i < 4; i++) expect(ladder[i][1], `${ladder[i][0]} ≤ ${ladder[i - 1][0]}`).toBeLessThanOrEqual(ladder[i - 1][1])
  })

  it('light: lighter than round 13 (the owner: 「颜色过深，对比度过高」) and lighter than the page\'s own inks, a cool slate', () => {
    // round 13's light tiers on the paper: 12.2 / 8.1 / 6.3 / 5.2, the empty dash 5.2
    const round13 = { '--tx-2': 8.1, '--tx-3': 6.3, '--tx-4': 5.2, '--tx-empty': 5.2 }
    for (const [n, c] of Object.entries(round13)) expect(onPaper('light', n), n).toBeLessThan(c - 1)
    expect(onPaper('light', '--tx-1')).toBeLessThan(onPaper('light', '--ink-1') - 2)
    expect(onPaper('light', '--tx-1')).toBeGreaterThan(onPaper('light', '--tx-2') + 3)
    // A cool slate, not a flat grey and not a tinted blue (the owner: 「不要灰感过重」)
    for (const n of ['--tx-1', '--tx-2', '--tx-3', '--tx-4']) {
      const c = tok('light', n)
      expect(chroma(c), n).toBeGreaterThanOrEqual(0.015)
      expect(chroma(c), n).toBeLessThanOrEqual(0.03)
      expect(near(hue(c), 256, 12), `${n} H ${hue(c).toFixed(0)}`).toBe(true)
    }
  })

  // Round 17 (「方案二」): the dark tiers follow the calmer inks — the second tier is --ink-2, time, ids and labels --ink-3
  // (the dark gray-400, accents.css), so the value stays the brightest; round 13–16's #989fa7 (L .70) was the light gray-400
  it('dark: the tiers are the theme\'s inks — value --ink-1, second --ink-2 (softened from gray-300), time, ids and labels --ink-3, lifted over gray-500', () => {
    // Before: value fg-primary (--ink-1), second dark:text-gray-300, time and ids dark:text-gray-400, labels gray-400 / -500
    const style = read('style.css')
    const gray = (step: number) => new RegExp(`--color-gray-${step}: (#[0-9a-f]{6});`).exec(style)![1]
    expect(tok('dark', '--tx-1')).toBe(tok('dark', '--ink-1'))
    expect(lum(tok('dark', '--tx-2'))).toBeGreaterThanOrEqual(lum(tok('dark', '--ink-2')))
    expect(lum(tok('dark', '--tx-2'))).toBeLessThanOrEqual(lum(gray(300))) // round 14: a touch softer than round 13
    expect(tok('dark', '--tx-3')).toBe(tok('dark', '--ink-3'))
    expect(tok('dark', '--tx-4')).toBe(tok('dark', '--ink-3'))
    expect(lum(tok('dark', '--tx-4'))).toBeGreaterThan(lum(gray(500)))
    expect(lum(tok('dark', '--tx-4'))).toBeGreaterThanOrEqual(lum(tok('dark', '--ink-4')))
    expect(tok('dark', '--tx-empty')).toBe(tok('dark', '--ink-4'))
  })

  it('a table body takes the tiers for the old text steps and the inks, light; dark lifts only gray-500', () => {
    const light = tokens(block(tiers, ':root:not(.dark) tbody {'))
    expect(light).toMatchObject({
      '--color-gray-900': 'var(--tx-1)', '--color-gray-700': 'var(--tx-2)', '--color-gray-600': 'var(--tx-3)',
      '--color-gray-500': 'var(--tx-4)', '--color-gray-400': 'var(--tx-empty)',
      '--ink-1': 'var(--tx-1)', '--ink-2': 'var(--tx-2)', '--ink-3': 'var(--tx-3)',
    })
    expect(light['--ink-4']).toBeUndefined()
    expect(tokens(block(tiers, '\n.dark tbody {'))).toEqual({ '--color-gray-500': 'var(--tx-4)' })
    // The steps they replace in light: gray-400 words were 2.7:1 on the paper
    const gray400 = /--color-gray-400: (#[0-9a-f]{6});/.exec(read('style.css'))![1]
    expect(contrast(gray400, '#ffffff')).toBeLessThan(4.5)
  })

  it.each(THEMES)('%s: Token marks in upstream\'s pure hues — input green, output violet, cache read blue, cache write yellow', (t) => {
    // 「照上游，缓存读取蓝色，缓存写入淡黄色」: each mark and its figure in one hue family
    const family: Record<string, [number, number]> = { '--tok-in': [150, 10], '--tok-out': [293, 10], '--tok-cache': [258, 10], '--tok-cw': [90, 10] }
    for (const [n, [centre, tol]] of Object.entries(family)) {
      expect(near(hue(tok(t, n)), centre, tol), `${t} ${n} H ${hue(tok(t, n)).toFixed(0)}`).toBe(true)
      if (n !== '--tok-cw') expect(near(hue(tok(t, `${n}-ink`)), centre, tol + 2), `${t} ${n}-ink H ${hue(tok(t, `${n}-ink`)).toFixed(0)}`).toBe(true)
    }
    // the cache-write figure (round 15): an amber-gold in light, never ochre, olive or brown; a light gold in dark
    expectYellowWord(t, '--tok-cw-ink', '--tok-cw')
    // the four parts are told apart: 25° or more between any two marks
    const hs = Object.keys(family).map((n) => hue(tok(t, n)))
    for (let i = 1; i < hs.length; i++) for (let j = 0; j < i; j++) expect(Math.min(Math.abs(hs[i] - hs[j]), 360 - Math.abs(hs[i] - hs[j]))).toBeGreaterThanOrEqual(25)
  })

  it('light: Token figures at Tailwind\'s -600 step, 3.3:1 or more on the paper; marks a lighter step, still visible on every row', () => {
    for (const n of ['--tok-in', '--tok-out', '--tok-cache', '--tok-cw']) {
      expect(onPaper('light', `${n}-ink`), `${n}-ink`).toBeGreaterThanOrEqual(3.3)
      expect(onPaper('light', `${n}-ink`), `${n}-ink`).toBeLessThanOrEqual(5.2) // light, not round 13's 5.7–6.1
      expect(minOnRows('light', tok('light', `${n}-ink`)), `${n}-ink on every row`).toBeGreaterThanOrEqual(2.9)
      expect(lum(tok('light', n)), `${n} lighter than its figure`).toBeGreaterThan(lum(tok('light', `${n}-ink`)))
      expect(minOnRows('light', tok('light', n)), `${n} on every row`).toBeGreaterThanOrEqual(1.45)
    }
    // round 15: the input figure stands on the row, never on a green wash — upstream's green-600 step, L .60–.63, 3.5:1
    // or more on the card (the words on green washes are a step deeper, #009242)
    expect(lightness(tok('light', '--tok-in-ink'))).toBeGreaterThanOrEqual(0.6)
    expect(lightness(tok('light', '--tok-in-ink'))).toBeLessThanOrEqual(0.63)
    expect(onPaper('light', '--tok-in-ink')).toBeGreaterThanOrEqual(3.5)
    expect(lightness(tok('light', '--tok-in-ink'))).toBeGreaterThan(lightness(tok('light', '--ok-ink')))
  })

  // Round 16: upstream's -400 level (L .70–.84, chroma .12–.185, 6.5:1 on the paper, 5.5:1 on every row), marks a step
  // deeper. Round 17 (「方案二」): one notch calmer, L −.06, chroma ×.68 (input green ×.70): L .655–.77, chroma .09–.13,
  // 5.5:1 on the paper, 4.9:1 on every row (output violet 4.94); only the green mark came down with its figure, so the
  // cache-write yellow mark sits .015 over its figure
  it('dark (round 17): Token figures one notch calmer, 5.5:1 or more on the paper, 4.9:1 on every row; marks no more than .02 lighter, 3:1 on every row', () => {
    for (const n of ['--tok-in', '--tok-out', '--tok-cache', '--tok-cw']) {
      const figure = tok('dark', `${n}-ink`)
      expect(lightness(figure), `${n}-ink L`).toBeGreaterThanOrEqual(0.655)
      expect(lightness(figure), `${n}-ink L`).toBeLessThanOrEqual(0.77)
      expect(chroma(figure), `${n}-ink chroma`).toBeGreaterThanOrEqual(0.09)
      expect(chroma(figure), `${n}-ink chroma`).toBeLessThanOrEqual(0.13)
      expect(onPaper('dark', `${n}-ink`), `${n}-ink`).toBeGreaterThanOrEqual(5.5)
      expect(minOnRows('dark', figure), `${n}-ink`).toBeGreaterThanOrEqual(4.9)
      expect(lightness(tok('dark', n)), `${n} no more than .02 over its figure`).toBeLessThanOrEqual(lightness(figure) + 0.02)
      expect(minOnRows('dark', tok('dark', n)), n).toBeGreaterThanOrEqual(3)
    }
  })

  it('light: the ⓘ and row tools are a faint grey at rest (≈ upstream gray-400), between the label and the empty dash; blue under the pointer', () => {
    const rest = onPaper('light', '--hint')
    expect(rest).toBeGreaterThanOrEqual(2.3)
    expect(rest).toBeLessThanOrEqual(3.2)
    expect(rest).toBeLessThan(onPaper('light', '--tx-4'))
    expect(rest).toBeGreaterThan(onPaper('light', '--tx-empty'))
    expect(chroma(tok('light', '--hint'))).toBeLessThan(0.03)
    expect(tok('light', '--hint-on')).toBe(tok('light', '--accent-ink'))
  })

  it('dark: the ⓘ and row tools are faint at rest but 3:1 on every row; blue under the pointer', () => {
    const rest = minOnRows('dark', tok('dark', '--hint'))
    expect(rest).toBeGreaterThanOrEqual(3)
    expect(rest).toBeLessThan(minOnRows('dark', tok('dark', '--tx-4')))
    expect(tok('dark', '--hint-on')).toBe(tok('dark', '--accent-ink'))
  })

  it.each(THEMES)('%s: the latency bands are four distinct pure hues — good green, warn gold (round 15: amber-gold words in light), slow orange, crit red', (t) => {
    const centre: Record<string, [number, number]> = { good: [150, 10], warn: [88, 10], slow: [47, 10], crit: [25, 10] }
    for (const [b, [c, tol]] of Object.entries(centre)) for (const n of [`--lat-${b}`, `--lat-${b}-bar`]) {
      if (n === '--lat-warn') continue
      const h = hue(tok(t, n))
      expect(near(h, c, tol), `${t} ${n} H ${h.toFixed(0)}`).toBe(true)
    }
    // the warn band's words: an amber-gold in light (H 68–76), a light gold in dark, never an earthy yellow; its bar the
    // light yellow mark of the same colour
    expectYellowWord(t, '--lat-warn', '--lat-warn-bar')
    // the good band's words in light (round 15): upstream's green-600 step, L .60–.63, 3.5:1 or more on the card
    if (t === 'light') {
      expect(lightness(tok(t, '--lat-good'))).toBeGreaterThanOrEqual(0.6)
      expect(lightness(tok(t, '--lat-good'))).toBeLessThanOrEqual(0.63)
      expect(onPaper(t, '--lat-good')).toBeGreaterThanOrEqual(3.5)
    }
    const hues = Object.keys(centre).map((b) => hue(tok(t, `--lat-${b}`)))
    for (let i = 1; i < hues.length; i++) for (let j = 0; j < i; j++) expect(Math.abs(hues[i] - hues[j]), `${i} vs ${j}`).toBeGreaterThanOrEqual(12)
  })

  it('light: latency words 3.3:1 or more on the paper (gold included), the bars the band\'s lighter mark, still visible on every ground', () => {
    for (const b of ['good', 'warn', 'slow', 'crit']) {
      expect(onPaper('light', `--lat-${b}`), b).toBeGreaterThanOrEqual(3.3)
      expect(lum(tok('light', `--lat-${b}-bar`)), `${b} bar lighter than its words`).toBeGreaterThan(lum(tok('light', `--lat-${b}`)))
    }
    for (const b of ['good', 'warn', 'slow', 'crit', 'none']) {
      for (const [ground, bg] of grounds('light')) expect(contrast(tok('light', `--lat-${b}-bar`), bg), `${b} bar on ${ground}`).toBeGreaterThanOrEqual(1.5)
    }
    // no figure: a faint grey bar, a step paler than the empty tier's dash (it is not a reading), never a hue
    expect(lum(tok('light', '--lat-none-bar')), 'the no-figure bar is paler than the empty dash').toBeGreaterThan(lum(tok('light', '--tx-empty')))
    expect(chroma(tok('light', '--lat-none-bar'))).toBeLessThan(0.03)
  })

  // Round 16: upstream's -400 level (L .70–.84, chroma .12–.185, 5.5:1 on every row), every bar a step deeper. Round 17
  // (「方案二」): the words one notch calmer, L .655–.77, chroma .10–.13, 4.8:1 on every row (crit 4.84); the bars stayed
  // but the good green's, so the warn and slow bars sit up to .02 over their words
  it('dark (round 17): latency words one notch calmer, 4.8:1 on every row; every bar no more than .02 over its words, 3:1 or more on every row ground and the drawer, the bands apart', () => {
    for (const b of ['good', 'warn', 'slow', 'crit']) {
      const word = tok('dark', `--lat-${b}`)
      expect(lightness(word), `${b} L`).toBeGreaterThanOrEqual(0.655)
      expect(lightness(word), `${b} L`).toBeLessThanOrEqual(0.77)
      expect(chroma(word), `${b} chroma`).toBeGreaterThanOrEqual(0.1)
      expect(chroma(word), `${b} chroma`).toBeLessThanOrEqual(0.13)
      expect(minOnRows('dark', word), b).toBeGreaterThanOrEqual(4.8)
      expect(lightness(tok('dark', `--lat-${b}-bar`)), `${b} bar no more than .02 over its words`).toBeLessThanOrEqual(lightness(word) + 0.02)
    }
    const bars = ['good', 'warn', 'slow', 'crit', 'none'].map((b) => [b, tok('dark', `--lat-${b}-bar`)] as const)
    for (const [b, hex] of bars) {
      for (const [ground, bg] of grounds('dark')) expect(contrast(hex, bg), `dark ${b} bar on ${ground} ${bg}`).toBeGreaterThanOrEqual(3)
    }
    const hues = bars.slice(0, 4).map(([, hex]) => hue(hex))
    for (let i = 1; i < hues.length; i++) for (let j = 0; j < i; j++) expect(Math.abs(hues[i] - hues[j]), `bar ${i} vs ${j}`).toBeGreaterThanOrEqual(12)
  })
})
