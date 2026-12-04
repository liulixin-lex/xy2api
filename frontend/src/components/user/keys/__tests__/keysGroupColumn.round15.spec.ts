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
  // Round 18 (G1): the capsule is one field on one line — icon, name, rate pocket; the peak window it appended on a
  // second line is its own optional column (second-line false), so the cell never wraps and has no 300px cap.
  it('keeps the capsule on one line, without the peak window it used to append', () => {
    const capsule = rule('.kd-group .group-badge')
    expect(capsule).toMatch(/white-space:\s*nowrap/)
    expect(capsule).not.toMatch(/white-space:\s*normal/)
    expect(capsule).not.toMatch(/flex-wrap:\s*wrap/)
    expect(capsule).not.toMatch(/max-width/)
    expect(rule('.kd-group .group-badge .group-badge__main')).toMatch(/display:\s*inline-flex/)
    // (fix pass, R-rules F7: and the rate in the pocket for a subscription group too — always-show-rate)
    expect(view).toMatch(/:peak-rate-multiplier="row\.group\.peak_rate_multiplier"\s*always-show-rate\s*:second-line="false"/)
    expect(view).toMatch(/<template #cell-peak="\{ row \}">/)
  })

  it('groups the icon, the name and the rate in one piece, laid out as before everywhere else (display: contents)', () => {
    expect(badge).toMatch(/<span class="group-badge__main">[\s\S]*group-badge__icon[\s\S]*group-badge__name[\s\S]*group-badge__label[\s\S]*<\/span>\s*<span v-if="showsPeak"/)
    expect(badge).toMatch(/\.group-badge__main \{\s*display: contents;\s*\}/)
  })

  it('right-aligns the usage header over its right-aligned amounts (Column.align, round 18)', () => {
    expect(view).toMatch(/\{ key: 'usage', label: t\('keys\.usage'\), sortable: false, align: 'right' \}/)
    expect(view).toMatch(/\{ key: 'current_concurrency', label: t\('keys\.currentConcurrency'\), sortable: true, align: 'right' \}/)
  })
})
