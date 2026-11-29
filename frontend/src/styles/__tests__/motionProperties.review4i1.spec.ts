import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/* Batch-4 review item 22 (the purchase page's share): only transform and opacity animate, in CSS and in Tailwind classes. */

/** A source file under src/, as written (a CSS import would come back processed, or empty, in the test runner). */
const source = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8')

/** The properties a transition may animate (design rules §3: only transform and opacity; visibility only as a delay). */
const ALLOWED = new Set(['transform', 'opacity', 'translate', 'scale', 'rotate', 'visibility', 'none'])

/** Every property named by a `transition` or `transition-property` declaration. */
function declared(text: string): string[] {
  const names: string[] = []
  for (const match of text.matchAll(/transition(-property)?\s*:\s*([^;}]+)[;}]/g)) {
    for (const part of match[2].split(',')) names.push(part.trim().split(/\s+/)[0])
  }
  return names
}

/**
 * Every property a Tailwind transition class animates: `transition-[a,b]` names them, `transition-opacity` and
 * `transition-transform` one each; `transition`, `transition-all`, `-colors`, `-shadow` and the like animate colours,
 * shadows or everything, so they count as what they cover.
 */
function tailwind(text: string): string[] {
  const names: string[] = []
  // A class, not a declaration (`transition:` / `transition-property:` are read above).
  for (const match of text.matchAll(/(?<![\w-])transition(?:-\[([^\]]+)\]|-([a-z]+))?(?![\w[-]|\s*:)/g)) {
    if (match[1]) names.push(...match[1].split(',').map((name) => name.trim()))
    else if (match[2] === 'opacity' || match[2] === 'transform' || match[2] === 'none') names.push(match[2])
    else names.push(match[2] ? `transition-${match[2]}` : 'transition')
  }
  return names
}

describe('transitions (4I-1 review fixes)', () => {
  it('the scanner reads Tailwind classes as what they animate', () => {
    expect(tailwind(`class="grid transition-[grid-template-rows,opacity] duration-200"`)).toEqual(['grid-template-rows', 'opacity'])
    expect(tailwind(`class="transition-colors hover:bg-x"`)).toEqual(['transition-colors'])
    expect(tailwind(`class="transition duration-150"`)).toEqual(['transition'])
    expect(tailwind(`class="transition-opacity"`)).toEqual(['opacity'])
    expect(tailwind(`.x { transition: opacity 1s }`)).toEqual([])
  })

  it.each([
    ['views/user/PaymentView.vue'],
    ['components/payment/payDesk.css'],
  ])('4I-1 #22 %s animates only transform and opacity', (path: string) => {
    const text = source(path)
    expect(text.length).toBeGreaterThan(0)
    expect([...declared(text), ...tailwind(text)].filter((name) => !ALLOWED.has(name))).toEqual([])
  })
})
