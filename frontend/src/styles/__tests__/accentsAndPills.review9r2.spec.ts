import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** A source file under src/, as written (a CSS import would come back processed, or empty, in the test runner). */
const source = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8')
const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
/* Round 14 (the owner, 12-01: 「原版的字体、边框颜色都比较淡，你的版本颜色过深，对比度和饱和度过高」; 「绿色就绿色，蓝色就蓝色，
   不要青蓝色。黄色就黄色、红色就红色，不要土黄色、土红色」): every step is Tailwind v4's own lightness again (rounds 9–11 had put
   every family on one darker ladder, 500 / 600 / 700 at .665 / .548 / .49). Tailwind v4's lightness per step, by the hue a
   family now takes: emerald and teal are the green ramp, sky and cyan one light blue (sky's ladder), rose the red ramp,
   amber the yellow ramp.
   Round 15 (the owner: the gold words read earthy): the yellow ramp's dark steps (600–950) lean amber-gold, H 72 → 65 at
   the most chroma sRGB holds at each lightness, instead of round 14's olive gold (H 84 → 75); they stop short of
   Tailwind's own H 58 → 46, whose -800 and -900 are a rust brown. The light steps (50–500) stay lemon.
   Round 16 (the owner of dark: 「太亮了，会晃眼」; port upstream sub2api's mainline colours): Tailwind's -200 / -300 / -400 are
   neon on the navy paper, so in dark a second .dark block gives the pages' dark:text-<hue>-400 / -300 / -200 the console's
   dark word ladder: -400 the hue's dark word (upstream's -400 level), -300 a step lighter and softer, -200 a pale tint.
   The light ladder is the @theme static block; the checks below read it alone. */
