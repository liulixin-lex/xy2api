import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/* Round 10 review: the account dialogs' quiet-control rule gave every option chip with a palette fill the same look,
   so the chosen message-queue mode (bg-primary-600) could not be told from the others. The chosen chip takes the
   brand's tint and edge, after (and as strong as) the quiet rule. */
const css = readFileSync(resolve(__dirname, '../accountForm.css'), 'utf8')
const QUIET = ":where(.afd, .afd-skin) button:is([class^='bg-'], [class*=' bg-']):not(.btn):not(.border-2):not(.afd-switch):not(.flex-1) {"
const CHOSEN = ":where(.afd, .afd-skin) button[class*='bg-primary-']:not(.btn):not(.border-2):not(.afd-switch):not(.flex-1) {"

describe('account dialogs: a chosen option chip stands out (round 10 review)', () => {
  it('draws the chosen chip in the brand tint and edge, after the quiet rule it would otherwise share', () => {
    const quiet = css.indexOf(QUIET)
    const chosen = css.indexOf(CHOSEN)
    expect(quiet).toBeGreaterThan(-1)
    expect(chosen).toBeGreaterThan(quiet)
    const body = css.slice(chosen, css.indexOf('}', chosen))
    expect(body).toContain('background-color: var(--brand-soft)')
    expect(body).toContain('color: var(--brand-ink)')
    expect(body).toContain('box-shadow: inset 0 0 0 1px var(--brand)')
  })

  it('keeps the chosen chip marked bg-primary-600 in the three dialogs, with white words on it (round 14)', () => {
    // Round 14: primary-* is Tailwind's blue ramp again, so -600 is a deep blue (L .546) that takes white words at 5.2:1;
    // the navy --on-brand read 3.0:1 on it (round 10 wrote navy because -600 was then a light sky)
    for (const file of ['../../CreateAccountModal.vue', '../../EditAccountModal.vue', '../../BulkEditAccountModal.vue']) {
      const source = readFileSync(resolve(__dirname, file), 'utf8')
      expect(source, file).toContain("? 'bg-primary-600 text-white border-primary-600'")
      expect(source, file).not.toContain("'bg-primary-600 text-[var(--on-brand)] border-primary-600'")
    }
  })
})
