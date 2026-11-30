/**
 * Round 10 (T7, smoothness): selectors that make every DOM change restyle far more than it touched.
 *
 * Measured on the accounts table (Chromium's invalidation tracking, the production build): each batch of rows the
 * virtual scroll windows in restyled 20,000+ elements in one scroll of 1,600px, ~6× what the new rows need, because of
 * two kinds of selector:
 *
 * 1. `:has()` outside the subject, followed by a combinator and a subject with no class, tag, id or attribute
 *    (`.paper:has(> .kpi-band) > :where(:not(.mk))`, `:has(> .label) > *`). Chromium then restyles the whole subtree of
 *    an ancestor on any DOM change below it, even when the :has() itself is anchored to a class or tag: every batch of
 *    rows restyled the table's whole paper, and below 1024px (where the old toolbar rule applied) the whole document.
 *    With a class as the subject (`:root:has(.m-dock.is-on) .m-tabbar`) only elements with that class are restyled.
 * 2. A positional pseudo-class (`:nth-child`, `:nth-last-child`, `…-of-type`) in a subject with no class, tag, id or
 *    attribute (`> :nth-child(1 of :not(.mk))`, Tailwind's `[&>*:nth-child(even)]`). Such a rule is tried on every
 *    element of the page, so every parent is marked as having position-dependent children, and inserting one row
 *    restyles the whole subtree of every row after it.
 *
 * `:first-child`, `:last-child` and `+` touch one element at the insertion point and stay allowed; so does `:has()`
 * as the subject (`button:has(> .label)`).
 *
 * This guard covers the stylesheets this lane owns (the theme's shell, phone, app, halo, space and liquid layers and
 * the layout components). The account and form dialogs' `.afd` / `.fd` rules still had 23 rules of kind 1 when this was
 * written (see the T7 report); they belong to other lanes.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = resolve(__dirname, '../..')
const THEME = ['shell', 'phone', 'app', 'halo', 'fx-space', 'fx-liquid'].map((n) => `styles/theme/${n}.css`)
const LAYOUT = readdirSync(join(src, 'components/layout')).filter((n) => n.endsWith('.vue')).map((n) => `components/layout/${n}`)

function cssOf(path: string): string {
  const text = readFileSync(join(src, path), 'utf8')
  const css = path.endsWith('.vue') ? [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n') : text
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Selectors of every innermost rule (`selector { … }`), split on top-level commas, Vue's :deep() unwrapped. */
function selectors(css: string): string[] {
  const out: string[] = []
  for (const [, head] of css.matchAll(/([^{};]+)\{[^{}]*\}/g)) {
    if (/^\s*@/.test(head)) continue
    for (const s of splitTop(head, ',')) {
      const sel = unwrapDeep(s).trim()
      if (sel && !/^(from|to|\d+%)$/.test(sel)) out.push(sel)
    }
  }
  return out
}

/** Vue's `:deep(X)` is X in the compiled CSS (the scope attribute goes on the compound before it). */
function unwrapDeep(sel: string): string {
  let out = sel
  for (let at = out.indexOf(':deep('); at >= 0; at = out.indexOf(':deep(')) {
    let depth = 0
    let end = at + 5
    for (; end < out.length; end++) {
      if (out[end] === '(') depth++
      else if (out[end] === ')' && --depth === 0) break
    }
    out = out.slice(0, at) + ' ' + out.slice(at + 6, end) + out.slice(end + 1)
  }
  return out
}

/** Splits on `sep` outside parentheses and brackets. */
function splitTop(s: string, sep: string): string[] {
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    if (ch === sep && depth === 0) {
      parts.push(cur)
      cur = ''
    } else cur += ch
  }
  parts.push(cur)
  return parts
}

