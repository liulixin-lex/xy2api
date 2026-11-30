import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 11 (C1): the category colours (platforms, rate bands, generic categories, probe records) are fresh and bright,
   and still read: words at 4.5:1 or more on the paper, on their own wash and on the chosen (deeper) wash; marks (a dot,
   a bar, a ring) at 3:1 or more on the paper. Washes are composited over the paper the way the browser does (sRGB alpha);
   the browser-measured table for the production build is in 设计规划/开发/C1/报告.md. */
const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', '..', p), 'utf8')
const category = read('styles/category.css')
const light = read('styles/theme/graphite-light.css')
const dark = read('styles/theme/graphite-dark.css')

const block = (css: string, head: string) => css.slice(css.indexOf(head), css.indexOf('\n}', css.indexOf(head)))
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
const lightTokens = tokens(block(category, ':root {'))
const darkTokens = { ...lightTokens, ...tokens(block(category, ':root.dark {')) }
const paper = { light: tokens(light)['--surface-base'], dark: tokens(dark)['--surface-base'] }
const page = { light: tokens(light)['--surface-recessed'], dark: tokens(dark)['--surface-recessed'] }

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const over = (fg: string, a: number, bg: string) => '#' + rgb(fg).map((c, i) => Math.round((c * a + rgb(bg)[i] * (1 - a)) * 255).toString(16).padStart(2, '0')).join('')
const pct = (v: string) => parseFloat(v) / 100

const NAMES = Object.keys(lightTokens).filter((k) => /^--(plat-(?!grok|command_code|default)[a-z_]+|tier-\d|cat-\d)$/.test(k))

describe.each([['light', lightTokens, paper.light, page.light], ['dark', darkTokens, paper.dark, page.dark]] as const)('%s theme', (_theme, t, bg, pageBg) => {
  it('defines the whole set: 12 coloured platforms, 5 rate bands, 8 categories, each with -ink and -soft', () => {
    expect(NAMES.filter((n) => n.startsWith('--plat-'))).toHaveLength(12)
    expect(NAMES.filter((n) => n.startsWith('--tier-'))).toHaveLength(5)
    expect(NAMES.filter((n) => n.startsWith('--cat-'))).toHaveLength(8)
    for (const n of NAMES) for (const s of ['', '-ink']) expect(t[n + s], n + s).toMatch(/^#[0-9a-f]{6}$/)
  })

  it.each(NAMES)('%s: the mark reads at 3:1 on the paper, the words at 4.5:1 on the paper, the wash and the chosen wash', (n) => {
    expect(contrast(t[n], bg), 'mark').toBeGreaterThanOrEqual(3)
    expect(contrast(t[`${n}-ink`], bg), 'words').toBeGreaterThanOrEqual(4.5)
    const soft = t[`${n}-soft`]
    const own = /color-mix\(in oklab, (#[0-9a-f]{6}) (\d+)%/.exec(soft)
    const washHex = own ? own[1] : t[n]
    const washA = own ? pct(own[2]) : pct(t['--soft-mix'])
    // chips sit on the paper and on the page ground (the plaza's filters): both count
    for (const ground of [bg, pageBg]) {
      expect(contrast(t[`${n}-ink`], over(washHex, washA, ground)), `on the wash over ${ground}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t[`${n}-ink`], over(t[n], pct(t['--sel-mix']), ground)), `on the chosen wash over ${ground}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('draws the probe records clear of the card: 2:1 or more in light (a deliberate exception), 6:1 or more in dark', () => {
    // Round 11 (C2, the controller's decision): in light the owner asked for the reference's fresh, bright records, so the
    // ok, slow and failed records sit at 2.5, 2.05 and 2.8:1 on the white card. Colour is not the only cue: a record's
    // state is also its height (full, about 60%, about 35%) and a tap or focus reads its time, state and latency; no
    // words are drawn on the probe colours (the readings use -ink or -display tokens).
    for (const n of ['--probe-ok', '--probe-slow', '--probe-fail']) {
      expect(contrast(t[n], bg), n).toBeGreaterThanOrEqual(_theme === 'light' ? 2 : 6)
    }
  })
})
