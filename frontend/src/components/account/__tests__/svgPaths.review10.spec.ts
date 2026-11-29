/**
 * Round 10: the account dialogs logged "Expected arc flag ('0' or '1')" in the console: a key icon's path read
 * "A6 6 0 1721.75 8.25" where the two arc flags and the x coordinate run together ("1 1 21.75" was meant). Every
 * path in the account components is parsed here by the SVG grammar's arc rule.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/

/** Returns the first problem with the path's arc commands, or null. */
export function arcProblem(d: string): string | null {
  let s = d.trim()
  let command = ''
  const skip = () => { s = s.replace(/^[\s,]+/, '') }
  const number = () => { skip(); const m = s.match(NUMBER); if (!m) return null; s = s.slice(m[0].length); return m[0] }
  const flag = () => { skip(); const c = s[0]; if (c !== '0' && c !== '1') return null; s = s.slice(1); return c }
  while (s.length) {
    skip()
    if (!s.length) break
    if (/[a-zA-Z]/.test(s[0])) { command = s[0]; s = s.slice(1); if (/[zZ]/.test(command)) continue }
    if (/[aA]/.test(command)) {
      const parts = [number(), number(), number(), flag(), flag(), number(), number()]
      if (parts.some((p) => p === null)) return `bad arc near "${d.slice(Math.max(0, d.length - s.length - 24), d.length - s.length + 8)}"`
    } else if (!number()) {
      return `unexpected "${s.slice(0, 12)}"`
    }
  }
  return null
}

const dirs = [resolve(__dirname, '..'), resolve(__dirname, '../../admin/account')]
const files = dirs.flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith('.vue')).map((f) => join(dir, f)))

describe('account dialogs draw valid SVG paths (round 10)', () => {
  it('parses the arc commands of every static path', () => {
    const problems: string[] = []
    for (const file of files) {
      for (const match of readFileSync(file, 'utf8').matchAll(/\sd="([^"]+)"/g)) {
        const problem = arcProblem(match[1])
        if (problem) problems.push(`${file.split('/').pop()}: ${problem}`)
      }
    }
    expect(files.length).toBeGreaterThan(20)
    expect(problems).toEqual([])
  })

  it('tells a broken arc from a packed but valid one', () => {
    expect(arcProblem('M0 0A6 6 0 1121.75 8.25z')).toBeNull()
    expect(arcProblem('M0 0a3 3 0 013 3')).toBeNull()
    expect(arcProblem('M0 0A6 6 0 1721.75 8.25z')).toMatch(/bad arc/)
  })
})
