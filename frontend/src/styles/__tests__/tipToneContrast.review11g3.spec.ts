import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Review 11, G3 #2: the tip card is the inverse of the page, dark in the light theme and light (#f6f8fa) in the dark
   one. Its state colours, the status tokens pulled 30% toward the tip's dark text, read 3.20:1 for "ok" on the dark
   theme's light tip (back 4.05, exempt 4.02, error 4.15, info 3.34). Every state the card can show (utils/tip.ts TipTone),
   on the tip's own ground in both themes: its word ≥ 4.5:1 (13px text), its dot ≥ 3:1 (a mark; the word's colour unless
   the tone draws its own). The rules are read from the stylesheets: which token each tone's word and dot take, and each
   token's value in each theme, as the cascade gives it to the tip.
   Round 17 (the owner: tooltips follow the theme): the dark theme's tip is dark too — #1f2630, one step above the
   floating layer, a hairline and a deeper shadow, its text --ink-1 (9:1) and its muted text --ink-3 — and its state words
   are the dark theme's own inks (ok 6.9, back and slow 7.2, error 4.7, info 5.3, exempt 5.9:1), no longer round 12's
   words pressed to just clear 4.5:1 on the light #f6f8fa. The light tip is unchanged. */

const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
/** The declarations of the rule whose selector starts at `head` (the first match after `from`). */
const block = (css: string, head: string) => {
  const at = css.indexOf(head)
  expect(at, head).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('\n}', at))
}

const sq = read('schedQuality.css')
const base = read('tokens.css')
const accents = read('theme/accents.css')
const lightTheme = read('theme/graphite-light.css')
const darkTheme = read('theme/graphite-dark.css')
const ROOT_LIGHT = ':root[data-palette="graphite"]:not([data-theme="dark"]) {'
const ROOT_DARK = ':root[data-palette="graphite"][data-theme="dark"] {'
const DARK_TIP = ':root[data-palette="graphite"][data-theme="dark"] .sq-tip {'

/** What the tip sees: the root's tokens (base, accents, the theme), then the tip's own declarations. */
const THEMES: Record<'light' | 'dark', Record<string, string>> = {
  light: {
    ...tokens(block(accents, '@theme static {')), ...tokens(block(accents, '\n:root {')), ...tokens(block(base, ':root {')),
    ...tokens(block(lightTheme, ROOT_LIGHT)),
    ...tokens(block(sq, '.sq-tip {')),
  },
  dark: {
    ...tokens(block(accents, '@theme static {')), ...tokens(block(accents, '\n:root {')), ...tokens(block(accents, '\n.dark {')),
    ...tokens(block(base, ':root {')), ...tokens(block(base, '\n.dark {')),
    ...tokens(block(darkTheme, ROOT_DARK)),
    ...tokens(block(sq, '.sq-tip {')),
    // The dark theme's own rule for the tip, when it has one: beside the tip's (unlayered, like it; a theme file's rule
    // sits in a cascade layer, which the tip's own declarations outrank).
    ...(sq.includes(DARK_TIP) ? tokens(block(sq, DARK_TIP)) : {}),
  },
}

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
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, unlin(v))) * 255).toString(16).padStart(2, '0')).join('')
}
/** A token's colour: a hex, oklch(), a var() to another (with a fallback, round 17: --color-tooltip-text is
    var(--tip-ink, var(--ink-inverse))), or color-mix(in oklab, X N%, Y). */
function colour(t: Record<string, string>, value: string | undefined): string {
  expect(value, 'an undefined token').toBeDefined()
  value = value!.trim()
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase()
  const v = /^var\((--[a-z0-9-]+)(?:,\s*(.+))?\)$/.exec(value)
  if (v) return colour(t, t[v[1]] ?? v[2])
  const ok = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/.exec(value)
  if (ok) {
    const h = (Number(ok[3]) * Math.PI) / 180
    return fromOklab([Number(ok[1]) / 100, Number(ok[2]) * Math.cos(h), Number(ok[2]) * Math.sin(h)])
  }
  const mix = /^color-mix\(in oklab, (.+?) (\d+)%, (.+)\)$/.exec(value)
  expect(mix, value).not.toBeNull()
  const p = Number(mix![2]) / 100
  const [x, y] = [oklab(colour(t, mix![1])), oklab(colour(t, mix![3]))]
  return fromOklab(x.map((c, i) => c * p + y[i] * (1 - p)))
}

