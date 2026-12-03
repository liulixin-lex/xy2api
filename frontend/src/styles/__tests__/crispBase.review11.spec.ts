import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { hexOf } from './colourValue'

/* Round 11, C2 (owner, with two reference screenshots of another relay console): 「适当参考这类材质和风格。界面清爽一些。」
   - pure white cards on a very light cool grey page, a barely-there sky wash at the top of the page ground only;
   - cards: a very faint edge and one soft, spread shadow (the shadow carries the elevation, not a frame);
   - a white sidebar in light (white shell, grey canvas), the page ground in dark;
   - pills: lighter washes (8% light, 15% dark) with the same saturated words;
   - brighter probe records: green and red the brightest that still pass 3:1 on the card, the slow record a bright amber.
   Round 11, C3 (owner: 「整体还是以浅绿浅蓝色为主，不要这种土黄色或琥珀色……液态纸张」): the probe records are mint, a paler
   mint for slow, rose for failed (reference three); the card keeps one spread shadow, gains a close one and a liquid rim
   (faint on top, firmer at the bottom). These read the theme files; the browser-measured tables are in 设计规划/开发/C2/报告.md
   and C3/报告.md.
   Round 14 (the owner, 12-01): 「渠道监控的黄色与红色不见了，剩下了全部的绿色。要有淡黄色和淡红色」 and 「原版的字体、边框颜色都比较淡，
   你的版本颜色过深，对比度和饱和度过高」: the probe records are a light green, a light yellow for slow, a light red for failed;
   the status words step out to upstream's -600 (3.3–5.2:1 on the card), the marks to its 400–500, lighter than the words.
   Round 15: in dark a capsule's chosen (and hovered) wash is the mark mixed into its clear wash (--sel-into 9%), no longer
   the mark over the paper, which pulled the hue toward the navy paper and greyed it (green H 150 → 168). */
const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const light = strip(read('theme/graphite-light.css'))
const dark = strip(read('theme/graphite-dark.css'))
const category = strip(read('category.css'))
const space = strip(read('theme/fx-space.css'))

