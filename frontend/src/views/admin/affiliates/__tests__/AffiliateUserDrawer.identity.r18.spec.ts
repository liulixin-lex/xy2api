import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * Round 18 (review R-render #15): the drawer's identity list (email, username, ID; one field a row) sat 20px left of the
 * other fact sections and touched the screen edge at 412px. It takes the same horizontal inset as a .dsec section
 * (kit.css: padding 14px var(--cell-pad-x) 6px). Measured: identity and overview labels both at x=1064 (1536px) and x=20
 * (412px), values both at 1192 / 148.
 */
const here = dirname(fileURLToPath(import.meta.url))
const drawer = readFileSync(resolve(here, '../AffiliateUserDrawer.vue'), 'utf8')
const kit = readFileSync(resolve(here, '../../../../styles/theme/kit.css'), 'utf8')

describe('AffiliateUserDrawer identity inset', () => {
  it('gives the identity list the fact sections\' horizontal padding', () => {
    expect(drawer).toMatch(/<dl class="ld-kv aff-identity" data-test="affiliate-drawer-identity">/)
    const inset = drawer.match(/\.aff-identity \{[^}]*padding-inline: ([^;]+);/)?.[1]
    const section = kit.match(/\.dsec \{ padding: \S+ ([^ ]+) \S+; \}/)?.[1]
    expect(inset).toBe('var(--cell-pad-x)')
    expect(inset).toBe(section)
  })
})