/** The compounds of a complex selector, left to right (combinators outside parentheses split them). */
function compounds(sel: string): string[] {
  const parts: string[] = []
  let depth = 0
  let cur = ''
  const flat = sel.replace(/\s*([>+~])\s*/g, (m, c, offset, all) => (depthAt(all, offset) ? m : ` ${c} `)).replace(/\s+/g, ' ').trim()
  for (let i = 0; i < flat.length; i++) {
    const ch = flat[i]
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    if (depth === 0 && ch === ' ') {
      if (cur && !/^[>+~]$/.test(cur)) parts.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur && !/^[>+~]$/.test(cur)) parts.push(cur)
  return parts
}
function depthAt(s: string, at: number): number {
  let d = 0
  for (let i = 0; i < at; i++) {
    if (s[i] === '(' || s[i] === '[') d++
    else if (s[i] === ')' || s[i] === ']') d--
  }
  return d
}

/** Strips every parenthesised argument, leaving the compound's own simple selectors. */
const ownPart = (compound: string) => {
  let depth = 0
  let out = ''
  for (const ch of compound) {
    if (ch === '(') depth++
    if (depth === 0) out += ch
    if (ch === ')') depth--
  }
  return out
}

/** The subject compound names no class, id, tag or attribute (pseudo-elements and functional pseudos aside). */
function universalSubject(sel: string): boolean {
  const parts = compounds(sel)
  return universalCompound((parts[parts.length - 1] ?? '').replace(/::?[\w-]+$/, ''))
}
const NAMED = /(^|[^\w-])([.#][\w-]|\[)|^[a-z][\w-]*/i
function universalCompound(compound: string): boolean {
  if (NAMED.test(ownPart(compound))) return false
  // :is(.a, .b) / :where(…) whose every argument names something narrows the compound as well
  for (const m of compound.matchAll(/:(is|where)\(/g)) {
    let depth = 0
    let end = m.index! + m[0].length - 1
    for (; end < compound.length; end++) {
      if (compound[end] === '(') depth++
      else if (compound[end] === ')' && --depth === 0) break
    }
    const args = splitTop(compound.slice(m.index! + m[0].length, end), ',')
    if (args.every((a) => { const c = compounds(a.trim()); return !universalCompound(c[c.length - 1] ?? '') })) return false
  }
  return true
}

function nonSubjectHas(sel: string): boolean {
  const parts = compounds(sel)
  return parts.slice(0, -1).some((c) => c.includes(':has(')) && universalSubject(sel)
}

function classlessPositional(sel: string): boolean {
  const parts = compounds(sel)
  const subject = parts[parts.length - 1] ?? ''
  return /:nth-(last-)?(child|of-type)\(|:(first|last|only)-of-type/.test(subject) && universalSubject(sel)
}

describe('selectors that restyle more than a DOM change touched (round 10, T7)', () => {
  it('reads the stylesheets it guards', () => {
    const all = [...THEME, ...LAYOUT].flatMap((p) => selectors(cssOf(p)))
    expect(all.length).toBeGreaterThan(500)
  })

  it('tells the costly shapes from the cheap ones (the probe sees the problem)', () => {
    expect(nonSubjectHas(':where(:root[data-material="halo"] .paper:has(> .kpi-band)) > :where(:not(.mk, .kpi-band))')).toBe(true)
    expect(nonSubjectHas(unwrapDeep('.table-toolbar:where(:not(.table-toolbar--sheet)) :deep(:has(> .table-toolbar__label) > *)'))).toBe(true)
    expect(nonSubjectHas('.table-toolbar:where(:not(.table-toolbar--sheet)) :has(> .table-toolbar__label) > *')).toBe(true)
    expect(nonSubjectHas('.table-toolbar button:has(> .table-toolbar__label)')).toBe(false)
    expect(nonSubjectHas('.kpi-band > .kpi-band__cell:not(.is-selected):has(+ .kpi-band__cell.is-selected)::before')).toBe(false)
    expect(nonSubjectHas('.table-toolbar button:has(> .table-toolbar__label) > *')).toBe(true)
    expect(nonSubjectHas(':root:has(.m-dock.is-on) .m-tabbar')).toBe(false)
    expect(nonSubjectHas(':root:has(.sidebar.is-mobile-open) :is(.m-tabbar, .m-dock)')).toBe(false)
    expect(nonSubjectHas(':where(.paper:has(> .kpi-band)) > :where(:not(.mk, .kpi-band))')).toBe(true)
    expect(classlessPositional(':root[data-fx~="space"] .paper:not(.table-scroll-container) > :nth-child(1 of :not(.mk))')).toBe(true)
    expect(classlessPositional('.x > :nth-child(2n)')).toBe(true)
    expect(classlessPositional('.x > span:nth-child(2n)')).toBe(false)
    expect(classlessPositional('.aseg:nth-child(3n + 1):not(.aseg--total)')).toBe(false)
    expect(classlessPositional('.paper > :is(:first-child:not(.mk), .mk + :not(.mk))')).toBe(false)
  })

  // Tailwind emits an arbitrary variant into the global stylesheet once any template uses it, so a `[&>*:nth-child(…)]`
  // anywhere costs every page (UsageTable's latency cell had `[&>*:nth-child(even)]:text-right`; now `[&>span:…]`).
  it('has no Tailwind variant putting a positional pseudo-class on any element, in any template or script', () => {
    const found: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(join(src, dir), { withFileTypes: true })) {
        const path = `${dir}/${name.name}`
        if (name.isDirectory()) { if (name.name !== '__tests__') walk(path) } else if (/\.(vue|ts)$/.test(name.name)) {
          for (const m of readFileSync(join(src, path), 'utf8').matchAll(/\[&[^\]\s]*?[>_~+]\*:(nth-(last-)?(child|of-type)|(first|last|only)-of-type)[^\]\s]*\]/g)) found.push(`${path}: ${m[0]}`)
        }
      }
    }
    walk('components')
    walk('views')
    walk('features')
    expect(found).toEqual([])
  })

  it('has no :has() before a class-less subject and no class-less positional subject in this lane’s stylesheets', () => {
    const found: string[] = []
    for (const path of [...THEME, ...LAYOUT]) {
      for (const sel of selectors(cssOf(path))) {
        if (nonSubjectHas(sel)) found.push(`${path}: ${sel}  (:has() before a combinator)`)
        if (classlessPositional(sel)) found.push(`${path}: ${sel}  (positional pseudo-class on any element)`)
      }
    }
    expect(found).toEqual([])
  })

  // After the merge: the account and form dialogs' `.afd` / `.fd` rows now carry classes (T3, T8), so the same shapes
  // are kept out of every stylesheet and component style in the source, not only this lane's.
  it('has no :has() before a class-less subject and no class-less positional subject anywhere in the source', () => {
    const all: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(join(src, dir), { withFileTypes: true })) {
        const path = `${dir}/${name.name}`
        if (name.isDirectory()) { if (name.name !== '__tests__' && name.name !== '__demo__') walk(path) } else if (/\.(vue|css)$/.test(name.name)) all.push(path)
      }
    }
    for (const dir of ['styles', 'components', 'views', 'features']) walk(dir)
    all.push('style.css')
    // A scoped component style compiles with the scope attribute on its subject, which names it; only its :deep() parts
    // reach elements by their own compounds (RelayPulseMatrix's `.matrix-row > :nth-child(2)` compiles to
    // `.matrix-row > :nth-child(2)[data-v-…]`).
    const sheets = (path: string): string[] => {
      const text = readFileSync(join(src, path), 'utf8')
      if (!path.endsWith('.vue')) return selectors(cssOf(path))
      const out: string[] = []
      for (const [, attrs, body] of text.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)) {
        const css = body.replace(/\/\*[\s\S]*?\*\//g, '')
        if (!/\bscoped\b/.test(attrs)) { out.push(...selectors(css)); continue }
        for (const [, head] of css.matchAll(/([^{};]+)\{[^{}]*\}/g)) {
          if (/^\s*@/.test(head)) continue
          for (const s of splitTop(head, ',')) if (s.includes(':deep(')) out.push(unwrapDeep(s).trim())
        }
      }
      return out
    }
    const found: string[] = []
    for (const path of all) {
      for (const sel of sheets(path)) {
        if (nonSubjectHas(sel)) found.push(`${path}: ${sel}  (:has() before a combinator)`)
        if (classlessPositional(sel)) found.push(`${path}: ${sel}  (positional pseudo-class on any element)`)
      }
    }
    expect(found).toEqual([])
  })
})