// Round 17: the dark theme's oklch() values (「方案二」) read as the browser paints them, #rrggbb (colourValue.ts)
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], hexOf(m[2].trim())]))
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
  })

  it.each(['light', 'dark'] as const)('%s: keeps the chosen (and hovered) wash a step deeper than the resting one (light) / brighter in the same hue (dark, round 15: the mark mixed into the wash), for every category', (theme) => {
    // Round 11 (C4): each wash is a bright tone of its hue at its own alpha (color-mix(in oklab, #… N%, transparent)), so
    // compare what the eye sees over the card. Light: the chosen wash (capsule.css --cap-sel, also the hover wash) is the
    // mark at --sel-mix, deeper than the resting one (category.css: 「选中……底只比淡底深一点」; round 14 made the resting
    // washes heavier, Tailwind-200 at 34–55%, so it must still clear them). Dark, round 15: the resting wash is a clear tint
    // (some written as an opaque hex) and the chosen wash the mark mixed into it at --sel-into — .03 or more brighter, its
    // hue within 6° (the mark over the navy paper had turned the green to H 168).
    const comp = (hex: string, a: number, bg: string) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * a + parseInt(bg.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, '0')).join('')
    const own = (v: string) => {
      if (/^#[0-9a-f]{6}$/.test(v)) return [v, 1] as const
      const m = /^color-mix\(in oklab, (#[0-9a-f]{6}) (\d+)%, transparent\)$/.exec(v)
      expect(m, v).not.toBeNull()
      return [m![1], parseFloat(m![2]) / 100] as const
    }
    const oklab = (h: string) => { const [Lk, C, H] = oklch(h); return [Lk, C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180)] }
    const fromOklab = ([Lk, A, B]: number[]) => {
      const l = (Lk + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (Lk - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (Lk - 0.0894841775 * A - 1.291485548 * B) ** 3
      const enc = (x: number) => { const v = Math.min(1, Math.max(0, x)); return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055 }
      return '#' + [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
        .map((v) => Math.round(enc(v) * 255).toString(16).padStart(2, '0')).join('')
    }
    /** color-mix(in oklab, mark p, wash) premultiplied by alpha, as the browser mixes it */
    const mixInto = (mark: string, p: number, [wash, a]: readonly [string, number]) => {
      const out = p + (1 - p) * a
      const [x, y] = [oklab(mark), oklab(wash)]
      return [fromOklab(x.map((v, i) => (v * p + y[i] * a * (1 - p)) / out)), out] as const
    }
    const names = Object.keys(catLight).filter((k) => /^--(plat-[a-z_]+|tier-\d|cat-\d)$/.test(k) && /^#/.test(catLight[k]))
    expect(names.length).toBeGreaterThanOrEqual(25)
    expect(catDark['--sel-into']).toBe('9%')
    const lighter: string[] = [], darker: string[] = []
    for (const n of names) {
      if (theme === 'light') {
        const [lw, la] = own(catLight[`${n}-soft`])
        const restL = oklch(comp(lw, la, '#ffffff'))[0], selL = oklch(comp(catLight[n], parseFloat(catLight['--sel-mix']) / 100, '#ffffff'))[0]
        if (!(selL < restL - 0.003)) lighter.push(`${n} chosen L ${selL.toFixed(3)} vs resting ${restL.toFixed(3)}`)
      } else {
        const wash = own(catDark[`${n}-soft`])
        const [restD, , restH] = oklch(comp(wash[0], wash[1], D['--surface-base']))
        const [selD, , selH] = oklch(comp(...mixInto(catDark[n], parseFloat(catDark['--sel-into']) / 100, wash), D['--surface-base']))
        if (!(selD >= restD + 0.03) || hueGap(selH, restH) > 6) darker.push(`${n} chosen L ${selD.toFixed(3)} H ${selH.toFixed(1)} vs resting ${restD.toFixed(3)} H ${restH.toFixed(1)}`)
      }
    }
    if (theme === 'light') expect(lighter, 'light: chosen washes paler than the resting wash').toEqual([])
    else expect(darker, 'dark: chosen washes not a step brighter in the same hue').toEqual([])
  })

  it('writes the dark chosen wash as the mark mixed into the wash (round 15): capsule.css for categories and bands, accents.css for platforms; the plaza chips read it too', () => {
    const capsule = strip(read('capsule.css'))
    const accents = strip(read('theme/accents.css'))
    expect(capsule).toMatch(/:root\.dark \[data-cat\] \{\s*--cap-sel: color-mix\(in oklab, var\(--ct, var\(--ink-3\)\) var\(--sel-into\), var\(--ct-soft, var\(--tone-neutral-fill\)\)\);\s*\}/)
    expect(capsule).toMatch(/:root\.dark \[data-tier\] \{\s*--cap-sel: color-mix\(in oklab, var\(--tr\) var\(--sel-into\), var\(--tr-soft\)\);\s*\}/)
    expect(accents).toMatch(/:root\.dark \[data-pf\] \{\s*--pf-sel: color-mix\(in oklab, var\(--pf\) var\(--sel-into, 9%\), var\(--pf-fill\)\);\s*\}/)
    // light is unchanged: the mark at --sel-mix (18%) over nothing, a step deeper than the wash
    expect(catLight['--sel-mix']).toBe('18%')
    expect(capsule).toMatch(/\[data-cat\] \{[^}]*--cap-sel: color-mix\(in oklab, var\(--ct, var\(--ink-3\)\) var\(--sel-mix\), transparent\);/)
    expect(accents).toMatch(/\[data-pf\] \{[^}]*--pf-sel: color-mix\(in oklab, var\(--pf\) var\(--sel-mix\), transparent\);/)
    // the plaza's chips take the capsules' chosen wash under the pointer and when chosen, no wash of their own
    const plaza = read('../components/modelPlaza/PlazaFilterBar.vue')
    expect(plaza).toMatch(/\.pz-chip:is\(\[data-pf\], \[data-tier\]\):hover[^{]*\{[^}]*background: var\(--cap-sel\);/)
    expect(plaza).toMatch(/\.pz-chip:is\(\[data-pf\], \[data-tier\]\)\[aria-pressed='true'\] \{[^}]*background: var\(--cap-sel\);/)
    expect(plaza).not.toMatch(/var\(--chip-tone\) var\(--sel-mix\)/)
  })

  it('draws the probe records as round 14 asks: a light green, a light yellow for slow, a light red for failed', () => {
    // The controller's exception (COLOR-TOKENS.md): the records carry their state in height and readings too, so in light
    // they sit under 3:1 on the card on purpose (green ≈ 1.9, yellow ≈ 1.5, red ≈ 2.7) — light, not the words' depth.
    const slowL = L[catLight['--probe-slow'].slice(4, -1)], slowD = D[catDark['--probe-slow'].slice(4, -1)]
    expect(catLight['--probe-slow']).toBe('var(--slow)')
    const family: [string, string, string, number][] = [['ok', catLight['--probe-ok'], catDark['--probe-ok'], 150], ['slow', slowL, slowD, 95], ['fail', catLight['--probe-fail'], catDark['--probe-fail'], 25]]
    for (const [n, lightHex, darkHex, centre] of family) {
      // pure hues: green is green, yellow is yellow (not an earthy one), red is red (not a pink rose)
      expect(hueGap(oklch(lightHex)[2], centre), `light ${n} H ${oklch(lightHex)[2].toFixed(0)}`).toBeLessThanOrEqual(12)
      expect(hueGap(oklch(darkHex)[2], centre), `dark ${n} H ${oklch(darkHex)[2].toFixed(0)}`).toBeLessThanOrEqual(12)
      expect(oklch(lightHex)[1], `light ${n} chroma`).toBeGreaterThanOrEqual(0.13)
      // light (Tailwind 400 step): L .70 or more, visible on the card but under the 3:1 marks
      expect(oklch(lightHex)[0], `light ${n}`).toBeGreaterThanOrEqual(0.7)
      const c = contrast(lightHex, '#ffffff')
      expect(c, `light ${n} on the card`).toBeGreaterThanOrEqual(1.4)
      expect(c, `light ${n} on the card`).toBeLessThan(3)
    }
    // three states, three hues: each pair 50° or more apart (the yellow is back between the green and the red)
    for (let i = 1; i < family.length; i++) for (let j = 0; j < i; j++) {
      expect(hueGap(oklch(family[i][1])[2], oklch(family[j][1])[2]), `${family[i][0]} vs ${family[j][0]}`).toBeGreaterThanOrEqual(50)
    }
    // the failed record is the strongest of the three in light (it is the one to notice)
    expect(contrast(catLight['--probe-fail'], '#ffffff')).toBeGreaterThan(contrast(catLight['--probe-ok'], '#ffffff'))
    // dark: every record well clear of the card — round 16: the records are marks at upstream's -500 level, 4.8:1 or more
    // (rounds 14–15: 5.5:1 for brighter ones)
    for (const [, , v] of family) expect(contrast(v, D['--surface-base']), v).toBeGreaterThanOrEqual(4.8)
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

  it('keeps the light status marks bright Tailwind 400–500 steps, lighter than their words, and the words at upstream\'s -600 step', () => {
    // Round 14: the words (--x-ink) ≈ L .56–.64, 3.3–5.2:1 on the card (the gold one ≈ 3.5:1, as upstream's text-yellow-600);
    // the marks lighter than their words and in the same hue family
    for (const s of ['--ok', '--warn', '--err', '--info', '--slow']) {
      const [Lm, , Hm] = oklch(L[s]), [Li, , Hi] = oklch(L[`${s}-ink`])
      expect(Lm, s).toBeGreaterThanOrEqual(0.62)
      expect(Lm, `${s} lighter than its words`).toBeGreaterThan(Li)
      expect(hueGap(Hm, Hi), `${s} one hue`).toBeLessThanOrEqual(15)
      expect(Li, `${s}-ink`).toBeGreaterThanOrEqual(0.54)
      expect(Li, `${s}-ink`).toBeLessThanOrEqual(0.66)
      const c = contrast(L[`${s}-ink`], '#ffffff')
      expect(c, `${s}-ink`).toBeGreaterThanOrEqual(3.3)
      expect(c, `${s}-ink`).toBeLessThanOrEqual(5.2)
    }
  })
})
