import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** A source file under src/, as written (a CSS import would come back processed, or empty, in the test runner). */
const source = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8')

/** The properties a transition may animate (design rules §3: only transform and opacity; visibility only as a delay). */
const ALLOWED = new Set(['transform', 'opacity', 'translate', 'visibility', 'none'])

/** A declaration's value split at its top-level commas (a var() fallback such as var(--d, 220ms) stays whole). */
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

/** Every property named by a `transition` or `transition-property` declaration in the source. */
function transitioned(text: string): string[] {
  const names: string[] = []
  for (const match of text.matchAll(/transition(-property)?\s*:\s*([^;}]+)[;}]/g)) {
    for (const part of topLevel(match[2])) names.push(part.trim().split(/\s+/)[0])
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
    expect(transitioned('.a { transition: opacity 140ms var(--e), transform var(--d, 220ms) var(--f, var(--g)); }')).toEqual(['opacity', 'transform'])
    expect(tailwindTransitions('@apply transition-colors; class="transition-[box-shadow] transition-[opacity] transition-transform"')).toEqual([
      'transition-colors',
      'transition-[box-shadow]'
    ])
  })

  // Review 9 #10: the liquid layer (the floating bars' stuck shadow, the dark switch knob) and the usage list (the cost
  // detail button's colour) as well.
  it.each([['components/auth/auth.css'], ['views/user/KeysView.vue'], ['components/auth/PendingOAuthCreateAccountForm.vue'], ['styles/theme/fx-liquid.css'], ['components/admin/usage/UsageTable.vue']])(
    '%s animates only transform and opacity; colors, borders and shadows switch at once',
    (path: string) => {
      const text = source(path)
      expect(text.length).toBeGreaterThan(0)
      expect(transitioned(text).filter((name) => !ALLOWED.has(name))).toEqual([])
      expect(tailwindTransitions(text.replace(/transition(-property)?\s*:/g, ''))).toEqual([])
    }
  )

  // Round 14 (the owner: 「交互有一点弹性、流畅」; of the keys page: 「简化密钥列，交互更顺滑、更快，显示更清爽」): the key chip
  // (.kd-key) and the drawer's copy word (.kd-copy) fade their wash, words and ring in one short step instead of switching
  // at once, and the copy mark pops on the elastic spring. Still nothing that moves layout: only paint (background, colour,
  // shadow) at the base duration, and transform / opacity.
  it('components/user/keys/keysDesk.css fades only paint (wash, words, ring) in one short step and moves only by transform', () => {
    const text = source('components/user/keys/keysDesk.css')
    const PAINT = new Set(['background-color', 'color', 'box-shadow'])
    const names = transitioned(text)
    expect(names.length).toBeGreaterThan(0)
    expect(names.filter((name) => !ALLOWED.has(name) && !PAINT.has(name))).toEqual([])
    expect(tailwindTransitions(text.replace(/transition(-property)?\s*:/g, ''))).toEqual([])
    // every paint fade is one short step: the base motion duration, never a slow colour drift
    for (const m of text.matchAll(/transition(?:-property)?\s*:\s*([^;}]+)[;}]/g)) {
      for (const part of topLevel(m[1])) {
        const [name, duration] = part.trim().split(/\s+/)
        if (PAINT.has(name)) expect(duration, part.trim()).toMatch(/^var\(--motion-(base|fast)\)$/)
      }
    }
    // the copy mark moves on the elastic spring (round 14's fourth profile)
    expect(text).toMatch(/\.kd-key__i \{[^}]*transform var\(--spring-elastic-dur[^)]*\) var\(--spring-elastic/)
  })

  // Review 9 #10: the floating bars' own rule (shell.css; the rest of that file keeps its colour fades): sticking at the
  // top switches the shadow and the background at once.
  it('the floating bars animate neither their shadow nor their background when they stick', () => {
    const rule = /\n\.cbar, \.tbar \{[^}]*\}/.exec(source('styles/theme/shell.css'))
    expect(rule).not.toBeNull()
    expect(transitioned(rule![0])).toEqual([])
  })
})
