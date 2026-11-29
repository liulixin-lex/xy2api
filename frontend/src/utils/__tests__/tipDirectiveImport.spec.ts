import { describe, expect, it } from 'vitest'
import { parse } from 'vue/compiler-sfc'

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
    const missing = Object.entries(sources)
      .filter(([, src]) => src.includes('v-tip'))
      .filter(([filename, src]) => {
        const { descriptor } = parse(src, { filename })
        return /\sv-tip(?=[.=\s>])/.test(descriptor.template?.content ?? '') &&
          !/\bvTip\b/.test(descriptor.scriptSetup?.content ?? '')
      })
      .map(([path]) => path.replace(/^(\.\.\/)+/, 'src/'))
    expect(missing).toEqual([])
  })
})
