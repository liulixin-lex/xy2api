import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(process.cwd(), 'src')
const source = (path: string) => readFileSync(join(SRC, path), 'utf8')

/** The declarations of the rule written with exactly this selector list (comments removed). */
function rule(css: string, selector: string): string {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/,\s*/g, ',\\s*')
  const match = plain.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`))
  expect(match, selector).not.toBeNull()
  return match![1]
}

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') files(path, out)
    } else if (/\.(css|vue)$/.test(name)) out.push(path)
  }
  return out
}

describe('the shared tip card writes its text whole (4I-2 · review 4 #23)', () => {
  const css = source('styles/schedQuality.css')

  it('lets the title and the data cells wrap instead of cutting them with an ellipsis', () => {
    // The tip itself wraps a long word (a long email, an ID) anywhere.
    expect(rule(css, '.sq-tip')).toMatch(/overflow-wrap:\s*anywhere/)
    for (const selector of ['.sq-tip--card', '.sq-tip__title', '.sq-tip__h, .sq-tip__c']) {
      const body = rule(css, selector)
      expect(body, selector).not.toMatch(/white-space:\s*nowrap/)
      expect(body, selector).not.toMatch(/text-overflow/)
      expect(body, selector).not.toMatch(/overflow:\s*hidden/)
    }
    expect(rule(css, '.sq-tip--card')).toMatch(/white-space:\s*normal/)
  })

  it('has no text-overflow ellipsis written straight into any stylesheet or component', () => {
    const hits = files(SRC)
      .filter((path) => /text-overflow\s*:\s*ellipsis|(?<![\w-])text-ellipsis(?![\w-])/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path))
    expect(hits).toEqual([])
  })
})
