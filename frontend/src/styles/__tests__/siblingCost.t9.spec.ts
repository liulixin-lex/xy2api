/**
 * Round 10, T9 (accounts table row cost): sibling combinators whose right-hand side names nothing.
 *
 * Measured on the accounts table (production build, Chromium's invalidation tracking, 980px touch, 4× CPU): every batch
 * of rows the virtual scroll brought in restyled the whole <tbody> (≈2,400 elements, 55–90ms a batch), not the ≈100 of
 * each new row. Two kinds of rule work together:
 *
 * 1. A `+` or `~` tried on every element of a subtree marks every parent there as "children affected by sibling rules".
 *    The theme's `.paper > :is(:first-child:not(.mk), .mk + :not(.mk))` is tried on every element in a paper (its
 *    subject names nothing), so the table's <tbody> is marked: each row inserted or removed then schedules the page's
 *    sibling invalidation sets on the <tbody>.
 * 2. Rules whose compound after `+` / `~` names nothing (`.space-y-2 > :not([hidden]) ~ :not([hidden])`, `* + *`)
 *    make that set invalidate the whole subtree it is scheduled on: the whole <tbody>, every batch. With a type after
 *    the combinator (`span + span`) only those elements are restyled; with a class or attribute only the siblings.
 *
 * This guard keeps kind 2 out of the global stylesheet (style.css: the v3-style space-x/y utilities are now
 * `> :not([hidden]):not(:first-child)`, same weight, no combinator) and out of the accounts table's own files, and lists
 * the rules of both kinds that other lanes still have, so a new one anywhere fails here.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = resolve(__dirname, '../..')

function cssOf(path: string): string {
  const text = readFileSync(join(src, path), 'utf8')
  const css = path.endsWith('.vue') ? [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n') : text
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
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

/** Vue's `:deep(X)` is X in the compiled CSS. */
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

/**
 * Selectors of every innermost rule, split on top-level commas; a nested rule's `&` is taken as a class (Tailwind's
 * @utility and CSS nesting put a class there).
 */
export function selectors(css: string): string[] {
  const out: string[] = []
  for (const [, head] of css.matchAll(/([^{};]+)\{[^{}]*\}/g)) {
    if (/^\s*@/.test(head)) continue
    for (const s of splitTop(head, ',')) {
      const sel = unwrapDeep(s).replace(/&/g, '.nested').trim()
      if (sel && !/^(from|to|\d+%)$/.test(sel)) out.push(sel)
    }
  }
  return out
}

