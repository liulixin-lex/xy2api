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
   Tailwind's own H 58 → 46, whose -800 and -900 are a rust brown. The light steps (50–500) stay lemon. */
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
const steps = (css: string, family: string) => STEPS.map((step) => {
  const m = css.match(new RegExp(`--color-${family}-${step}:\\s*oklch\\(([\\d.]+)% ([\\d.]+) ([\\d.]+)\\)`))
  expect(m, `${family}-${step}`).not.toBeNull()
  return { L: Number(m![1]), C: Number(m![2]), H: Number(m![3]) }
})

describe('round 9 accents (round 14: Tailwind\'s own ladder, pure hues)', () => {
  it('defines every step of the retuned families once, in accents.css, at Tailwind v4\'s own lightness for its pure hue', () => {
    const accents = source('styles/theme/accents.css')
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
      // each step written once (a second declaration would silently win)
      for (const step of STEPS) expect(accents.match(new RegExp(`--color-${family}-${step}:`, 'g')), `${family}-${step}`).toHaveLength(1)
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
    const accents = source('styles/theme/accents.css')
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