/** The tones a card can show (utils/tip.ts TipTone). */
const TONES = ['ok', 'slow', 'back', 'exempt', 'observe', 'stopped', 'error', 'info', 'muted'] as const
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The token a rule sets on a property, read from the stylesheet ("var(--x)"), or null when the tone sets none. */
const ruleVar = (selector: string, property: string) => {
  const m = new RegExp(`${escape(selector)} \\{ ${property}: ([^;]+); \\}`).exec(sq)
  return m ? m[1] : null
}

describe('tip card state colours on both tips (review 11, G3 #2)', () => {
  it.each(Object.keys(THEMES) as Array<'light' | 'dark'>)('%s: every state word ≥ 4.5:1, every dot ≥ 3:1 on the tip', (theme) => {
    const t = THEMES[theme]
    const ground = colour(t, t['--color-tooltip-bg'])
    const text = colour(t, t['--color-tooltip-text'])
    const measured: Record<string, [number, number]> = {}
    for (const tone of TONES) {
      // The word: the tone's colour, or the tip's text (observing and stopped keep it).
      const word = colour(t, ruleVar(`.sq-tip__tone--${tone}`, 'color') ?? 'var(--color-tooltip-text)')
      // The dot: the tone's own (slow, observe), the stopped ring, or the word's colour.
      const ring = /inset 0 0 0 [\d.]+px (var\(--[a-z0-9-]+\))/.exec(ruleVar(`.sq-tip__tone--${tone} .sq-tip__dot`, 'background: transparent; box-shadow') ?? '')
      const dotVar = ring?.[1] ?? ruleVar(`.sq-tip__tone--${tone} .sq-tip__dot`, 'background')
      const dot = dotVar ? colour(t, dotVar) : word
      measured[tone] = [Number(contrast(word, ground).toFixed(2)), Number(contrast(dot, ground).toFixed(2))]
      expect(contrast(word, ground), `${theme} ${tone} word ${word} on ${ground}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(dot, ground), `${theme} ${tone} dot ${dot} on ${ground}`).toBeGreaterThanOrEqual(3)
    }
    // The tip's own text, for reference: far above either line (round 17: the dark tip's --ink-1, 9:1)
    expect(contrast(text, ground)).toBeGreaterThan(theme === 'dark' ? 8.5 : 12)
    expect(Object.keys(measured)).toEqual([...TONES])
  })

  it('keeps the light theme’s tip as it was: no theme rule of its own, its words still the mixes', () => {
    expect(lightTheme).not.toContain('.sq-tip')
    // A rule for the tip in a theme file (a cascade layer) would lose to the tip's own unlayered tokens.
    expect(darkTheme).not.toContain('.sq-tip')
    for (const tone of ['ok', 'back', 'error', 'info', 'exempt']) {
      expect(THEMES.light[`--tip-${tone}`]).toMatch(/^color-mix\(in oklab, var\(--[a-z-]+\) 70%, var\(--ink-inverse\)\)$/)
    }
  })

  // Round 12 to 16: the dark theme's light tip took the cleanest ink that just cleared the line (4.5–4.8:1, chroma over
  // .09). Round 17: the dark tip is dark (it follows the theme), a step above the floating layer, and its words are the
  // dark theme's own inks, as on the page.
  it('gives the dark theme a dark tip (round 17) whose state words are the theme\'s own inks', () => {
    const t = THEMES.dark
    const ground = colour(t, t['--color-tooltip-bg'])
    expect(t['--tip-ground']).toBe('#1f2630')
    const [L] = oklab(ground), [Le] = oklab(colour(t, t['--surface-elevated']))
    expect(L, 'a step above the floating layer').toBeGreaterThan(Le + 0.01)
    expect(L, 'still a dark ground').toBeLessThan(Le + 0.04)
    expect(t['--color-tooltip-text']).toBe('var(--tip-ink, var(--ink-inverse))')
    expect(t['--tip-ink']).toBe('var(--ink-1)')
    expect(t['--tip-ink-muted']).toBe('var(--ink-3)')
    const own: Record<string, string> = { ok: '--ok-ink', slow: '--slow-ink', back: '--warn-ink', error: '--err-ink', info: '--info-ink', exempt: '--tone-exempt-ink' }
    for (const [tone, ink] of Object.entries(own)) {
      expect(t[`--tip-${tone}`], tone).toBe(`var(${ink})`)
      expect(contrast(colour(t, t[`--tip-${tone}`]), ground), tone).toBeGreaterThanOrEqual(4.5)
    }
    // the light tip keeps its shadow; the dark one a hairline and a deeper shadow
    expect(t['--tip-shadow']).toMatch(/^inset 0 0 0 1px rgba\(var\(--line-rgb\), \.10\), 0 10px 28px -10px rgba\(0, 2, 6, \.7\)$/)
    expect(THEMES.light['--tip-shadow']).toBe('var(--pop-shadow)')
  })
})
