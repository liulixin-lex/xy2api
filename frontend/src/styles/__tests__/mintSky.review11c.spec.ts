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
   These read the source files; the browser measurements are in 设计规划/开发/C3/报告.md. */
const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', '..', p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const accents = strip(read('styles/theme/accents.css'))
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
/** Amber, earthy yellow or yellow: a hue between 60° and 115° with some colour in it. */
const amberish = (C: number, H: number) => C >= 0.05 && H >= 60 && H <= 115

describe('no amber, no yellow (round 11, C3)', () => {
  it('turns the Tailwind amber and yellow ramps into one soft coral-orange ramp (the pages keep their class names)', () => {
    for (const name of ['amber', 'yellow']) {
      const steps = ramp(accents, name)
      expect(steps, name).toHaveLength(11)
      for (const s of steps) {
        expect(amberish(s.C, s.H), `${name}-${s.step}`).toBe(false)
        expect(s.H, `${name}-${s.step}`).toBeGreaterThanOrEqual(30)
        expect(s.H, `${name}-${s.step}`).toBeLessThanOrEqual(52)
      }
      // words at -700 read on the paper, as every other ramp's
      const s700 = steps.find((s) => s.step === 700)!
      expect(contrast(oklchHex(s700.L, s700.C, s700.H), '#ffffff')).toBeGreaterThanOrEqual(4.5)
    }
    // the v3 yellow palette in style.css is gone (it would sit under accents.css and confuse the next reader)
    expect(styleCss).not.toMatch(/--color-yellow-\d+: #/)
  })

  it('keeps the light washes of the orange ramp peachy, not cream', () => {
    for (const s of ramp(accents, 'orange').filter((x) => x.step <= 300)) expect(s.H, `orange-${s.step}`).toBeLessThanOrEqual(60)
  })

  it('gives the rate bands, the generic categories and the platforms no amber (round 12 review: OpenCode Go is lime now)', () => {
    const light = category.slice(category.indexOf(':root {'), category.indexOf(':root.dark {'))
    const dark = category.slice(category.indexOf(':root.dark {'))
    for (const block of [light, dark]) {
      for (const m of block.matchAll(/(--(?:tier-\d|cat-\d|plat-[a-z_]+)(?:-ink)?): (#[0-9a-f]{6});/g)) {
        const [, C, H] = hexOklch(m[2])
        expect(amberish(C, H), m[1]).toBe(false)
      }
      expect(block).not.toMatch(/#f3a51b|#eca902|#f9b306/)
    }
  })

  it('orders the rate bands cheap-green → teal → a quiet middle → coral → rose', () => {
    const hex = (n: string) => new RegExp(`${n}: (#[0-9a-f]{6});`).exec(category)![1]
    const h = [1, 2, 3, 4, 5].map((i) => hexOklch(hex(`--tier-${i}`))[2])
    expect(h[0]).toBeGreaterThanOrEqual(135); expect(h[0]).toBeLessThanOrEqual(160) // green
    expect(h[1]).toBeGreaterThanOrEqual(170); expect(h[1]).toBeLessThanOrEqual(195) // teal
    // the middle (1×) is a clean light lavender (round 11 C4: 「去掉发灰发脏的含义色，例如倍率 1× 的钢蓝灰」): a real hue,
    // not grey, on the far side of the wheel from both the cheap greens and the dear corals, and calmer than its neighbours
    const [, c3, h3] = hexOklch(hex('--tier-3'))
    expect(c3).toBeGreaterThanOrEqual(0.09)
    expect(h3).toBeGreaterThanOrEqual(265); expect(h3).toBeLessThanOrEqual(295)
    expect(c3).toBeLessThan(hexOklch(hex('--tier-4'))[1])
    expect(h[3]).toBeGreaterThanOrEqual(35); expect(h[3]).toBeLessThanOrEqual(52) // coral
    expect(h[4] <= 25 || h[4] >= 350).toBe(true) // rose
  })

  it('makes the Tailwind primary ramp the interaction sky: white words read on primary-600 at 4.5:1', () => {
    const steps = ramp(styleCss, 'primary')
    expect(steps).toHaveLength(11)
    for (const s of steps) {
      expect(s.H, `primary-${s.step}`).toBeGreaterThanOrEqual(218)
      expect(s.H, `primary-${s.step}`).toBeLessThanOrEqual(236)
    }
    const p600 = steps.find((s) => s.step === 600)!
    expect(contrast('#ffffff', oklchHex(p600.L, p600.C, p600.H))).toBeGreaterThanOrEqual(4.5)
  })

  it('names a slow (paler mint) tone for slow and degraded pills', () => {
    expect(status).toMatch(/\[data-tone='slow'\] \{\s*--st-ink: var\(--slow-ink\);\s*--st-fill: var\(--slow-soft\);/)
  })

  it('repaints the onboarding tour’s inline amber tip boxes in the warning coral', () => {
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

  it('animates only transform (on the standard spring) and the shadow pseudo-element’s opacity', () => {
    const own = /\n\[data-hover-float\] \{([^}]*)\}/.exec(optics)![1]
    expect(own).toMatch(/transition: transform var\(--spring-standard-dur, \d+ms\) var\(--spring-standard, var\(--ease-out\)\);/)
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
