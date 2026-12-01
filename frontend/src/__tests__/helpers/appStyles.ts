/**
 * The app's real styles in a jsdom test (review 9, suggestion 1): a mounted component is styled by the same CSS the
 * app ships — Tailwind's compiler over the real entry files (theme, tokens, style.css with its @config, status.css, capsule.css)
 * for the classes the DOM uses, plus the component's own <style> blocks compiled the way Vite compiles them (scoped
 * with the component's id) — so a test reads the final colour of a real cell from getComputedStyle (jsdom resolves the
 * cascade: layers, specificity, inheritance and var()), and measures its contrast.
 *
 * jsdom does no layout and skips @media rules: widths, wrapping and anything behind a media query are measured in a
 * real browser instead (see the batch report).
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compile } from 'tailwindcss'
import { compileStyle, parse } from 'vue/compiler-sfc'

const SRC = resolve(process.cwd(), 'src')
const NODE_MODULES = resolve(process.cwd(), 'node_modules')
/** main.ts's global CSS, in its order. */
const ENTRY = ['styles/theme/index.css', 'styles/tokens.css', 'style.css', 'styles/motion.css', 'styles/schedQuality.css', 'styles/status.css', 'styles/inkTiers.css', 'styles/capsule.css']
/** index.html's switches on <html>. */
const HTML_ATTRS = { palette: 'graphite', material: 'halo', type: 'sage-type', fx: 'liquid geometry space typeset curve', motion: 'full', transparency: 'full' }

/** A component's <style> blocks as Vite emits them: scoped ones with the component's own id. */
export function sfcCss(file: string, component: { __scopeId?: string }): string {
  const { descriptor } = parse(readFileSync(resolve(SRC, file), 'utf8'), { filename: file })
  const id = component.__scopeId ?? ''
  return descriptor.styles
    .map((style) => {
      if (style.scoped && !id) throw new Error(`${file}: no scope id on the component`)
      const out = compileStyle({ source: style.content, filename: file, id, scoped: style.scoped })
      if (out.errors.length) throw out.errors[0]
      return out.code
    })
    .join('\n')
}

type Compiler = Awaited<ReturnType<typeof compile>>
const compilers = new Map<string, Promise<Compiler>>()

/** Tailwind's compiler over one stylesheet (CSS written in a file under src/), as Vite compiles each CSS import. */
function compiler(key: string, css: string, base: string): Promise<Compiler> {
  let found = compilers.get(key)
  if (!found) {
    found = compile(css, {
      base,
      loadStylesheet: async (id: string, from: string) => {
        const path = id === 'tailwindcss' ? resolve(NODE_MODULES, 'tailwindcss/index.css') : id.startsWith('tailwindcss/') ? resolve(NODE_MODULES, 'tailwindcss', id.slice('tailwindcss/'.length)) : resolve(from, id)
        return { path, base: dirname(path), content: readFileSync(path, 'utf8') }
      },
      loadModule: async (id: string, from: string) => {
        const path = resolve(from, id)
        return { path, base: dirname(path), module: (await import(pathToFileURL(path).href)).default }
      }
    } as Parameters<typeof compile>[1])
    compilers.set(key, found)
  }
  return found
}

export type Theme = 'light' | 'dark'

/** Puts <html> in a theme the way useAppearance does (the .dark class and data-theme). */
export function setTheme(theme: Theme) {
  const html = document.documentElement
  for (const [name, value] of Object.entries(HTML_ATTRS)) html.setAttribute(`data-${name}`, value)
  html.setAttribute('data-theme', theme)
  html.classList.toggle('dark', theme === 'dark')
}

/** A Vue component and its file under src/, for its own <style> blocks. */
export type Sfc = [file: string, component: unknown]

/**
 * Styles the document with the app's CSS for every class now in it, plus `files` (CSS a page imports, under src/) and
 * `sfc` (components' own <style> blocks, compiled as Vite does). Returns the remover.
 */
export async function applyAppStyles(options: { files?: string[]; sfc?: Sfc[] } = {}): Promise<() => void> {
  const candidates = new Set<string>()
  document.querySelectorAll('[class]').forEach((el) => el.classList.forEach((name) => candidates.add(name)))
  const sources = [
    ...[...ENTRY, ...(options.files ?? [])].map((file) => ({ key: file, css: () => readFileSync(resolve(SRC, file), 'utf8'), base: dirname(resolve(SRC, file)) })),
    ...(options.sfc ?? []).map(([file, component]) => ({ key: `sfc:${file}`, css: () => sfcCss(file, component as { __scopeId?: string }), base: dirname(resolve(SRC, file)) }))
  ]
  const sheets = await Promise.all(sources.map(async ({ key, css, base }) => (await compiler(key, compilers.has(key) ? '' : css(), base)).build([...candidates])))
  const style = document.createElement('style')
  style.setAttribute('data-app-styles', '')
  style.textContent = sheets.join('\n')
  document.head.appendChild(style)
  return () => style.remove()
}

// ---- Colours ----

export type Rgba = [number, number, number, number]

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ].map((c) => clamp01(toGamma(c)) * 255) as [number, number, number]
}

function rgbToOklab([r, g, b]: number[]): [number, number, number] {
  const [R, G, B] = [r, g, b].map((c) => toLinear(c / 255))
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ]
}

