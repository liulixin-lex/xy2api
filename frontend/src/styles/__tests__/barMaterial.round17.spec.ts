import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 17, T1 (owner): the two floating bars keep their layout (the page bar on the left, the tools bar on the right)
   and take the material of the owner's reference header: a left-to-right slate blue with a faint teal cast in dark,
   white to the faintest sky in light. The reference is frosted; here it is the colour that frost leaves over the page,
   as an OPAQUE fill, because round 12 B (crisp-text.css) keeps every backdrop-filter off the desktop page at rest: one
   frosted pane and Windows Chrome draws the whole page without ClearType (the owner is on Windows). */
const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '../..', p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const crisp = strip(read('styles/theme/crisp-text.css'))
/** §0: the first desktop block of crisp-text.css. */
const desk = (() => {
  const from = crisp.indexOf('@media (min-width: 821px)')
  const rest = crisp.slice(from)
  return rest.slice(0, rest.indexOf('\n}') + 2)
})()
const block = (selector: string) => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|\\n)\\s*${esc} \\{([^}]*)\\}`).exec(desk)?.[1] ?? ''
}
const tokens = (body: string) => Object.fromEntries([...body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
const light = tokens(block(':root[data-material]'))
const dark = tokens(block(':root[data-material][data-theme="dark"]'))

/* ---- WCAG contrast, from the palettes' own ink tokens (hex or oklch) ---- */
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
function rgb(value: string): number[] {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)
  if (hex) return [0, 2, 4].map((i) => lin(parseInt(hex[1].slice(i, i + 2), 16) / 255))
  const ok = /^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/.exec(value)
  if (!ok) throw new Error(`unknown colour ${value}`)
  const [L, C, H] = [Number(ok[1]) / 100, Number(ok[2]), Number(ok[3])]
  const a = C * Math.cos((H * Math.PI) / 180)
  const b = C * Math.sin((H * Math.PI) / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((v) => Math.min(1, Math.max(0, v)))
}
const luminance = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(rgb(a)), luminance(rgb(b))].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const palette = (file: string, opener: string) => {
  const css = strip(read(file))
  const start = css.indexOf(opener)
  return tokens(css.slice(start, css.indexOf('\n}', start)))
}
const stops = (grad: string) => [...grad.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0])

describe('the floating bars take the reference header’s material (round 17, T1)', () => {
  it('defines the fill per theme as a gradient token over a flat fill, every stop opaque', () => {
    expect(light['--bar-fill-grad']).toBe('linear-gradient(100deg, #ffffff 0%, #f4f8fc 60%, #f1f7fb 100%)')
    expect(dark['--bar-fill-grad']).toBe('linear-gradient(100deg, #1a2435 0%, #192c39 55%, #1e2c37 100%)')
    for (const theme of [light, dark]) {
      // opaque: six-digit colours only, nothing mixed with transparent, no alpha
      expect(theme['--bar-fill-grad']).not.toMatch(/rgba|transparent|color-mix|#[0-9a-f]{8}\b|\/\s*0?\./i)
      expect(stops(theme['--bar-fill-grad'])).toHaveLength(3)
      expect(theme['--bar-fill']).toMatch(/^#[0-9a-f]{6}$/)
    }
    // the flat fill (the tool badge's ring, the layer's own colour) follows it
    expect(light['--bar-bg']).toBe('var(--bar-fill)')
  })

  it('rings the dark bars in the reference’s slate hairline with a 6% top light; light keeps its line and light', () => {
    expect(dark['--bar-border']).toBe('rgba(148, 163, 184, .14)')
    expect(dark['--bar-glint']).toBe('inset 0 1px 0 rgba(255, 255, 255, .06)')
    expect(light['--bar-glint']).toBe('var(--acrylic-glint)')
    expect(light['--bar-border']).toBeUndefined()
    expect(strip(read('styles/theme/halo.css'))).toMatch(/--bar-border: var\(--acrylic-line\);/)
  })

  it('paints both bars, at rest and stuck, from the token: opaque, square, cut by clip-path, no frost', () => {
    const bar = block(':root[data-material] :is(.cbar, .tbar),\n  :root[data-material] .bars.is-stuck :is(.cbar, .tbar)')
    expect(bar).toMatch(/background: var\(--bar-fill-grad\), var\(--bar-fill\);/)
    expect(bar).toMatch(/box-shadow: inset 0 0 0 1px var\(--bar-border\), var\(--bar-glint\), inset 0 -1px 0 rgba\(var\(--shade\), \.07\);/)
    expect(bar).toMatch(/clip-path: inset\(0 round var\(--bar-radius\)\);/)
    expect(bar).toMatch(/transform: translateZ\(0\);/)
    expect(bar).toMatch(/-webkit-backdrop-filter: none;\s*backdrop-filter: none;/)
    expect(light['--bar-rest-filter']).toBe('none')
  })

  it('sets no backdrop-filter anywhere in the desktop bar layer but none, and keeps the fill under a modal', () => {
    const filters = [...desk.matchAll(/(?<![-\w])(?:-webkit-)?backdrop-filter:\s*([^;]+);/g)].map((m) => m[1].trim())
    expect(filters.length).toBeGreaterThan(0)
    expect(new Set(filters)).toEqual(new Set(['none']))
    // fx-optics §3 turns the bars to the flat paper colour under a modal (meant for the frosted phone bars); here the
    // bars are already opaque, so they keep their own fill and do not change colour under the scrim
    expect(desk).toMatch(/#app\[inert\] :is\(\.cbar, \.tbar\) \{ --bar-bg: var\(--bar-fill\); background: var\(--bar-fill-grad\), var\(--bar-fill\) !important; \}/)
    expect(strip(read('styles/theme/fx-optics.css'))).toMatch(/#app\[inert\] :is\(\.cbar, \.tbar\) \{[^}]*background: var\(--surface-base\) !important;/)
    // same selector, same layer: crisp-text.css loads last, so its rule wins
    expect(strip(read('styles/theme/index.css')).trim().split('\n').at(-1)).toMatch(/crisp-text\.css/)
  })

  it('leaves the phone shell its own glass: the gradient lives only in the desktop block', () => {
    expect(crisp.split('--bar-fill-grad').length - 1).toBe(desk.split('--bar-fill-grad').length - 1)
    expect(read('styles/theme/phone.css')).not.toMatch(/--bar-fill-grad/)
  })

  it('keeps the title (ink-1) and the muted words (ink-3) at 4.5:1 or more on every stop of the fill', () => {
    const inks = {
      dark: palette('styles/theme/graphite-dark.css', ':root[data-palette="graphite"][data-theme="dark"] {'),
      light: palette('styles/theme/graphite-light.css', ':root[data-palette="graphite"]:not([data-theme="dark"]) {')
    }
    const grads = { dark: dark['--bar-fill-grad'], light: light['--bar-fill-grad'] }
    for (const theme of ['dark', 'light'] as const) {
      for (const stop of stops(grads[theme])) {
        for (const ink of ['--ink-1', '--ink-3']) {
          expect(contrast(inks[theme][ink], stop), `${theme} ${ink} on ${stop}`).toBeGreaterThanOrEqual(4.5)
        }
        expect(contrast(inks[theme]['--ink-1'], stop), `${theme} ink-1 on ${stop}`).toBeGreaterThanOrEqual(7)
      }
    }
  })
})
