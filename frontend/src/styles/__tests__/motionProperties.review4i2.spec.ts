import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** A source file under src/, as written (a CSS import would come back processed, or empty, in the test runner). */
const source = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8')

/** The properties a transition may animate (design rules §3: only transform and opacity; visibility only as a delay). */
const ALLOWED = new Set(['transform', 'opacity', 'translate', 'visibility', 'none'])

/** Every property named by a `transition` or `transition-property` declaration in the source. */
function transitioned(text: string): string[] {
  const names: string[] = []
  for (const match of text.matchAll(/transition(-property)?\s*:\s*([^;}]+)[;}]/g)) {
    for (const part of match[2].split(',')) names.push(part.trim().split(/\s+/)[0])
  }
  return names
}

/**
 * Tailwind transition utilities that animate more than transform and opacity: the bare `transition` (colors, shadows
 * and more), -all, -colors, -shadow, and any arbitrary property list such as transition-[background-color].
 */
function tailwindTransitions(text: string): string[] {
  const found: string[] = []
  for (const match of text.matchAll(/(?<![\w-])transition(?:-(?:all|colors|shadow)|-\[([^\]]*)\])?(?![\w-])/g)) {
    if (match[1] !== undefined) {
      const props = match[1].split(',').map((p) => p.trim())
      if (props.every((p) => ALLOWED.has(p))) continue
    }
    found.push(match[0])
  }
  return found
}

describe('transitions (4I-2 · review 4 #22)', () => {
  it('the scan sees CSS declarations and Tailwind utilities alike', () => {
    expect(transitioned('.a { transition: background-color 1s, opacity 1s; }')).toEqual(['background-color', 'opacity'])
    expect(tailwindTransitions('@apply transition-colors; class="transition-[box-shadow] transition-[opacity] transition-transform"')).toEqual([
      'transition-colors',
      'transition-[box-shadow]'
    ])
  })

  it.each([['components/auth/auth.css'], ['components/user/keys/keysDesk.css'], ['views/user/KeysView.vue'], ['components/auth/PendingOAuthCreateAccountForm.vue']])(
    '%s animates only transform and opacity; colors, borders and shadows switch at once',
    (path: string) => {
      const text = source(path)
      expect(text.length).toBeGreaterThan(0)
      expect(transitioned(text).filter((name) => !ALLOWED.has(name))).toEqual([])
      expect(tailwindTransitions(text.replace(/transition(-property)?\s*:/g, ''))).toEqual([])
    }
  )
})
