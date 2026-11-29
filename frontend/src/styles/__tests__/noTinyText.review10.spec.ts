import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 10 (T8): no visible text under 12px (批6 共同规格 2). The last written sizes under 12px outside the shell (the
   KPI unit's 11.5px, three typeset rules at 11.5px, the channel chip's platform at 11px, a settings badge at 11px) are
   12px now. The shell's own two (version, ⌘K) are T7's files and are left to it. A selector that only matches such a
   class (AccountUsageFit's [class*='text-[10px]']) is not a size. */
const here = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(here, '../..')
const T7 = /^(components\/layout\/|styles\/theme\/(fx-liquid|fx-space|shell|phone|app|halo)\.css$)/

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (n === '__tests__' || n === '__demo__') return []
    return statSync(p).isDirectory() ? files(p) : /\.(vue|css)$/.test(n) ? [p] : []
  })
}

describe('no text under 12px (round 10)', () => {
  it('no stylesheet or template outside the shell writes a font size under 12px', () => {
    const hits: string[] = []
    for (const f of files(SRC)) {
      const rel = relative(SRC, f)
      if (T7.test(rel)) continue
      const text = readFileSync(f, 'utf8').replace(/\[class\*=['"][^'"]*['"]\]/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const m of text.matchAll(/text-\[(\d+(?:\.\d+)?)px\]|font-size:\s*(\d+(?:\.\d+)?)px/g)) {
        const px = parseFloat(m[1] ?? m[2])
        if (px < 12) hits.push(`${rel}: ${m[0]}`)
      }
    }
    expect(hits).toEqual([])
  })
})
