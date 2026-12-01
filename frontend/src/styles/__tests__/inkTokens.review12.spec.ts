/**
 * Round 12 (A, batch 2): words on the app's neutral surfaces take the ink tokens, never pure white or near-white.
 * The dark theme's first ink is #e2e7eb on purpose (high-contrast pure white on a dark ground reads bold and glowy, the
 * owner's "text looks bold"); a page that writes dark:text-white bypassed it. So:
 * - no dark:text-white, dark:text-gray-50 / -100 or text-black anywhere: words on a surface use text-fg-primary (the
 *   --ink-1 token through Tailwind's theme) or the other fg-* steps;
 * - a plain text-white is only allowed on a solid fill written in the same class list (a solid badge, a coloured tile,
 *   a dark code panel), or on the few glyphs that sit on a parent's fill (listed below with their reason);
 * - fixed dark bubbles (tooltips, code panels drawn dark in both themes) take text-dark-50, the dark theme's --ink-1 step.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(__dirname, '../..')
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (n === '__tests__' || n === '__demo__') return []
    return statSync(p).isDirectory() ? files(p) : /\.(vue|ts)$/.test(n) ? [p] : []
  })
const SOURCES = files(SRC).map((f) => ({ file: relative(SRC, f), lines: readFileSync(f, 'utf8').split('\n') }))

/** The quoted class list around a match on its line. */
function classList(line: string, at: number, end: number): string {
  const start = Math.max(line.lastIndexOf('"', at), line.lastIndexOf("'", at), line.lastIndexOf('`', at))
  const quote = start >= 0 ? line[start] : '"'
  const close = line.indexOf(quote, end)
  return line.slice(start + 1, close > 0 ? close : line.length)
}

/** Glyphs (icons, check marks, a spinner option) drawn white on a fill their parent paints: not words on a surface. */
const GLYPHS_ON_PARENT_FILL: Record<string, number> = {
  'components/admin/account/AccountTestModal.vue': 2, // the play glyph on its tile; the eye over an image preview
  'components/admin/account/ReAuthAccountModal.vue': 1, // the sparkles glyph on its tile
  'components/account/ReAuthAccountModal.vue': 1,
  'components/account/OAuthAuthorizationFlow.vue': 1, // the link glyph on its tile
  'components/admin/user/UserAllowedGroupsModal.vue': 2, // the check mark inside a ticked box
  'components/common/LoadingSpinner.vue': 1, // the spinner's "white" option, used on solid buttons
}

const SOLID_FILL = /(?<![\w:-])(?:dark:)?bg-(?:(?:primary|red|green|emerald|blue|sky|amber|orange|rose|violet|purple|indigo|teal|cyan|pink|fuchsia|lime|yellow)-[4-9]00|(?:gray|zinc|slate|dark)-[6-9]00(?:\/\d+)?|black\/\d+|white\/\d+|\[var\(--[a-z0-9-]+\)\])/

describe('words on neutral surfaces take the ink tokens (round 12, A batch 2)', () => {
  it('writes no pure white or near-white dark-theme words and no pure black', () => {
    const offenders: string[] = []
    for (const { file, lines } of SOURCES) {
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/(?<![\w-])(?:dark:(?:hover:|group-hover:|focus:)?text-(?:white|gray-50|gray-100)|(?:dark:|hover:)?text-black)(?![\w/-])/g)) {
          offenders.push(`${file}:${i + 1} ${m[0]}`)
        }
      })
    }
    expect(offenders).toEqual([])
  })

  it('keeps a plain text-white only on a solid fill in the same class list, or on a listed glyph', () => {
    const loose: Record<string, number> = {}
    const offenders: string[] = []
    for (const { file, lines } of SOURCES) {
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/(?<![\w:/-])(?:hover:)?text-white(?![\w/-])/g)) {
          if (SOLID_FILL.test(classList(line, m.index!, m.index! + m[0].length))) continue
          loose[file] = (loose[file] ?? 0) + 1
          if ((loose[file] ?? 0) > (GLYPHS_ON_PARENT_FILL[file] ?? 0)) offenders.push(`${file}:${i + 1}`)
        }
      })
    }
    expect(offenders).toEqual([])
  })

  it('never puts white on the light 400 / 500 fills (sky, cyan, teal, green, emerald, lime: white reads under 3:1 there)', () => {
    // round 12 (A, batch 3): such tiles take upstream sub2api's stat-icon form instead, a -100 tile with a -600 glyph
    // (dark: -900/30 with -400), 4.0:1 and more in light, 6.4:1 and more in dark
    const offenders: string[] = []
    for (const { file, lines } of SOURCES) {
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/(?<![\w:/-])(?:hover:)?text-white(?![\w/-])/g)) {
          if (/(?<![\w:-])bg-(?:sky|cyan|teal|green|emerald|lime)-[45]00(?![\w/])/.test(classList(line, m.index!, m.index! + m[0].length))) offenders.push(`${file}:${i + 1}`)
        }
      })
    }
    expect(offenders).toEqual([])
  })

  it('maps text-fg-primary to --ink-1, which is not pure white in dark, and the fixed dark bubbles to the same step', () => {
    const config = readFileSync(resolve(SRC, '../tailwind.config.js'), 'utf8')
    expect(config).toMatch(/primary: 'var\(--color-text-primary\)'/)
    expect(readFileSync(resolve(SRC, 'styles/tokens.css'), 'utf8')).toMatch(/--color-text-primary: var\(--ink-1\);/)
    const dark = readFileSync(resolve(SRC, 'styles/theme/graphite-dark.css'), 'utf8')
    const ink1 = /--ink-1: (#[0-9a-f]{6});/.exec(dark)![1]
    expect(ink1).not.toBe('#ffffff')
    expect(readFileSync(resolve(SRC, 'style.css'), 'utf8')).toMatch(new RegExp(`--color-dark-50: ${ink1};`))
  })
})
