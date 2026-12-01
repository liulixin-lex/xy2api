import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 11, C2 (owner, with two reference screenshots of another relay console): 「适当参考这类材质和风格。界面清爽一些。」
   - pure white cards on a very light cool grey page, a barely-there sky wash at the top of the page ground only;
   - cards: a very faint edge and one soft, spread shadow (the shadow carries the elevation, not a frame);
   - a white sidebar in light (white shell, grey canvas), the page ground in dark;
   - pills: lighter washes (8% light, 15% dark) with the same saturated words;
   - brighter probe records: green and red the brightest that still pass 3:1 on the card, the slow record a bright amber.
   Round 11, C3 (owner: 「整体还是以浅绿浅蓝色为主，不要这种土黄色或琥珀色……液态纸张」): the probe records are mint, a paler
   mint for slow, rose for failed (reference three); the card keeps one spread shadow, gains a close one and a liquid rim
   (faint on top, firmer at the bottom). These read the theme files; the browser-measured tables are in 设计规划/开发/C2/报告.md
   and C3/报告.md. */
const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const light = strip(read('theme/graphite-light.css'))
const dark = strip(read('theme/graphite-dark.css'))
const category = strip(read('category.css'))
const space = strip(read('theme/fx-space.css'))

const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
const block = (css: string, head: string) => css.slice(css.indexOf(head), css.indexOf('\n}', css.indexOf(head)))
const L = tokens(light), D = tokens(dark)
const catLight = tokens(block(category, ':root {'))
const catDark = { ...catLight, ...tokens(block(category, ':root.dark {')) }

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
function oklch(h: string): [number, number, number] {
  const [r, g, b] = rgb(h).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const Lk = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [Lk, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360]
}
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
/** The alpha of an rgba() colour, the last argument (works with rgba(var(--line-rgb), .075) too). */
const alpha = (v: string) => Number(/,\s*([\d.]+)\)\s*$/.exec(v)![1])

