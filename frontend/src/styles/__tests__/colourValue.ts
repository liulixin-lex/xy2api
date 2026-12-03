/* Round 17 (「方案二」): the dark theme writes the owner's approved values as oklch(L% C H), exactly as chosen in the live
   preview (theme/graphite-dark.css, category.css, inkTiers.css). The guards that measure contrast and hue in sRGB read
   such a value through hexOf: the colour as the browser paints it, clipped to sRGB and rounded to 8 bits a channel.
   A hex value comes back as it is (lower case); anything else (var(), color-mix()) unchanged, for the caller to resolve. */

const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

/** oklch(L C H), L in 0–1 → #rrggbb. */
export function oklchToHex(L: number, C: number, H: number): string {
  const a = C * Math.cos((H * Math.PI) / 180)
  const b = C * Math.sin((H * Math.PI) / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ]
  return `#${linear.map((x) => Math.round(Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, x))))) * 255).toString(16).padStart(2, '0')).join('')}`
}

const OKLCH = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/i

/** A token's value as #rrggbb when it is a hex or an oklch() colour; otherwise unchanged. */
export function hexOf(value: string): string {
  const v = value.trim()
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase()
  const m = OKLCH.exec(v)
  if (!m) return v
  return oklchToHex(Number(m[1]) / (m[2] ? 100 : 1), Number(m[3]), Number(m[4]))
}

/** Every value of a token map through hexOf. */
export const hexTokens = (map: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(map).map(([name, value]) => [name, hexOf(value)]))
