import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Round 15 (layout review): in a scoped <style>, `:global(.dark) .x { … }` compiles to a bare `.dark { … }` rule on
 * <html> — the selector after :global() is dropped. GroupBadge's dark peak-window ink never reached the label (the light
 * amber on the dark capsule, 1.1:1) and painted the page root's text the error red instead. Write `.dark .x` in scoped
 * styles (the scope attribute goes on .x), or put the rule in an unscoped block.
 */
const SRC = resolve(process.cwd(), 'src')
function vueFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') vueFiles(path, out)
    } else if (name.endsWith('.vue')) out.push(path)
  }
  return out
}

describe('scoped styles reach their element in dark (round 15)', () => {
  it('never writes `:global(.dark)` followed by a selector inside a scoped <style>', () => {
    const hits: string[] = []
    for (const file of vueFiles(SRC)) {
      const source = readFileSync(file, 'utf8')
      for (const block of source.matchAll(/<style\b[^>]*\bscoped\b[^>]*>([\s\S]*?)<\/style>/g)) {
        const css = block[1].replace(/\/\*[\s\S]*?\*\//g, '')
        if (/:global\(\s*\.dark\s*\)\s*[.#[:\w-]/.test(css)) hits.push(relative(SRC, file))
      }
    }
    expect(hits).toEqual([])
  })
})
