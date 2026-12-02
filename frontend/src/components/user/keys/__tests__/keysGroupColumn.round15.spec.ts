import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Round 15 (the owner's API keys page: the group column squeezed to ~68px, "参考 · anthropic 分组 29" broken into five
 * lines, while the usage and rate-limit columns stood wide). From 768px DataTable sizes every column but the name to its
 * narrowest content (Column.flex, the fill rule), and round 14 had let the group capsule wrap anywhere, so its narrowest
 * content was one word. The capsule's icon, name and rate are one piece that never breaks; only a peak window wraps.
 */
const SRC = resolve(process.cwd(), 'src')
const css = readFileSync(resolve(SRC, 'components/user/keys/keysDesk.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const badge = readFileSync(resolve(SRC, 'components/common/GroupBadge.vue'), 'utf8')
const view = readFileSync(resolve(SRC, 'views/user/KeysView.vue'), 'utf8')

const rule = (selector: string) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`))
  expect(match, selector).not.toBeNull()
  return match![1]
}

describe('API keys: the group column (round 15)', () => {
  it('keeps the capsule on its line: no wrapping anywhere, only between its main piece and a peak window', () => {
    const capsule = rule('.kd-group .group-badge')
    expect(capsule).toMatch(/white-space:\s*nowrap/)
    expect(capsule).not.toMatch(/white-space:\s*normal/)
    expect(capsule).toMatch(/flex-wrap:\s*wrap/)
    // a long name stays whole: min-width wins over the 300px cap that wraps a peak window on a phone
    expect(capsule).toMatch(/min-width:\s*min-content/)
    expect(rule('.kd-group .group-badge .group-badge__main')).toMatch(/display:\s*inline-flex/)
  })

  it('groups the icon, the name and the rate in one piece, laid out as before everywhere else (display: contents)', () => {
    expect(badge).toMatch(/<span class="group-badge__main">[\s\S]*group-badge__icon[\s\S]*group-badge__name[\s\S]*group-badge__label[\s\S]*<\/span>\s*<span v-if="hasPeakRate"/)
    expect(badge).toMatch(/\.group-badge__main \{\s*display: contents;\s*\}/)
  })

  it('right-aligns the usage header over its right-aligned amounts', () => {
    expect(view).toMatch(/\{ key: 'usage', label: t\('keys\.usage'\), sortable: false, class: 'text-right' \}/)
  })
})
