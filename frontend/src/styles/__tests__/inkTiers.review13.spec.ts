/**
 * Round 13 (T): the words' ink tiers and the small marks' colours (styles/inkTiers.css), checked on the computed colour
 * pairs, both themes, on every row state of a table (plain, hovered, ticked, ticked and hovered, the target wash, the
 * usage list's open row):
 * - the tiers, value → second → time and ids → label, step down in contrast and each reads at 4.5:1 or more; the light
 *   value tier is lighter than --ink-1 (the owner: "不要过于深和重"); the dark tiers are round 12's Windows-checked
 *   inks or lighter, never dimmer than the words they replace;
 * - a table body takes the tiers for the old palette's text steps and the theme's inks, and no body word stays under
 *   4.5:1 (light gray-400 was 2.7:1, dark gray-500 3.6:1);
 * - the Token marks: input green, output blue, cache violet (not teal), each glyph 3:1, each figure 4.5:1;
 * - the ⓘ and row tools: faint but 3:1 at rest; the latency bands four distinct hues, none amber or yellow;
 * - review 3: each latency band's bar (and the no-figure bar) 3:1 or more on every row ground and on the request
 *   drawer's surface, both themes; the bars' hues as far apart as the words'.
 * Colours are read from the stylesheets and mixed the way the browser mixes them (color-mix in oklab).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(__dirname, '../..')
const read = (p: string) => readFileSync(resolve(SRC, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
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

describe('round 13: ink tiers and mark colours', () => {
  it.each(THEMES)('%s: value, second, time-and-id and label tiers step down and each reads 4.5:1 or more on every row', (t) => {
    const ladder = ['--tx-1', '--tx-2', '--tx-3', '--tx-4', '--tx-empty'].map((n) => [n, minOnRows(t, tok(t, n))] as const)
    for (const [n, c] of ladder) expect(c, `${t} ${n}`).toBeGreaterThanOrEqual(4.5)
    for (let i = 1; i < 4; i++) expect(ladder[i][1], `${ladder[i][0]} ≤ ${ladder[i - 1][0]}`).toBeLessThanOrEqual(ladder[i - 1][1])
  })

  it('light: the value tier is lighter than --ink-1 (the owner: too dark and heavy) and keeps a step over the second', () => {
    const paper = tok('light', '--surface-base')
    expect(contrast(tok('light', '--tx-1'), paper)).toBeLessThan(contrast(tok('light', '--ink-1'), paper) - 2)
    expect(contrast(tok('light', '--tx-1'), paper)).toBeGreaterThan(contrast(tok('light', '--tx-2'), paper) + 3)
    // A cool slate, not a flat grey (the owner: "不要灰感过重"): a little more chroma than the round-12 inks
    for (const n of ['--tx-1', '--tx-2', '--tx-3', '--tx-4']) expect(chroma(tok('light', n)), n).toBeGreaterThan(chroma(tok('light', '--ink-2')))
  })

  it('dark: the tiers are round 12\'s inks or lighter, never dimmer than the words they replace', () => {
    // Before: value fg-primary (--ink-1), second dark:text-gray-300, time and ids dark:text-gray-400, labels gray-400 / -500
    const style = read('style.css')
    const gray = (step: number) => new RegExp(`--color-gray-${step}: (#[0-9a-f]{6});`).exec(style)![1]
    expect(tok('dark', '--tx-1')).toBe(tok('dark', '--ink-1'))
    expect(lum(tok('dark', '--tx-2'))).toBeGreaterThanOrEqual(lum(gray(300)))
    expect(lum(tok('dark', '--tx-3'))).toBeGreaterThanOrEqual(lum(gray(400)))
    expect(lum(tok('dark', '--tx-4'))).toBeGreaterThanOrEqual(lum(gray(400)))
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

  it.each(THEMES)('%s: Token marks — input green, output blue, cache violet; glyphs 3:1, figures 4.5:1 on every row', (t) => {
    const H = { in: hue(tok(t, '--tok-in')), out: hue(tok(t, '--tok-out')), cache: hue(tok(t, '--tok-cache')) }
    expect(H.in).toBeGreaterThan(135)
    expect(H.in).toBeLessThan(160) // green, not emerald's teal (167–170)
    expect(H.out).toBeGreaterThan(235)
    expect(H.out).toBeLessThan(265) // blue
    expect(H.cache).toBeGreaterThan(280)
    expect(H.cache).toBeLessThan(305) // the cache violet, apart from both
    for (const n of ['--tok-in', '--tok-out', '--tok-cache', '--tok-cw']) expect(minOnRows(t, tok(t, n)), `${t} ${n}`).toBeGreaterThanOrEqual(3)
    for (const n of ['--tok-in-ink', '--tok-out-ink', '--tok-cache-ink', '--tok-cw-ink']) expect(minOnRows(t, tok(t, n)), `${t} ${n}`).toBeGreaterThanOrEqual(4.5)
  })

  it.each(THEMES)('%s: the ⓘ and row tools are faint at rest but 3:1 on every row; blue under the pointer', (t) => {
    const rest = minOnRows(t, tok(t, '--hint'))
    expect(rest).toBeGreaterThanOrEqual(3)
    expect(rest).toBeLessThan(minOnRows(t, tok(t, '--tx-4')))
    expect(tok(t, '--hint-on')).toBe(tok(t, '--accent-ink'))
  })

  it.each(THEMES)('%s: the latency bands are four distinct hues, words 4.5:1 on every row, none amber or yellow', (t) => {
    const bands = ['good', 'warn', 'slow', 'crit']
    const hues = bands.map((b) => hue(tok(t, `--lat-${b}`)))
    for (const b of bands) expect(minOnRows(t, tok(t, `--lat-${b}`)), `${t} ${b}`).toBeGreaterThanOrEqual(4.5)
    for (const b of bands) for (const n of [`--lat-${b}`, `--lat-${b}-bar`]) {
      const h = hue(tok(t, n))
      expect(h >= 60 && h <= 115, `${n} ${h.toFixed(0)}`).toBe(false)
    }
    for (let i = 1; i < hues.length; i++) for (let j = 0; j < i; j++) expect(Math.abs(hues[i] - hues[j]), `${bands[i]} vs ${bands[j]}`).toBeGreaterThanOrEqual(12)
  })

  // Review 3 (Astra): the light green and orange bars were 2.89 / 2.79 on the paper and 2.58 / 2.49 on a ticked row
  // under the pointer. The bar carries the band (beside a figure in the same hue), a non-text mark: 3:1 or more.
  it.each(THEMES)('%s: every latency bar reads 3:1 or more on every row ground and the drawer, the bands apart', (t) => {
    const bars = ['good', 'warn', 'slow', 'crit', 'none'].map((b) => [b, tok(t, `--lat-${b}-bar`)] as const)
    for (const [b, hex] of bars) {
      for (const [ground, bg] of grounds(t)) expect(contrast(hex, bg), `${t} ${b} bar on ${ground} ${bg}`).toBeGreaterThanOrEqual(3)
    }
    const hues = bars.slice(0, 4).map(([, hex]) => hue(hex))
    for (let i = 1; i < hues.length; i++) for (let j = 0; j < i; j++) expect(Math.abs(hues[i] - hues[j]), `bar ${i} vs ${j}`).toBeGreaterThanOrEqual(12)
    // The bar stays a lighter step than its band's words (fresh, not the words' depth), in light
    if (t === 'light') for (const b of ['good', 'warn', 'slow', 'crit']) expect(lum(tok(t, `--lat-${b}-bar`)), b).toBeGreaterThan(lum(tok(t, `--lat-${b}`)))
  })
})