describe('crisp base (round 11, C2)', () => {
  it('cards are pure white on a light cool grey page; the elevated sheets are white too', () => {
    expect(L['--surface-base']).toBe('#ffffff')
    expect(L['--surface-elevated']).toBe('#ffffff')
    const [Lp, Cp, Hp] = oklch(L['--surface-recessed'])
    expect(Lp).toBeGreaterThan(0.965)
    expect(Cp).toBeGreaterThan(0.003) // cool, not a flat grey
    expect(Hp).toBeGreaterThan(230)
    expect(Hp).toBeLessThan(270)
  })

  it('draws the card edge very faint in light, and lets one soft spread shadow carry the elevation (a close one under it)', () => {
    expect(alpha(L['--paper-line'])).toBeLessThanOrEqual(0.08)
    for (const t of [L, D]) {
      const layers = t['--paper-shadow'].split(/,(?![^(]*\))/).map((l) => l.trim())
      expect(layers.length).toBeLessThanOrEqual(2)
      const spread = layers[layers.length - 1]
      const [, , y, blur] = /^(\d+)px (\d+)px (\d+)px/.exec(spread.replace(/^0 /, '0px '))!.map(Number)
      expect(y).toBeGreaterThan(0)
      expect(blur).toBeGreaterThanOrEqual(12)
    }
    for (const l of L['--paper-shadow'].split(/,(?![^(]*\))/)) expect(alpha(l.trim())).toBeLessThanOrEqual(0.12)
  })

  it('gives the paper a liquid rim (round 11, C3): light from above, so the top edge is the faintest in light and the brightest in dark; no sheen (round 12, A)', () => {
    expect(alpha(L['--paper-edge-top'])).toBeLessThan(alpha(L['--paper-edge-side']))
    expect(alpha(L['--paper-edge-side'])).toBeLessThan(alpha(L['--paper-edge-bottom']))
    expect(alpha(L['--paper-edge-bottom'])).toBeLessThanOrEqual(0.12)
    expect(alpha(D['--paper-edge-top'])).toBeGreaterThan(alpha(D['--paper-edge-side']))
    // Round 12 (A): the dark sheen (2.8% white over the paper's top 140px) lifted that band by +.022 lightness: a grey film. Gone.
    expect(D['--paper-sheen']).toBe('none')
    expect(L['--paper-sheen']).toBe('none')
  })

  it('has a barely-there sky wash on the light page ground only, gone within 400px', () => {
    const [Lp] = oklch(L['--surface-recessed'])
    for (const t of ['--wash-top', '--wash-mid']) {
      const [Lw, Cw, Hw] = oklch(L[t])
      expect(Math.abs(Lw - Lp), t).toBeLessThanOrEqual(0.015)
      expect(Cw, t).toBeLessThanOrEqual(0.02)
      expect(Hw, t).toBeGreaterThan(200)
      expect(Hw, t).toBeLessThan(250)
    }
    expect(D['--wash-top']).toBeUndefined()
    expect(space).toMatch(/--sp-wash: none;/)
    expect(space).toMatch(/var\(--sp-air\) 400px\)/)
    expect(space).toMatch(/\.app-bg \.bg-1 \{ background: var\(--sp-wash\), var\(--sp-air\); \}/)
  })

  it('gives the light theme a white sidebar and the dark theme one on the page ground', () => {
    expect(L['--shell-side']).toBe('var(--surface-base)')
    expect(D['--shell-side']).toBe('var(--surface-recessed)')
    expect(space).toMatch(/--sp-side: var\(--shell-side, var\(--sp-air\)\);/)
    expect(space).toMatch(/\.sidebar \{\s*background: var\(--sp-side\);/)
  })

  it('washes pills lighter than round 11’s first pass (12% / 16%), as in the reference', () => {
    expect(parseFloat(catLight['--soft-mix'])).toBeLessThanOrEqual(10)
    expect(parseFloat(catDark['--soft-mix'])).toBeLessThanOrEqual(15)
    // Round 11 (C4): each wash is a bright tone of its hue at its own alpha (color-mix(in oklab, #… N%, transparent)), so
    // compare what the eye sees: the chosen wash (the mark at --sel-mix, drawn with a ring) stays deeper than the resting
    // one in light and brighter in dark, over the card.
    const comp = (hex: string, a: number, bg: string) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * a + parseInt(bg.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, '0')).join('')
    const own = (v: string) => { const m = /color-mix\(in oklab, (#[0-9a-f]{6}) (\d+)%/.exec(v)!; return [m[1], parseFloat(m[2]) / 100] as const }
    for (const n of ['--tier-2', '--cat-1', '--plat-gemini']) {
      const [lw, la] = own(catLight[`${n}-soft`]), [dw, da] = own(catDark[`${n}-soft`])
      expect(oklch(comp(catLight[n], parseFloat(catLight['--sel-mix']) / 100, '#ffffff'))[0], n).toBeLessThan(oklch(comp(lw, la, '#ffffff'))[0] - 0.008)
      // round 12 (A, B): the dark paper is darker and the washes quieter; the chosen one still reads a clear step brighter (its ring carries the rest)
      expect(oklch(comp(catDark[n], parseFloat(catDark['--sel-mix']) / 100, D['--surface-base']))[0], n).toBeGreaterThan(oklch(comp(dw, da, D['--surface-base']))[0] + 0.012)
    }
  })

  it('draws the probe records as reference three: a bright mint, a paler mint for slow, a rose for failed — no amber', () => {
    // The controller's exception (COLOR-TOKENS.md): the records carry their state in height and readings too.
    const slowL = L[catLight['--probe-slow'].slice(4, -1)], slowD = D[catDark['--probe-slow'].slice(4, -1)]
    expect(catLight['--probe-slow']).toBe('var(--slow)')
    const ok = contrast(catLight['--probe-ok'], '#ffffff')
    expect(ok).toBeGreaterThanOrEqual(2.3)
    expect(ok).toBeLessThan(3) // as bright as the reference, not the 3:1 marks' darker step
    expect(oklch(catLight['--probe-ok'])[0]).toBeGreaterThanOrEqual(0.69)
    expect(contrast(catLight['--probe-fail'], '#ffffff')).toBeGreaterThanOrEqual(3)
    // ok and slow are one mint, slow a clearly paler step of it; failed is far from both
    for (const [okHex, slowHex] of [[catLight['--probe-ok'], slowL], [catDark['--probe-ok'], slowD]]) {
      const [Lo, , Ho] = oklch(okHex), [Ls, , Hs] = oklch(slowHex)
      expect(Ls).toBeGreaterThan(Lo + 0.05)
      expect(hueGap(Ho, Hs)).toBeLessThanOrEqual(12)
      expect(Hs < 60 || Hs > 115).toBe(true) // no amber, no yellow
    }
    expect(hueGap(oklch(catLight['--probe-ok'])[2], oklch(catLight['--probe-fail'])[2])).toBeGreaterThanOrEqual(100)
    expect(contrast(slowL, '#ffffff')).toBeGreaterThanOrEqual(1.5)
    // dark: every record well clear of the card
    for (const v of [catDark['--probe-ok'], slowD, catDark['--probe-fail']]) expect(contrast(v, D['--surface-base']), v).toBeGreaterThanOrEqual(5.5)
  })

  it('gives tables a faint neutral header band: off the white rows, lighter than the page, words at 4.5:1 or more', () => {
    const head = L['--surface-head'], page = L['--surface-recessed']
    expect(oklch(head)[0]).toBeLessThan(1)
    expect(oklch(head)[0]).toBeGreaterThan(oklch(page)[0])
    expect(oklch(head)[1]).toBeLessThanOrEqual(0.008)
    for (const ink of ['--ink-1', '--ink-2', '--ink-3']) expect(contrast(L[ink], head), ink).toBeGreaterThanOrEqual(4.5)
    const dHead = D['--surface-head']
    expect(oklch(dHead)[0]).toBeGreaterThan(oklch(D['--surface-base'])[0])
    for (const ink of ['--ink-1', '--ink-2', '--ink-3']) expect(contrast(D[ink], dHead), ink).toBeGreaterThanOrEqual(4.5)
    expect(read('tokens.css')).toMatch(/--color-bg-header: var\(--surface-head\);/)
  })

  it('keeps the light status marks bright (lightness .62 or more) and their words at 4.5:1 on the card', () => {
    for (const s of ['--ok', '--err', '--info']) {
      expect(oklch(L[s])[0], s).toBeGreaterThanOrEqual(0.62)
      expect(contrast(L[`${s}-ink`], '#ffffff'), `${s}-ink`).toBeGreaterThanOrEqual(4.5)
    }
  })
})
