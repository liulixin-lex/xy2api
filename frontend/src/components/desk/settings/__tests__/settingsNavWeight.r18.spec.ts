import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Round 18 (G7: nothing changes size on hover, focus or selection): the current directory entry is bold, so every entry
 * reserves its bold width with an invisible bold copy of its label stacked under it — becoming current (a click, or the
 * page scrolling past a section) never widens a chip and never moves the chips after it on a narrow screen.
 */
const sfc = readFileSync(resolve(__dirname, '../SettingsDesk.vue'), 'utf8')

describe('settings directory: the current entry does not change size (round 18)', () => {
  it('wraps every entry label in a box that carries the label for its bold copy', () => {
    expect(sfc).toContain('<span class="set-nav__t" :data-label="item.label">{{ item.label }}</span>')
    expect(sfc).toContain('<span class="set-nav__t" :data-label="section.title()">{{ section.title() }}</span>')
  })

  it('stacks an invisible bold copy of the label under it, taking width but no height', () => {
    const after = /\.set-nav__t::after \{([^}]*)\}/.exec(sfc)?.[1] ?? ''
    expect(after).toMatch(/content:\s*attr\(data-label\)/)
    expect(after).toMatch(/font-weight:\s*var\(--fw-strong\)/)
    expect(after).toMatch(/visibility:\s*hidden/)
    expect(after).toMatch(/height:\s*0/)
    expect(/\.set-nav__t \{([^}]*)\}/.exec(sfc)?.[1]).toMatch(/display:\s*inline-grid/)
  })
})
