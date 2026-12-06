import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Round 20 triage 2: with reduced motion (styles/motion.css) every element transitions every property for 0.01ms. The
 * region's scrollable section changes its flex with the mode, so its first frame in the region had flex-grow 0 and the
 * table's box no height; useTableRegion measured that frame and left the region again, every frame (the desktop
 * accounts page at 1280–1536 px with layout scrollbars). jsdom runs no transitions: the guard is the rule itself.
 */
const css = readFileSync(join(resolve(process.cwd(), 'src'), 'components/layout/TablePageLayout.vue'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

function declarations(selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`))
  expect(match, selector).not.toBeNull()
  return match![1]
}

describe('TablePageLayout under reduced motion', () => {
  it('never transitions the scrollable section, whose flex changes between the page and the region', () => {
    expect(declarations('.layout-section-scrollable')).toMatch(/transition-property:\s*none/)
  })
  it('motion.css still gives every element its 0.01ms (the reason the section opts out)', () => {
    const motion = readFileSync(join(resolve(process.cwd(), 'src'), 'styles/motion.css'), 'utf8')
    expect(motion).toMatch(/:root\[data-motion='reduce'\] \*:not\(\.animate-spin\)[\s\S]*?transition-duration: 0\.01ms !important/)
  })
})