/** The selector and every complex selector inside its :is() / :where() / :not() / :has() arguments. */
function complexes(sel: string): string[] {
  const out = [sel]
  for (const m of sel.matchAll(/:(is|where|not|has)\(/g)) {
    let depth = 0
    let end = m.index! + m[0].length - 1
    for (; end < sel.length; end++) {
      if (sel[end] === '(') depth++
      else if (sel[end] === ')' && --depth === 0) break
    }
    for (const arg of splitTop(sel.slice(m.index! + m[0].length, end), ',')) out.push(...complexes(arg.trim()))
  }
  return out
}

/** The compound's own simple selectors (parenthesised arguments stripped). */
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
const NAMED = /(^|[^\w-])([.#][\w-]|\[)|^[a-z][\w-]*/i

/** The compounds after each top-level `+` / `~` of a complex selector. */
function afterSibling(sel: string): string[] {
  const flat = ownPartKeepingArgs(sel)
  const out: string[] = []
  const re = /(^|[^\\])([+~])/g
  for (const m of flat.matchAll(re)) {
    const at = m.index! + m[0].length
    let depth = 0
    let end = at
    const rest = sel.slice(at).replace(/^\s+/, '')
    for (end = 0; end < rest.length; end++) {
      const ch = rest[end]
      if (ch === '(' || ch === '[') depth++
      else if (ch === ')' || ch === ']') depth--
      else if (depth === 0 && /[\s>+~]/.test(ch)) break
    }
    out.push(rest.slice(0, end))
  }
  return out
}
/** The selector with every parenthesised or bracketed part blanked out (same length), so combinators inside are not seen. */
function ownPartKeepingArgs(sel: string): string {
  let depth = 0
  let out = ''
  for (const ch of sel) {
    if (ch === '(' || ch === '[') depth++
    out += depth > 0 ? ' ' : ch
    if (ch === ')' || ch === ']') depth--
  }
  return out
}

/** A `+` / `~` whose right-hand compound names no type, class, id or attribute (`:not(…)` alone names nothing). */
export function namelessSibling(sel: string): boolean {
  return complexes(sel).some((c) => afterSibling(c).some((compound) => !NAMED.test(ownPart(compound.replace(/::?[\w-]+$/, '')))))
}

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(src, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) { if (entry.name !== '__tests__') walk(path, found) } else if (/\.(vue|css)$/.test(entry.name)) found.push(path)
  }
  return found
}

describe('sibling rules that restyle a whole subtree on every insertion (round 10, T9)', () => {
  it('tells the costly shapes from the cheap ones', () => {
    expect(namelessSibling('.space-y-2 > :not([hidden]) ~ :not([hidden])')).toBe(true)
    expect(namelessSibling('.set-blocks > * + *')).toBe(true)
    expect(namelessSibling('.ops-explain + *')).toBe(true)
    expect(namelessSibling(':root[data-fx~="space"] .paper:not(.table-scroll-container) > :is(:first-child:not(.mk), .mk + :not(.mk))')).toBe(true)
    expect(namelessSibling('.space-y-2 > :not([hidden]):not(:first-child)')).toBe(false)
    expect(namelessSibling('.tour-step-description li + li')).toBe(false)
    expect(namelessSibling('.ld-opt--stack > span + span')).toBe(false)
    expect(namelessSibling('.paper > :is(.kpi-band:first-child, .mk + .kpi-band)')).toBe(false)
    expect(namelessSibling('.kpi-band > .kpi-band__cell:not(.is-selected):has(+ .kpi-band__cell.is-selected)')).toBe(false)
    expect(namelessSibling('.x [data-a~="b"]')).toBe(false)
  })

  it('reads the v3-style space utilities as a rule with no sibling combinator, at the same weight', () => {
    const css = cssOf('style.css')
    expect(css).toMatch(/@utility space-y-\* \{[\s\S]*?& > :not\(\[hidden\]\):not\(:first-child\) \{\s*margin-top:/)
    expect(css).toMatch(/@utility space-x-\* \{[\s\S]*?& > :not\(\[hidden\]\):not\(:first-child\) \{\s*margin-left:/)
    expect(css).not.toMatch(/:not\(\[hidden\]\)\s*~/)
  })

  it('has none in the global stylesheet or the accounts table’s own files', () => {
    const own = [
      'style.css',
      'views/admin/AccountsView.vue',
      'components/common/DataTable.vue',
      ...walk('components/admin/account/table'),
      ...readdirSync(join(src, 'components/account')).filter((n) => /Cell\.vue$/.test(n)).map((n) => `components/account/${n}`)
    ]
    const found = own.flatMap((path) => selectors(cssOf(path)).filter(namelessSibling).map((sel) => `${path}: ${sel}`))
    expect(own.length).toBeGreaterThan(30)
    expect(found).toEqual([])
  })

  // Other lanes' files (reported to the lead, T9 report): the theme's paper rule marks every parent inside a paper (the
  // table's <tbody> with it), and the desk and ops rules make the page's set restyle whole subtrees once their pages
  // have been visited (their stylesheets stay loaded). A new rule of this shape anywhere fails here.
  it('lists the ones other lanes still have, and no others', () => {
    const found = walk('.').flatMap((path) => selectors(cssOf(path.replace(/^\.\//, ''))).filter(namelessSibling).map((sel) => `${path.replace(/^\.\//, '')}: ${sel.replace(/\s+/g, ' ')}`))
    expect(found.sort()).toEqual([
      'components/desk/settings/desk.css: .set-blocks > * + *',
      'styles/theme/fx-space.css: :root[data-fx~="space"] .paper:not(.table-scroll-container) > :is(:first-child:not(.mk), .mk + :not(.mk))',
      'views/admin/ops/ops.css: .ops-explain + *',
      'views/admin/ops/ops.css: .ops-row > * + *',
      'views/admin/ops/ops.css: .ops-row > * + *'
    ])
  })
})
