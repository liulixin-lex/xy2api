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

/* Review 11, G3 #3: the same wallet's body was a purple-leaning indigo (#4F46E5, #A5B4FC, #C7D2FE, #EEF2FF) where the round
   leads with light green and light blue; it is now the round's sky blue. Indigo and violet join the check: a hue from
   270° to 320° in OKLCH (past pure blue, 264°, toward violet; short of the error rose) with any real colour in it,
   pale tints too. The blues stay clear of it: the platform blues, the site logo's blue end. Payment providers' marks
   (Stripe's indigo among them) keep their owners' colours. */
const PROVIDER_MARKS = ['assets/icons/airwallex.svg', 'assets/icons/alipay.svg', 'assets/icons/stripe.svg', 'assets/icons/wxpay.svg']

function oklch(h: string): [number, number, number] {
  const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(full(h).slice(i, i + 2), 16) / 255))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360]
}
function indigoOrViolet(h: string): boolean {
  const [, chroma, hue] = oklch(h)
  return hue >= 270 && hue <= 320 && chroma >= 0.015
}

describe('SVG colours in use: no indigo or violet (review 11, G3 #3)', () => {
  it('catches the old wallet body and lets the round’s blues by', () => {
    for (const old of ['#4F46E5', '#A5B4FC', '#C7D2FE', '#EEF2FF', '#8b5cf6']) expect(indigoOrViolet(old), old).toBe(true)
    // The sky blue, the sign-in providers' blues (259–260°), the logo's blue end and navy (262–267°), mint, rose, white.
    for (const ok of ['#1BBBF0', '#069AC7', '#4285F4', '#1677FF', '#3875F6', '#a5bfff', '#0a1a39', '#02C086', '#ff4a6d', '#ffffff']) {
      expect(indigoOrViolet(ok), ok).toBe(false)
    }
  })

  it.each(usedAssets.filter((asset) => !PROVIDER_MARKS.includes(asset)))('%s draws no indigo or violet', (asset) => {
    expect(colours(readFileSync(resolve(SRC, asset), 'utf8')).filter(indigoOrViolet)).toEqual([])
  })

  it('keeps the wallet in the sky blues, its clasp mint', () => {
    const wallet = colours(readFileSync(resolve(SRC, 'assets/icons/payment.svg'), 'utf8'))
    expect(wallet).toContain('#02c086')
    const hues = wallet.filter((c) => c !== '#ffffff' && c !== '#02c086').map((c) => oklch(c)[2])
    expect(hues.length).toBeGreaterThanOrEqual(4)
    for (const hue of hues) expect(Math.abs(hue - 228)).toBeLessThan(10)
  })

  it('the public logo draws no indigo or violet', () => {
    expect(colours(readFileSync(resolve(ROOT, 'public/logo.svg'), 'utf8')).filter(indigoOrViolet)).toEqual([])
  })

  it('no component draws indigo or violet inline, but third-party marks', () => {
    const found = code
      .filter(([path]) => !THIRD_PARTY_MARKS.includes(relative(SRC, path)))
      .flatMap(([path, text]) => colours(text).filter(indigoOrViolet).map((c) => `${relative(SRC, path)} ${c}`))
    expect(found).toEqual([])
  })
})
