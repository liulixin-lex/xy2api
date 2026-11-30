import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Review 11 (G1 #11): the generic payment icon (a wallet, shown for a card payment and on the payment status page)
   carried an amber clasp (#FBBF24) after the round removed amber and yellow from the whole site. The colours drawn by
   the SVGs the app really uses are now in the forbidden-colour check: every asset under src/assets that business code
   imports, the public logo, and every fill, stroke or gradient stop written inline in a component. Third-party marks
   (a sign-in provider's own logo) keep their owners' colours, as platforms keep their identity colours. */

const here = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(here, '../..')
const ROOT = resolve(SRC, '..')

/** Brand marks drawn in their owners' colours, which the app may not repaint. */
const THIRD_PARTY_MARKS = ['components/auth/GoogleMark.vue', 'components/auth/LinuxDoOAuthSection.vue']

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') walk(path, out)
    } else out.push(path)
  }
  return out
}
const sources = walk(SRC).filter((p) => /\.(vue|ts)$/.test(p) && !/\.(spec|test)\.ts$/.test(p))
const code = sources.map((p) => [p, readFileSync(p, 'utf8')] as const)

/** The SVG assets business code imports, by their path under src. */
const usedAssets = [...new Set(code.flatMap(([, text]) => [...text.matchAll(/from ['"]@\/(assets\/[^'"]+\.svg)['"]/g)].map((m) => m[1])))]

const COLOUR = /(?:fill|stroke|stop-color)\s*[=:]\s*["']?(#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?)\b/g
const full = (h: string) => (h.length === 4 ? '#' + [...h.slice(1)].map((c) => c + c).join('') : h).toLowerCase()
/** Amber and yellow: a hue from 32° to 70° (HSL) with real colour in it; orange-red, browns and greys are not caught. */
function amberOrYellow(h: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(full(h).slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min
  if (d === 0) return false
  const s = d / (1 - Math.abs(2 * l - 1))
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  hue = (hue * 60 + 360) % 360
  return hue >= 32 && hue <= 70 && s >= 0.4 && l >= 0.25 && l <= 0.9
}
const colours = (text: string) => [...text.matchAll(COLOUR)].map((m) => full(m[1]))

describe('SVG colours in use: no amber or yellow (review 11, G1 #11)', () => {
  it('finds the assets the app imports, the wallet among them', () => {
    expect(usedAssets).toContain('assets/icons/payment.svg')
    expect(usedAssets.length).toBeGreaterThanOrEqual(5)
  })

  it('catches the old clasp and lets other hues by', () => {
    expect(amberOrYellow('#FBBF24')).toBe(true)
    expect(amberOrYellow('#eab308')).toBe(true)
    expect(amberOrYellow('#FF8E3C')).toBe(false) // an orange-red brand gradient
    expect(amberOrYellow('#42e5af')).toBe(false)
    expect(amberOrYellow('#ffffff')).toBe(false)
  })

  it.each(usedAssets)('%s draws no amber or yellow', (asset) => {
    const text = readFileSync(resolve(SRC, asset), 'utf8')
    expect(colours(text).length, asset).toBeGreaterThan(0)
    expect(colours(text).filter(amberOrYellow)).toEqual([])
  })

  it('the public logo draws no amber or yellow', () => {
    expect(colours(readFileSync(resolve(ROOT, 'public/logo.svg'), 'utf8')).filter(amberOrYellow)).toEqual([])
  })

  it('no component draws amber or yellow inline, but third-party marks', () => {
    const found = code
      .filter(([path]) => !THIRD_PARTY_MARKS.includes(relative(SRC, path)))
      .flatMap(([path, text]) => colours(text).filter(amberOrYellow).map((c) => `${relative(SRC, path)} ${c}`))
    expect(found).toEqual([])
  })
})
