import { describe, expect, it } from 'vitest'

/*
 * `v-tip` is not a global directive: a <script setup> that uses it in its template must import `vTip` from
 * '@/utils/tip'. Without the import Vue only warns ("Failed to resolve directive") and the tip never shows, which no
 * other test notices.
 */
const sources = import.meta.glob(['../../**/*.vue'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

describe('v-tip: every template that uses it imports vTip', () => {
  it('finds the components', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(100)
  })

  it('has no v-tip without the import', () => {
    const template = (src: string) => src.replace(/<script\b[\s\S]*?<\/script>/g, '').replace(/<style\b[\s\S]*?<\/style>/g, '')
    const missing = Object.entries(sources)
      .filter(([, src]) => /\sv-tip(?=[.=\s>])/.test(template(src)))
      .filter(([, src]) => !/\bvTip\b/.test(src))
      .map(([path]) => path.replace(/^(\.\.\/)+/, 'src/'))
    expect(missing).toEqual([])
  })
})