const TAILWIND_L: Record<string, number[]> = {
  green: [98.2, 96.2, 92.5, 87.1, 79.2, 72.3, 62.7, 52.7, 44.8, 39.3, 26.6],
  sky: [97.7, 95.1, 90.1, 82.8, 74.6, 68.5, 58.8, 50, 44.3, 39.1, 29.3],
  blue: [97, 93.2, 88.2, 80.9, 70.7, 62.3, 54.6, 48.8, 42.4, 37.9, 28.2],
  indigo: [96.2, 93, 87, 78.5, 67.3, 58.5, 51.1, 45.7, 39.8, 35.9, 25.7],
  violet: [96.9, 94.3, 89.4, 81.1, 70.2, 60.6, 54.1, 49.1, 43.2, 38, 28.3],
  purple: [97.7, 94.6, 90.2, 82.7, 71.4, 62.7, 55.8, 49.6, 43.8, 38.1, 29.1],
  fuchsia: [97.7, 95.2, 90.3, 83.3, 74, 66.7, 59.1, 51.8, 45.2, 40.1, 29.3],
  pink: [97.1, 94.8, 89.9, 82.3, 71.8, 65.6, 59.2, 52.5, 45.9, 40.8, 28.4],
  red: [97.1, 93.6, 88.5, 80.8, 70.4, 63.7, 57.7, 50.5, 44.4, 39.6, 25.8],
  orange: [98, 95.4, 90.1, 83.7, 75, 70.5, 64.6, 55.3, 47, 40.8, 26.6],
  yellow: [98.7, 97.3, 94.5, 90.5, 85.2, 79.5, 68.1, 55.4, 47.6, 42.1, 28.6],
}
/** The first yellow step held at amber-gold rather than Tailwind's own lightness and hue (600). */
// Round 14 review: 600 sits a touch under Tailwind's lightness (round 15: L .635, so a text-amber-600 word reads 3.5:1)
const GOLD_FROM = STEPS.indexOf(600)
/** The families the pages write, and the pure ramp each one now is (round 14). */
const PURE: Record<string, string> = {
  emerald: 'green', green: 'green', teal: 'green', cyan: 'sky', sky: 'sky', blue: 'blue', indigo: 'indigo', violet: 'violet',
  purple: 'purple', fuchsia: 'fuchsia', pink: 'pink', rose: 'red', red: 'red', orange: 'orange', amber: 'yellow', yellow: 'yellow',
}
/** The light ladder: the @theme static block (round 16: the dark word ladder re-declares -200 / -300 / -400 in .dark). */
const lightLadder = (css: string) => css.slice(css.indexOf('@theme static {'), css.indexOf('\n}', css.indexOf('@theme static {')))
/** Round 16: the dark word ladder, the one .dark block of accents.css that declares Tailwind steps (comments stripped). */
const darkLadder = (css: string) => {
  const blocks = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\n\.dark \{([^}]*)\}/g)].map((m) => m[1]).filter((b) => /--color-[a-z]+-\d+:/.test(b))
  expect(blocks, 'one dark ladder block').toHaveLength(1)
  return blocks[0]
}
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const lum = (h: string) => { const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
/** oklch() → sRGB hex, clipped, as the browser paints an in-gamut colour. */
function oklchHex({ L, C, H }: { L: number; C: number; H: number }): string {
  const a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180), Lk = L / 100
  const l = (Lk + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (Lk - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (Lk - 0.0894841775 * a - 1.291485548 * b) ** 3
  const enc = (v: number) => { const x = Math.min(1, Math.max(0, v)); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055 }
  return '#' + [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((v) => Math.round(enc(v) * 255).toString(16).padStart(2, '0')).join('')
}
const steps = (css: string, family: string) => STEPS.map((step) => {
  const m = css.match(new RegExp(`--color-${family}-${step}:\\s*oklch\\(([\\d.]+)% ([\\d.]+) ([\\d.]+)\\)`))
  expect(m, `${family}-${step}`).not.toBeNull()
  return { L: Number(m![1]), C: Number(m![2]), H: Number(m![3]) }
})

describe('round 9 accents (round 14: Tailwind\'s own ladder, pure hues)', () => {
  it('defines every step of the retuned families once, in accents.css, at Tailwind v4\'s own lightness for its pure hue', () => {
    const file = source('styles/theme/accents.css')
    // round 16: the light ladder is the @theme static block; the dark word ladder re-declares -200 / -300 / -400 (below)
    const accents = lightLadder(file)
    const style = source('style.css')
    for (const [family, pure] of Object.entries(PURE)) {
      const ramp = steps(accents, family)
      // each step at Tailwind's lightness (upstream sub2api's look), not the shared darker ladder of rounds 9–11.
      // The yellow ramp's dark steps (600–950) are the exception: Tailwind's own sink into ochre and brown, so they are
      // lifted to stay a clean amber-gold (round 15; round 14's olive gold read earthy); they are checked below.
      const own = pure === 'yellow' ? GOLD_FROM : STEPS.length
      expect(ramp.slice(0, own).map((s) => s.L), family).toEqual(TAILWIND_L[pure].slice(0, own))
      if (pure === 'yellow') {
        const dark = ramp.slice(GOLD_FROM - 1)
        for (let i = 1; i < dark.length; i++) expect(dark[i].L, `${family} darkens step by step`).toBeLessThan(dark[i - 1].L)
        for (const [i, s] of ramp.slice(GOLD_FROM).entries()) {
          const step = `${family}-${STEPS[GOLD_FROM + i]}`
          // amber-gold: H 64–76 (600 at 72, 950 at 65), never Tailwind's rust (H 46–58) nor round 14's olive (75–84)
          expect(s.H, `${step} stays amber-gold`).toBeGreaterThanOrEqual(64)
          expect(s.H, `${step} stays amber-gold`).toBeLessThanOrEqual(76)
          expect(s.C, `${step} keeps its colour (not a dull olive-brown)`).toBeGreaterThanOrEqual(0.08)
          // the word steps carry the most chroma: 600 and 700 at .125 or more
          if (STEPS[GOLD_FROM + i] <= 700) expect(s.C, `${step} a clear amber-gold`).toBeGreaterThanOrEqual(0.125)
          // 700–950 lifted, never deeper than Tailwind's own step; 600 a touch deeper (L .635), so its words read at 3.5:1
          if (STEPS[GOLD_FROM + i] === 600) expect(s.L, step).toBeGreaterThanOrEqual(0.63)
          else expect(s.L, step).toBeGreaterThanOrEqual(TAILWIND_L.yellow[GOLD_FROM + i])
        }
      }
      // an alias is the very same ramp as its pure family (no cyan-blue, no pink-red, no green leaning teal)
      if (pure !== family) expect(ramp, `${family} is ${pure}`).toEqual(steps(accents, pure))
      // each step written once in the light ladder (a second declaration would silently win), and anywhere else in the
      // file only in round 16's dark word ladder (-200 / -300 / -400, checked below); round 17 adds the green ramp's
      // -500 / -600 / -700 to it (dark's calmer greens)
      for (const step of STEPS) {
        expect(accents.match(new RegExp(`--color-${family}-${step}:`, 'g')), `${family}-${step}`).toHaveLength(1)
        const inDark = [200, 300, 400].includes(step) || (pure === 'green' && [500, 600, 700].includes(step))
        expect(file.replace(/\/\*[\s\S]*?\*\//g, '').match(new RegExp(`--color-${family}-${step}:`, 'g')), `${family}-${step} in the file`).toHaveLength(inDark ? 2 : 1)
      }
      // style.css no longer carries its own value for the family (Vite only inlines an @import at the top)
      expect(style).not.toMatch(new RegExp(`--color-${family}-50:`))
    }
    // zinc (Grok, the neutral platform) keeps a ladder of its own in the neutrals' hue, with only a trace of chroma
    const zinc = steps(accents, 'zinc')
    for (let i = 1; i < zinc.length; i++) expect(zinc[i].L).toBeLessThan(zinc[i - 1].L)
    for (const s of zinc) expect(s.C).toBeLessThanOrEqual(0.016)
    expect(style.indexOf('@import "./styles/theme/accents.css"')).toBeLessThan(style.indexOf('@theme {'))
  })

  it('keeps each ramp in its pure hue: green 149–157, the light blue at 248, blue 251–268, red 17–28, yellow lemon to amber-gold (102 → 65, never below 64)', () => {
    const accents = lightLadder(source('styles/theme/accents.css'))
    const within = (family: string, lo: number, hi: number) => { for (const s of steps(accents, family)) { expect(s.H, family).toBeGreaterThanOrEqual(lo); expect(s.H, family).toBeLessThanOrEqual(hi) } }
    within('green', 149, 157)
    within('sky', 248, 248)
    within('blue', 251, 268)
    within('red', 17, 28)
    const yellow = steps(accents, 'yellow').map((s) => s.H)
    expect(yellow[0]).toBeGreaterThanOrEqual(100)
    for (let i = 1; i < yellow.length; i++) expect(yellow[i]).toBeLessThanOrEqual(yellow[i - 1])
    // round 15: lemon light steps (50–500 at H 89 or more), amber-gold dark steps (600–950 at H 64–76). Tailwind's own
    // yellow slides to H 54 by 950 (ochre, brown); here the dark steps stop at 65
    for (const h of yellow.slice(0, GOLD_FROM)) expect(h).toBeGreaterThanOrEqual(88)
    for (const h of yellow.slice(GOLD_FROM)) expect(h).toBeLessThanOrEqual(76)
    expect(Math.min(...yellow)).toBeGreaterThanOrEqual(64)
  })

  // Round 16: the dark word ladder. -400 is the hue's dark word, upstream's -400 level (L .70–.84, chroma .12–.185),
  // 6.5:1 or more on the navy paper; -300 a step lighter (L +.04 to +.07) and softer; -200 a pale tint (L .87–.92).
  // Families sharing a light ramp share the dark steps (emerald and teal are green, sky and cyan one, rose is red,
  // amber and yellow one; the amber-gold's hues are checked in mintSky.review11c).
  // Round 17 (「方案二」, the owner's pick from a live preview): every step one notch calmer, L −.06 and chroma ×.68:
  // -400 L .645–.77, chroma .085–.12, 5.4:1 or more on the paper; -300 still .055 lighter and softer; -200 a pale tint at
  // L .82–.85. The ladder block also carries the green ramp's -500 / -600 / -700 (the greens L −.06, chroma ×.70),
  // primary's -200 / -300 / -400 (the blue words) and gray-200 … -400, dark-50 and dark-200 … -400 as the theme's inks.
  it('in dark (round 16; round 17 calmer) writes the -200 / -300 / -400 steps of the coloured families once each, as the console\'s dark word ladder', () => {
    const dark = darkLadder(source('styles/theme/accents.css'))
    const paper = /--surface-base: (#[0-9a-f]{6});/.exec(source('styles/theme/graphite-dark.css'))![1]
    // exactly the three word steps of the 16 coloured families, each once, and round 17's steps, nothing else (no zinc,
    // no wash steps)
    const declared = [...dark.matchAll(/--color-([a-z]+-\d+):/g)].map((m) => m[1])
    const want = [
      ...Object.keys(PURE).flatMap((f) => [200, 300, 400].map((s) => `${f}-${s}`)),
      ...Object.entries(PURE).filter(([, p]) => p === 'green').flatMap(([f]) => [500, 600, 700].map((s) => `${f}-${s}`)),
      ...['gray', 'dark', 'primary'].flatMap((f) => [200, 300, 400].map((s) => `${f}-${s}`)),
      'dark-50',
      // round 17 review: dark-100 between dark-50 and dark-200 (it was brighter than dark-50)
      'dark-100',
    ]
    expect(declared.length, 'no step written twice').toBe(new Set(declared).size)
    expect(new Set(declared)).toEqual(new Set(want))
    const step = (family: string, n: number) => {
      const m = new RegExp(`--color-${family}-${n}:\\s*oklch\\(([\\d.]+)% ([\\d.]+) ([\\d.]+)\\)`).exec(dark)
      expect(m, `dark ${family}-${n}`).not.toBeNull()
      return { L: Number(m![1]), C: Number(m![2]), H: Number(m![3]) }
    }
    for (const [family, pure] of Object.entries(PURE)) {
      const [s200, s300, s400] = [200, 300, 400].map((n) => step(family, n))
      // -400: the hue's dark word, pure, not neon
      expect(s400.L / 100, `${family}-400 L`).toBeGreaterThanOrEqual(0.645)
      expect(s400.L / 100, `${family}-400 L`).toBeLessThanOrEqual(0.77)
      expect(s400.C, `${family}-400 chroma`).toBeGreaterThanOrEqual(0.085)
      expect(s400.C, `${family}-400 chroma`).toBeLessThanOrEqual(0.12)
      expect(contrast(oklchHex(s400), paper), `${family}-400 on the paper`).toBeGreaterThanOrEqual(5.4)
      // -300: a step lighter and softer than -400
      expect((s300.L - s400.L) / 100, `${family}-300 lighter`).toBeGreaterThanOrEqual(0.04)
      expect((s300.L - s400.L) / 100, `${family}-300 lighter`).toBeLessThanOrEqual(0.07)
      expect(s300.C, `${family}-300 softer`).toBeLessThan(s400.C)
      // -200: a pale tint
      expect(s200.L / 100, `${family}-200 L`).toBeGreaterThanOrEqual(0.82)
      expect(s200.L / 100, `${family}-200 L`).toBeLessThanOrEqual(0.85)
      // an alias is the very same dark steps as its pure family
      if (pure !== family) for (const n of [200, 300, 400]) expect(step(family, n), `dark ${family}-${n} is ${pure}`).toEqual(step(pure, n))
    }
  })

  it('gives each status dot tone its pill colours, on every state class', () => {
    const status = source('styles/status.css')
    expect(status).toContain(':is(.st-pill, .ld-state, .pf-state, .set-state) {')
    for (const [dot, tone] of [['ok', 'ok'], ['back', 'warn'], ['error', 'err'], ['info', 'info'], ['exempt', 'exempt']]) {
      expect(status).toMatch(new RegExp(`:has\\(> \\.status-dot--${dot}\\)[^{]*\\{\\s*--st-ink: var\\(--tone-${tone}-ink\\);\\s*--st-fill: var\\(--tone-${tone}-fill\\);`))
    }
    // the old grey "quiet" word would outweigh the pill's colour
    expect(source('components/desk/list/listDesk.css')).not.toMatch(/\.ld-state\.is-quiet/)
  })
})
