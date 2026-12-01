import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import PlazaFilterBar from '../PlazaFilterBar.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

/* Round 11 (owner: the plaza's chips were all beige, only "all" was orange): a platform chip wears its platform's
   colour, a group chip its platform's, a rate chip its band's; "all" stays neutral and takes the brand when chosen;
   the chosen chip is told by aria-pressed and a ring of its own tone, not by the hue alone. */
const groups = [
  { id: 1, name: 'Synthetic A', platform: 'anthropic', rate: 0.001 },
  { id: 2, name: 'Synthetic B', platform: 'openai', rate: 1 },
  { id: 3, name: 'Synthetic C', platform: 'gemini', rate: 1.25 },
]
const mountBar = (props: Record<string, unknown> = {}) =>
  mount(PlazaFilterBar, {
    props: { platforms: ['anthropic', 'gemini', 'openai'], groups, rates: [0.001, 0.1, 1, 1.2, 1.25], platform: 'all', groupId: 'all', rate: 'all', search: '', ...props },
  })
const rows = (w: ReturnType<typeof mountBar>) => w.findAll('.pz-filters__chips').map((r) => r.findAll('.pz-chip'))

describe('PlazaFilterBar colours (round 11)', () => {
  it('gives the platform chips their platform, the group chips their group’s platform, "all" none', () => {
    const [platforms, groupChips] = rows(mountBar())
    expect(platforms.map((c) => c.attributes('data-pf'))).toEqual([undefined, 'anthropic', 'gemini', 'openai'])
    expect(groupChips.map((c) => c.attributes('data-pf'))).toEqual([undefined, 'anthropic', 'openai', 'gemini'])
  })

  it('gives each rate chip its band, so 0.001×, 0.1×, 1× and 1.25× differ', () => {
    const rates = rows(mountBar())[2]
    expect(rates.map((c) => c.attributes('data-tier'))).toEqual([undefined, '1', '2', '3', '4', '5'])
  })

  it('marks the chosen chip with aria-pressed only', () => {
    const [platforms, , rates] = rows(mountBar({ platform: 'gemini', rate: 1 }))
    expect(platforms.map((c) => c.attributes('aria-pressed'))).toEqual(['false', 'false', 'true', 'false'])
    expect(rates.find((c) => c.attributes('aria-pressed') === 'true')!.attributes('data-tier')).toBe('3')
    expect(rows(mountBar())[0][0].attributes('aria-pressed')).toBe('true')
  })

  it('styles the chosen state with a ring of the chip’s own tone; "all" takes the brand', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../PlazaFilterBar.vue'), 'utf8')
    expect(src).toMatch(/\.pz-chip\[aria-pressed='true'\] \{[^}]*box-shadow: inset 0 0 0 1\.5px var\(--brand-ring, var\(--brand\)\)/)
    // the platform mark is drawn in the ink: the tone on its own wash falls under 3:1 in light (measured 2.6:1)
    expect(src).toMatch(/\.pz-chip\[data-pf\] \.pz-chip__icon \{ color: var\(--chip-ink\); \}/)
    expect(src).toMatch(/\.pz-chip:is\(\[data-pf\], \[data-tier\]\)\[aria-pressed='true'\] \{[^}]*box-shadow: inset 0 0 0 1\.5px var\(--chip-tone\)/)
    expect(src).toMatch(/\.pz-chip\[data-pf\] \{ --chip-tone: var\(--pf\); --chip-ink: var\(--pf-ink\); --chip-soft: var\(--pf-fill\); \}/)
    expect(src).toMatch(/\.pz-chip\[data-tier\] \{ --chip-tone: var\(--tr\); --chip-ink: var\(--tr-ink\); --chip-soft: var\(--tr-soft\); \}/)
  })
})