/** The top-level comma-separated arguments of a function's inside. */
function args(inside: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < inside.length; i++) {
    if (inside[i] === '(') depth++
    else if (inside[i] === ')') depth--
    else if (inside[i] === ',' && depth === 0) {
      out.push(inside.slice(start, i).trim())
      start = i + 1
    }
  }
  out.push(inside.slice(start).trim())
  return out
}

const num = (v: string, scale = 1) => (v.endsWith('%') ? (parseFloat(v) / 100) * scale : parseFloat(v))

/**
 * A computed colour as sRGB 0–255 with alpha: hex, rgb(), oklab(), oklch(), transparent and color-mix(in oklab, …), the forms
 * the app's tokens use. `el` resolves any var() left in a value.
 */
export function parseColor(value: string, el: Element = document.documentElement): Rgba {
  let v = value.trim()
  for (let i = 0; i < 8 && v.includes('var('); i++) {
    v = v.replace(/var\((--[\w-]+)(?:,\s*([^()]*(?:\([^()]*\))*[^()]*))?\)/g, (_, name: string, fallback?: string) => getComputedStyle(el).getPropertyValue(name).trim() || (fallback ?? ''))
  }
  if (v === 'transparent') return [0, 0, 0, 0]
  if (v.startsWith('#')) {
    const hex = v.length === 4 ? [...v.slice(1)].map((c) => c + c).join('') : v.slice(1)
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1]
  }
  const fn = /^([a-z-]+)\((.*)\)$/s.exec(v)
  if (!fn) throw new Error(`not a colour: ${value}`)
  const [, name, inside] = fn
  if (name === 'color-mix') {
    const [space, a, b] = args(inside)
    if (space !== 'in oklab') throw new Error(`color-mix space: ${space}`)
    const part = (s: string) => {
      const m = /^(.*?)(?:\s+([\d.]+%))?$/s.exec(s)!
      return { color: parseColor(m[1], el), pct: m[2] ? parseFloat(m[2]) / 100 : null }
    }
    const A = part(a)
    const B = part(b)
    const pa = A.pct ?? (B.pct == null ? 0.5 : 1 - B.pct)
    const pb = B.pct ?? 1 - pa
    const alpha = A.color[3] * pa + B.color[3] * pb
    if (alpha === 0) return [0, 0, 0, 0]
    const la = rgbToOklab(A.color)
    const lb = rgbToOklab(B.color)
    const mixed = la.map((x, i) => (x * A.color[3] * pa + lb[i] * B.color[3] * pb) / alpha) as [number, number, number]
    return [...oklabToRgb(...mixed), alpha]
  }
  const parts = inside.replace(/\s*\/\s*/, ' / ').split(/[\s,]+/).filter(Boolean)
  const slash = parts.indexOf('/')
  const alpha = slash >= 0 ? num(parts[slash + 1]) : 1
  const ch = slash >= 0 ? parts.slice(0, slash) : parts.slice(0, name === 'rgba' ? 3 : undefined)
  if (name === 'rgb' || name === 'rgba') {
    return [num(ch[0], 255), num(ch[1], 255), num(ch[2], 255), name === 'rgba' && parts[3] ? num(parts[3]) : alpha]
  }
  if (name === 'oklab') {
    // jsdom resolves color-mix(in oklab, …) to oklab(L a b)
    return [...oklabToRgb(num(ch[0]), num(ch[1], 0.4), num(ch[2], 0.4)), alpha]
  }
  if (name === 'oklch') {
    const L = num(ch[0])
    const C = num(ch[1], 0.4)
    const H = (parseFloat(ch[2]) * Math.PI) / 180
    return [...oklabToRgb(L, C * Math.cos(H), C * Math.sin(H)), alpha]
  }
  throw new Error(`colour function: ${name}`)
}

/** `fg` over `bg` (an opaque backdrop), as sRGB. */
export const over = (fg: Rgba, bg: Rgba): Rgba => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])).concat(1) as Rgba

const luminance = ([r, g, b]: Rgba) => 0.2126 * toLinear(r / 255) + 0.7152 * toLinear(g / 255) + 0.0722 * toLinear(b / 255)

/** WCAG contrast of `fg` (alpha composited) on the opaque `bg`. */
export function contrast(fg: Rgba, bg: Rgba): number {
  const a = luminance(over(fg, bg))
  const b = luminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** An element's final text colour: its computed `color` with its own and its ancestors' opacity applied. */
export function textColor(el: Element): Rgba {
  const color = parseColor(getComputedStyle(el).color, el)
  let opacity = 1
  for (let node: Element | null = el; node; node = node.parentElement) {
    const o = getComputedStyle(node).opacity
    if (o !== '') opacity *= parseFloat(o)
  }
  return [color[0], color[1], color[2], color[3] * opacity]
}

/** Two colours equal to the nearest unit (a computed colour and a token). */
export const sameColor = (a: Rgba, b: Rgba) => [0, 1, 2, 3].every((i) => Math.abs(a[i] - b[i]) < (i === 3 ? 0.01 : 1))

/**
 * The paper a cell sits on, as measured in Chrome over the space layer's backdrop (review 9): light #fcfcfd, dark
 * rgb(12,16,19) under the main chart's read-out. Tests use them with the theme's own surface.
 */
export const MEASURED_PAPER: Record<Theme, Rgba> = { light: [252, 252, 253, 1], dark: [12, 16, 19, 1] }
