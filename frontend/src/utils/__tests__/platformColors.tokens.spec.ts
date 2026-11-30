import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { platformBadgeLightClass, platformTextClass, platformToken, type Platform } from '../platformColors'

/* Round 11 (C1): a platform is one colour everywhere — the class helpers, the data-pf table and the category tokens
   all read --plat-<id>, --plat-<id>-ink and --plat-<id>-soft (styles/category.css), in both themes. */
const here = dirname(fileURLToPath(import.meta.url))
const read = (p: string) => readFileSync(resolve(here, '..', '..', p), 'utf8')
const category = read('styles/category.css')
const accents = read('styles/theme/accents.css')
const PLATFORMS: Platform[] = ['anthropic', 'openai', 'antigravity', 'gemini', 'grok', 'kimi', 'zhipu', 'deepseek', 'minimax', 'opencode_go', 'typesafe', 'command_code', 'cline', 'composite']

describe('platform colours read the platform tokens', () => {
  it.each(PLATFORMS)('%s: the badge and the words take its own tokens, no Tailwind ramp, no dark: variant', (p) => {
    expect(platformBadgeLightClass(p)).toBe(`bg-(--plat-${p}-soft) text-(--plat-${p}-ink)`)
    expect(platformTextClass(p)).toBe(`text-(--plat-${p}-ink)`)
    expect(platformToken(p)).toBe(p)
  })

  it('an unregistered platform takes the neutral default tokens', () => {
    expect(platformToken('unknown')).toBe('default')
    expect(platformBadgeLightClass('unknown')).toBe('bg-(--plat-default-soft) text-(--plat-default-ink)')
    expect(platformTextClass('')).toBe('text-(--plat-default-ink)')
  })

  it.each(PLATFORMS)('%s: the token set exists, and the data-pf row points at it', (p) => {
    for (const suffix of ['', '-ink', '-soft']) expect(category).toContain(`--plat-${p}${suffix}:`)
    expect(accents).toMatch(new RegExp(`\\[data-pf='${p}'\\] \\{ --pf: var\\(--plat-${p}\\); --pf-ink: var\\(--plat-${p}-ink\\); --pf-fill: var\\(--plat-${p}-soft\\); \\}`))
  })
})
