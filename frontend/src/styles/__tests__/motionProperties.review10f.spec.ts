import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** A source file under src/, as written. */
const source = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8')

/** The properties a transition may animate (design rules §3: only transform and opacity; visibility only as a delay). */
const ALLOWED = new Set(['transform', 'opacity', 'translate', 'visibility', 'none'])

/** A declaration's value split at its top-level commas. */
function topLevel(value: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++
    else if (value[i] === ')') depth--
    else if (value[i] === ',' && depth === 0) {
      parts.push(value.slice(start, i))
      start = i + 1
    }
  }
  return [...parts, value.slice(start)]
}

/** Every property named by a `transition` or `transition-property` declaration in a style block. */
function transitioned(text: string): string[] {
  const names: string[] = []
  for (const match of text.matchAll(/transition(-property)?\s*:\s*([^;}]+)[;}]/g)) {
    for (const part of topLevel(match[2])) names.push(part.trim().split(/\s+/)[0])
  }
  return names
}

/** Every property a template string of a script names in a transition (`transform ${EASE}, translate ${EASE}`). */
function scriptTransitions(text: string): string[] {
  const names: string[] = []
  for (const match of text.matchAll(/transition:[^\n]*`([^`]*)`/g)) {
    for (const part of match[1].split(',')) names.push(part.trim().split(/\s+/)[0])
  }
  return names
}

const style = (sfc: string) => sfc.slice(sfc.indexOf('<style'))
const tailwind = (sfc: string) => [...sfc.matchAll(/(?<![\w-])transition(?:-(?:all|colors|shadow)|-\[[^\]]*\])?(?![\w-:])/g)].map((m) => m[0])

describe('transitions (round 10 review #9)', () => {
  it('the scans see what they look for', () => {
    expect(transitioned('.a { transition: color var(--motion-fast) var(--ease-move); }')).toEqual(['color'])
    expect(scriptTransitions("transition: x ? 'none' : `transform ${E}, translate ${E}, clip-path ${E}`,")).toEqual(['transform', 'translate', 'clip-path'])
  })

  it('the ⓘ beside a form label switches its colour at once on hover and focus', () => {
    const sfc = source('components/account/form/FieldInfo.vue')
    expect(sfc).toMatch(/\.afd-info:hover,\s*\.afd-info:focus-visible \{\s*color:/)
    expect(transitioned(style(sfc))).toEqual([])
    expect(tailwind(sfc.slice(0, sfc.indexOf('<script')))).toEqual([])
  })

  it('the support bubble animates its move alone: no clip-path, the mark only fades', () => {
    const sfc = source('features/support-widget/SupportBubble.vue')
    const css = style(sfc)
    expect(css).not.toMatch(/clip-path/)
    expect(transitioned(css).filter((name) => !ALLOWED.has(name))).toEqual([])
    expect(transitioned(css)).toEqual(['opacity'])
    expect(css).toMatch(/\.support-bubble__mark \{\s*transition: opacity/)
    const script = source('features/support-widget/useFloatingBubble.ts')
    expect(scriptTransitions(script)).toEqual(['transform', 'translate'])
    expect(script).not.toMatch(/clip-path/)
  })
})
