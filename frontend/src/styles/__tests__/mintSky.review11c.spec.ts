import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 11, wave 3 (C3). Owner, supplement three: 「整体还是以浅绿浅蓝色为主，不要这种土黄色或琥珀色。然后你这轮玻璃效果减弱的
   过渡了，也有点过于圆润了……光学、悬浮背景、和磨砂质感、亚克力质感、液态纸张、悬停漂浮交互等还是需要带上一些。清爽的同时，
   刚柔并济，且不杂乱不躁。」
   - no amber and no yellow anywhere in the palette: the Tailwind amber-* / yellow-* classes the pages still write turn
     coral, the rate bands and generic categories lose their amber, the interaction colour is a sky leaning cyan;
   - frost and acrylic come back on the floating bars and the overlays, always through tokens that fall back to solid;
   - a faint mint and sky backdrop behind the page, static, linear (no glowing orbs);
   - a shared hover-float hook for clickable cards (transform and a pseudo-element's opacity only).
   These read the source files; the browser measurements are in 设计规划/开发/C3/报告.md.
   Round 14 (12-01) reverses the colour half of this. The owner: 「各种模块的配色不要杂交，最好纯一些……绿色就绿色，蓝色就蓝色，
   不要青蓝色。黄色就黄色、红色就红色，不要土黄色、土红色。淡黄色、淡红色、淡蓝色、淡绿色、淡紫色之类很好」. Yellow is back (the
   amber-* / yellow-* classes are one clean yellow ramp, lemon to gold), and what is guarded now is no EARTHY yellow (no ochre,
   no dull mustard); the interaction colour is a clean blue, not a sky leaning cyan; and the meaning colours sit at their pure
   hues, away from the old mint, coral, rose and cyan. The frost, the backdrop and the hover float stay.
   Round 15 (the owner: the gold words still read earthy): round 14's olive gold words (#a87800, #b28100: H 80–82 at
   L .60–.64) count as earthy too, and the yellow words are an amber-gold (H 68–76, chroma .125 or more, as upstream's
   text-amber-600); the ramp's dark steps follow (H 72 → 65), the light steps stay lemon.
   Round 16 (the owner of dark: 「太亮了，会晃眼」; port upstream sub2api's mainline colours): in dark the -200 / -300 / -400
   steps the pages write (dark:text-amber-300 …) take the console's dark word ladder (accents.css, a second .dark block);
   the ramps below are the light ladder (@theme static), and the dark amber and yellow steps are one amber-gold (H 78–96),
   never a lemon and never earthy. */
const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', '..', p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const accents = strip(read('styles/theme/accents.css'))
/** The light ladder: the @theme static block (round 16: a second .dark block re-declares -200 / -300 / -400 for dark). */
const ladder = accents.slice(accents.indexOf('@theme static {'), accents.indexOf('\n}', accents.indexOf('@theme static {')))
/** Round 16: the dark word ladder, the one .dark block of accents.css that writes Tailwind steps. */
const darkLadder = (() => {
  const blocks = [...accents.matchAll(/\n\.dark \{([^}]*)\}/g)].map((m) => m[1]).filter((b) => /--color-[a-z]+-\d+:/.test(b))
  expect(blocks, 'one dark ladder block').toHaveLength(1)
  return blocks[0]
})()
const styleCss = strip(read('style.css'))
const category = strip(read('styles/category.css'))
const optics = strip(read('styles/theme/fx-optics.css'))
const status = strip(read('styles/status.css'))
const themeIndex = read('styles/theme/index.css')

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
function hexOklch(h: string): [number, number, number] {
  const [r, g, b] = rgb(h).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360]
}
/** oklch() → sRGB hex (clipped), as the browser paints an in-gamut colour. */
function oklchHex(L: number, C: number, H: number): string {
  const a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const enc = (v: number) => { const x = Math.min(1, Math.max(0, v)); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055 }
  return '#' + [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((v) => Math.round(enc(v) * 255).toString(16).padStart(2, '0')).join('')
}
const ramp = (css: string, name: string) => [...css.matchAll(new RegExp(`--color-${name}-(\\d+): oklch\\(([\\d.]+)% ([\\d.]+) ([\\d.]+)\\);`, 'g'))]
  .map((m) => ({ step: Number(m[1]), L: Number(m[2]) / 100, C: Number(m[3]), H: Number(m[4]) }))
/** Round 15: an earthy yellow is a yellow-to-amber hue (60°–110°) with real colour that is not a light step (a lemon or
    cream, L ≥ .78) and is either dull (chroma under .11: a mustard, ochre or khaki) or a dark olive (H 78 or more below
    L .70, such as round 14's #a87800). Round 14 had only the first half. */
const earthy = (L: number, C: number, H: number, dull = 0.11) => C >= 0.05 && H >= 60 && H <= 110 && L < 0.78 && (C < dull || (H >= 78 && L < 0.7))
/** Round 15: a yellow word in light is an amber-gold, H 68–76 and chroma .125 or more. */
const amberGold = (C: number, H: number) => H >= 68 && H <= 76 && C >= 0.125
/** The pure centre of each meaning colour (round 14), and how far a mark or a word may sit from it. */
const PURE = { green: 150, blue: 258, violet: 293, orange: 47, red: 25, yellow: 88, pink: 354, indigo: 277, purple: 304, teal: 182, rose: 12, cyan: 215, sky: 242 }
const WANT: Record<string, keyof typeof PURE> = {
  'tier-1': 'green', 'tier-2': 'blue', 'tier-3': 'violet', 'tier-4': 'orange', 'tier-5': 'red',
  'cat-1': 'blue', 'cat-2': 'violet', 'cat-3': 'yellow', 'cat-4': 'pink', 'cat-5': 'orange', 'cat-6': 'indigo', 'cat-7': 'green', 'cat-8': 'red',
  // platforms keep upstream's identity hues (deepseek teal, minimax rose, composite cyan, typesafe sky are theirs, not
  // meaning colours); OpenCode Go is upstream's amber again, drawn as a clean yellow
  'plat-openai': 'green', 'plat-anthropic': 'orange', 'plat-gemini': 'blue', 'plat-antigravity': 'purple', 'plat-kimi': 'pink',
  'plat-zhipu': 'indigo', 'plat-deepseek': 'teal', 'plat-minimax': 'rose', 'plat-composite': 'cyan', 'plat-opencode_go': 'yellow',
  'plat-typesafe': 'sky', 'plat-cline': 'violet',
}
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

describe('yellow is yellow, never earthy (round 14; round 11 C3 had banned yellow)', () => {
  it('makes the Tailwind amber and yellow ramps one clean yellow ramp: lemon light steps, amber-gold dark steps (round 15), never ochre', () => {
    const yellow = ramp(ladder, 'yellow')
    expect(yellow).toHaveLength(11)
    expect(ramp(ladder, 'amber')).toEqual(yellow)
    for (const s of yellow) {
      expect(s.H, `yellow-${s.step}`).toBeGreaterThanOrEqual(64) // Tailwind's own dark yellows slide to H 54–58: ochre, rust
      expect(s.H, `yellow-${s.step}`).toBeLessThanOrEqual(105)
    }
    // lemon at the light end (50–500 at H 88 or more), amber-gold at the dark end, the hue only turning warmer down the ramp
    for (const s of yellow.filter((x) => x.step <= 500)) expect(s.H, `yellow-${s.step} lemon`).toBeGreaterThanOrEqual(88)
    for (let i = 1; i < yellow.length; i++) expect(yellow[i].H, `yellow-${yellow[i].step}`).toBeLessThanOrEqual(yellow[i - 1].H)
    // the light steps (the washes) are clear yellows, and the word steps (600, 700) a clear amber-gold: no dull mustard and
    // no dark olive where words are written. The deep text steps (800–950: dark words on pale fills) are left out — at that
    // lightness sRGB holds little chroma of any yellow
    for (const s of yellow.filter((x) => x.step <= 700)) expect(earthy(s.L, s.C, s.H), `yellow-${s.step}`).toBe(false)
    for (const s of yellow.filter((x) => x.step === 600 || x.step === 700)) expect(amberGold(s.C, s.H), `yellow-${s.step} amber-gold`).toBe(true)
    // words at -600 are the warning ink's step (round 15: the ink moved from -700's lightness to -600's): an amber-gold at
    // about 3.6:1 on the paper, upstream's text-amber-600 class of word — never below 3.5:1, never deep
    const s600 = yellow.find((s) => s.step === 600)!
    const c600 = contrast(oklchHex(s600.L, s600.C, s600.H), '#ffffff')
    expect(c600).toBeGreaterThanOrEqual(3.5)
    expect(c600).toBeLessThan(4.5)
    const warnInk = /--warn-ink: (#[0-9a-f]{6});/.exec(strip(read('styles/theme/graphite-light.css')))![1]
    expect(Math.abs(s600.L - hexOklch(warnInk)[0]), 'yellow-600 sits at the warning ink\'s lightness').toBeLessThanOrEqual(0.02)
    expect(Math.abs(s600.H - hexOklch(warnInk)[2]), 'yellow-600 is the warning ink\'s hue').toBeLessThanOrEqual(2)
    // the dark steps stay amber-gold (H 64–76, chroma .08 or more), each darker than the last
    const dark = yellow.filter((s) => s.step >= 600)
    for (let i = 1; i < dark.length; i++) expect(dark[i].L, `yellow-${dark[i].step}`).toBeLessThan(dark[i - 1].L)
    for (const s of dark) {
      expect(s.H, `yellow-${s.step}`).toBeLessThanOrEqual(76)
      expect(s.C, `yellow-${s.step}`).toBeGreaterThanOrEqual(0.08)
    }
    // the v3 yellow palette in style.css is gone (it would sit under accents.css and confuse the next reader)
    expect(styleCss).not.toMatch(/--color-yellow-\d+: #/)
  })

  // Round 16: in dark the pages' amber and yellow words (-400 / -300 / -200) are one amber-gold, upstream's amber level
  // moved a touch toward yellow: H 78–96 (a lemon sits past 96, an ochre under 78), with colour (chroma .09 or more, no
  // olive or khaki at these lightnesses), turning toward yellow as it lightens, never earthy.
  // Round 17 (「方案二」, the owner's pick from a live preview): one notch calmer, L −.06 and chroma ×.68: -400 L .765
  // chroma .109, -300 L .82 chroma .082, -200 L .85 chroma .068 — colour .065 or more, and below L .78 the dull line
  // at chroma .105 (round 15: .11; the -400 word sits at .109)
  it('in dark (round 16; round 17 calmer) the amber and yellow -200 / -300 / -400 are one amber-gold ladder: H 78–96, never lemon, never earthy', () => {
    const yellow = ramp(darkLadder, 'yellow')
    expect(yellow.map((s) => s.step)).toEqual([200, 300, 400])
    expect(ramp(darkLadder, 'amber')).toEqual(yellow)
    for (const s of yellow) {
      expect(s.H, `dark yellow-${s.step}`).toBeGreaterThanOrEqual(78)
      expect(s.H, `dark yellow-${s.step} not a lemon`).toBeLessThanOrEqual(96)
      expect(s.C, `dark yellow-${s.step} not olive`).toBeGreaterThanOrEqual(0.065)
      const [L, C, H] = hexOklch(oklchHex(s.L, s.C, s.H))
      expect(earthy(L, C, H, 0.105), `dark yellow-${s.step}`).toBe(false)
    }
    // -400 the warmest (the amber-gold word), -200 the most yellow (a pale gold)
    for (let i = 1; i < yellow.length; i++) expect(yellow[i].H, `dark yellow-${yellow[i].step}`).toBeLessThanOrEqual(yellow[i - 1].H)
    // and it stays apart from the dark orange: 25° or more at every step
    const orange = ramp(darkLadder, 'orange')
    orange.forEach((o, i) => expect(hueGap(o.H, yellow[i].H), `dark orange-${o.step}`).toBeGreaterThanOrEqual(25))
  })

  it('keeps orange orange and yellow yellow: at every step the two ramps sit 25° or more apart, orange\'s light steps a peach (Tailwind\'s own)', () => {
    const orange = ramp(ladder, 'orange'), yellow = ramp(ladder, 'yellow')
    expect(orange).toHaveLength(11)
    orange.forEach((o, i) => expect(hueGap(o.H, yellow[i].H), `orange-${o.step}`).toBeGreaterThanOrEqual(25))
    for (const s of orange.filter((x) => x.step <= 300)) expect(s.H, `orange-${s.step}`).toBeLessThanOrEqual(76)
    for (const s of orange.filter((x) => x.step >= 500)) { expect(s.H, `orange-${s.step}`).toBeGreaterThanOrEqual(35); expect(s.H, `orange-${s.step}`).toBeLessThanOrEqual(50) }
  })

  it('gives the rate bands, the generic categories and the platforms no earthy yellow, and every one its pure hue (12° or less; a light yellow word an amber-gold)', () => {
    const light = category.slice(category.indexOf(':root {'), category.indexOf(':root.dark {'))
    const dark = category.slice(category.indexOf(':root.dark {'))
    for (const block of [light, dark]) {
      const own = Object.fromEntries([...block.matchAll(/(--(?:tier-\d|cat-\d|plat-[a-z_]+)): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]))
      for (const m of block.matchAll(/(--(?:tier-\d|cat-\d|plat-[a-z_]+)(?:-ink)?): (#[0-9a-f]{6});/g)) {
        const [L, C, H] = hexOklch(m[2])
        expect(earthy(L, C, H), m[1]).toBe(false)
        const want = WANT[m[1].slice(2).replace(/-ink$/, '')]
        expect(want, m[1]).toBeDefined()
        if (block === light && want === 'yellow' && m[1].endsWith('-ink')) {
          // round 15: the light yellow words are an amber-gold (H ≈ 73), 15° or less warmer than their lemon mark
          expect(amberGold(C, H), `${m[1]} ${H.toFixed(1)} amber-gold`).toBe(true)
          const mark = own[m[1].replace(/-ink$/, '')]
          expect(mark, `${m[1]}'s mark`).toBeDefined()
          expect(hueGap(H, hexOklch(mark)[2]), `${m[1]} vs its mark`).toBeLessThanOrEqual(15)
        } else expect(hueGap(H, PURE[want]), `${m[1]} ${H.toFixed(1)} vs ${want}`).toBeLessThanOrEqual(12)
      }
      // the old earthy ambers (Tailwind's own amber-500 and its neighbours) are not written anywhere
      expect(block).not.toMatch(/#f3a51b|#eca902|#f9b306/)
    }
  })

  it('orders the rate bands cheap-green → blue → a quiet light-violet middle → orange → red (round 14: pure hues)', () => {
    const hex = (n: string) => new RegExp(`${n}: (#[0-9a-f]{6});`).exec(category)![1]
    const h = [1, 2, 3, 4, 5].map((i) => hexOklch(hex(`--tier-${i}`))[2])
    expect(h[0]).toBeGreaterThanOrEqual(140); expect(h[0]).toBeLessThanOrEqual(160) // green (round 11's 163 mint is gone)
    expect(h[1]).toBeGreaterThanOrEqual(250); expect(h[1]).toBeLessThanOrEqual(265) // blue (round 11's teal is gone)
    // the middle (1×) is a clean light violet (round 11 C4: 「去掉发灰发脏的含义色，例如倍率 1× 的钢蓝灰」): a real hue, not grey,
    // on the far side of the wheel from the dear oranges and reds, and kept clear of the blue below it
    const [, c3, h3] = hexOklch(hex('--tier-3'))
    expect(c3).toBeGreaterThanOrEqual(0.09)
    expect(h3).toBeGreaterThanOrEqual(285); expect(h3).toBeLessThanOrEqual(300)
    expect(hueGap(h3, h[1])).toBeGreaterThanOrEqual(25)
    expect(h[3]).toBeGreaterThanOrEqual(40); expect(h[3]).toBeLessThanOrEqual(55) // orange (round 11's coral at 42 leaned red)
    expect(h[4]).toBeGreaterThanOrEqual(18); expect(h[4]).toBeLessThanOrEqual(32) // red, not the old pink-leaning rose
    expect(hueGap(h[3], h[4])).toBeGreaterThanOrEqual(15)
  })

  it('makes the Tailwind primary ramp the interaction blue (the blue ramp itself, H 250–268): white words read on primary-600 at 4.5:1', () => {
    const steps = ramp(styleCss, 'primary')
    expect(steps).toHaveLength(11)
    expect(steps).toEqual(ramp(ladder, 'blue'))
    for (const s of steps) {
      expect(s.H, `primary-${s.step}`).toBeGreaterThanOrEqual(250)
      expect(s.H, `primary-${s.step}`).toBeLessThanOrEqual(268)
    }
    const p600 = steps.find((s) => s.step === 600)!
    expect(contrast('#ffffff', oklchHex(p600.L, p600.C, p600.H))).toBeGreaterThanOrEqual(4.5)
  })

  it('names a slow tone (round 14: a light yellow) for slow and degraded pills, on the pills\' slow fill (round 15)', () => {
    expect(status).toMatch(/\[data-tone='slow'\] \{\s*--st-ink: var\(--slow-ink\);\s*--st-fill: var\(--tone-slow-fill\);\s*\}/)
    // the pills' slow fill: the slow wash in light, the clear yellow tint of the warning pill in dark (round 15)
    const toneBlock = (head: string) => accents.slice(accents.indexOf(head), accents.indexOf('\n}', accents.indexOf(head)))
    expect(toneBlock('\n:root {')).toMatch(/--tone-slow-fill: var\(--slow-soft\);/)
    const dark = toneBlock('\n.dark {')
    const fill = /--tone-slow-fill: (color-mix\([^;]+\));/.exec(dark)
    expect(fill, 'a dark slow fill').not.toBeNull()
    expect(fill![1]).toBe(/--tone-warn-fill: (color-mix\([^;]+\));/.exec(dark)![1])
  })

  it('repaints the onboarding tour’s inline amber tip boxes in the warning wash (round 14: a light yellow)', () => {
    expect(strip(read('styles/onboarding.css'))).toMatch(/\.driver-popover \[style\*="#fef3c7"\] \{[^}]*background: var\(--warn-soft\) !important;/)
  })
})

describe('optics, frost and acrylic (round 11, C3)', () => {
  it('loads the optics layer after the app layer and before the phone layer', () => {
    const order = ['app.css', 'fx-optics.css', 'phone.css'].map((f) => themeIndex.indexOf(`@import './${f}' layer(xy);`))
    expect(order.every((i) => i > 0)).toBe(true)
    expect(order[0]).toBeLessThan(order[1])
    expect(order[1]).toBeLessThan(order[2])
  })

  it('frosts through tokens only, and every token falls back to solid with reduced transparency or without backdrop-filter', () => {
    const decls = [...optics.matchAll(/(?<![-(])backdrop-filter:\s*([^;]+);/g)].map((m) => m[1].trim()).filter((v) => !/^none/.test(v) && !v.includes(') or ('))
    expect(new Set(decls)).toEqual(new Set(['var(--acrylic-filter)', 'var(--acrylic-pop-filter)']))
    const reduce = /:root\[data-transparency="reduce"\] \{([^}]*)\}/.exec(optics)![1]
    expect(reduce).toMatch(/--acrylic-filter: none;/)
    expect(reduce).toMatch(/--acrylic-pop-filter: none;/)
    expect(reduce).toMatch(/--acrylic-bar-bg: var\(--surface-base\);/)
    expect(reduce).toMatch(/--acrylic-pop-bg: var\(--surface-elevated\);/)
    expect(optics).toMatch(/@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\) \{\s*:root \{[^}]*--acrylic-filter: none;[^}]*--acrylic-pop-filter: none;/)
    // frost, not grain, not refraction, not glow
    expect(optics).not.toMatch(/feTurbulence|url\(#|radial-gradient|drop-shadow\(/)
    // the blur stays moderate: a frosted pane, not a smear
    for (const m of optics.matchAll(/blur\((\d+)px\)/g)) expect(Number(m[1])).toBeLessThanOrEqual(24)
  })

  it('keeps the budget: only the bars and the overlays frost, the sidebar is translucent without a blur, layers under a modal turn solid', () => {
    const frosted = [...optics.matchAll(/([^{}]+)\{[^}]*(?<![-(])backdrop-filter:\s*var\(--acrylic[^}]*\}/g)].map((m) => m[1].trim())
    for (const sel of frosted) expect(sel).toMatch(/\.cbar|\.tbar|\.pop|\.xy-glass-pop|\.dropdown|\.palette|\.drawer|\.modal-content/)
    expect(frosted.join(' ')).not.toMatch(/sidebar|paper|card|bg-1/)
    expect(optics).toMatch(/#app\[inert\] :is\(\.cbar, \.tbar\) \{[^}]*backdrop-filter: none !important;/)
    expect(optics).toMatch(/:is\(\.pop\[inert\], \.drawer-host\[inert\] \.drawer, \[data-base-dialog\]\[inert\] \.modal-content\) \{[^}]*backdrop-filter: none;/)
  })

  it('lays a static mint and sky backdrop on the fixed page ground: linear washes masked off the top, no orb, no fixed attachment', () => {
    const rule = /\.app-bg \.bg-1::before \{([^}]*)\}/.exec(optics)![1]
    expect(rule).toMatch(/var\(--wash-mint\)/)
    expect(rule).toMatch(/var\(--wash-sky\)/)
    expect(rule).not.toMatch(/radial-gradient|conic-gradient|fixed|animation|transition/)
    expect(rule).toMatch(/mask-image: linear-gradient\(180deg, transparent 0/)
  })

  it('gives the paper a liquid rim from the theme tokens (static, no blend mode)', () => {
    const rule = /\.paper::before \{([^}]*)\}/.exec(optics)![1]
    expect(rule).toMatch(/border-color: var\(--paper-edge-top\) var\(--paper-edge-side\) var\(--paper-edge-bottom\);/)
    expect(rule).not.toMatch(/mix-blend-mode|animation|transition/)
  })
})

describe('hover float hook (round 11, C3)', () => {
  it('lifts a [data-hover-float] element 1–2px with transform only, on a fine hovering pointer with full motion', () => {
    const media = /@media \(hover: hover\) and \(pointer: fine\) \{([\s\S]*?)\n\}/.exec(optics)![1]
    expect(media).toMatch(/:root\[data-motion="full"\]:not\(\[data-static\]\) \[data-hover-float\]:hover \{ transform: translate3d\(0, var\(--float-lift\), 0\); \}/)
    expect(media).toMatch(/\[data-hover-float\]:hover::after \{ opacity: 1; \}/)
    const lift = Number(/--float-lift: (-?[\d.]+)px;/.exec(optics)![1])
    expect(Math.abs(lift)).toBeGreaterThanOrEqual(1)
    expect(Math.abs(lift)).toBeLessThanOrEqual(2)
  })

  it('animates only transform (round 14: on the elastic spring) and the shadow pseudo-element’s opacity', () => {
    // round 14, the owner: 「交互要有一点弹性、流畅」 — the float lifts on the elastic profile (utils/interactionSpring.ts), a
    // small overshoot, and still moves only transform
    const own = /\n\[data-hover-float\] \{([^}]*)\}/.exec(optics)![1]
    expect(own).toMatch(/transition: transform var\(--spring-elastic-dur, \d+ms\) var\(--spring-elastic, var\(--ease-out\)\);/)
    const after = /\[data-hover-float\]::after \{([^}]*)\}/.exec(optics)![1]
    expect(after).toMatch(/transition: opacity /)
    expect(after).toMatch(/box-shadow: var\(--float-shadow\);/)
    expect(after).toMatch(/pointer-events: none;/)
    expect(optics).not.toMatch(/\[data-hover-float\][^{]*\{[^}]*transition:[^;]*(all|box-shadow|top|margin)/)
    // reduced motion and the screenshot mode land at once
    expect(optics).toMatch(/:root:is\(\[data-motion="reduce"\], \[data-static\]\) \[data-hover-float\],\s*:root:is\(\[data-motion="reduce"\], \[data-static\]\) \[data-hover-float\]::after \{ transition-duration: 0ms; \}/)
  })

  it('positions the host only where the page has not (zero specificity)', () => {
    expect(optics).toMatch(/:where\(\[data-hover-float\]\) \{ position: relative; \}/)
  })
})
