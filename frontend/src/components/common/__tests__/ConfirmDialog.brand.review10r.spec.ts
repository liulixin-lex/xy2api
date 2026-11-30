import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/* Round 10 review: the confirm action was white text on the primary ramp, now the brand orange; it takes the brand's
   pair like the kit's primary button. Danger stays white on red. */
const source = readFileSync(resolve(__dirname, '../ConfirmDialog.vue'), 'utf8')

describe('ConfirmDialog confirm action colours (round 10 review)', () => {
  it('uses the brand pair for an ordinary confirmation and keeps white on red for a dangerous one', () => {
    expect(source).toContain(": 'bg-[var(--brand)] text-[var(--on-brand)]")
    expect(source).toContain("? 'bg-red-600 text-white")
    expect(source).not.toMatch(/'rounded-md px-4 py-2 text-sm font-medium text-white/)
    expect(source).not.toContain('bg-primary-600 hover:bg-primary-700')
  })
})
