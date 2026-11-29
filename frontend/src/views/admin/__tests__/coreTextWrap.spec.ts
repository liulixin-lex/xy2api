import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * Review item 23: the four core pages (dashboard, ops, accounts, usage) and the components they open never break
 * latin words letter by letter. Model names, endpoints, request IDs and emails wrap where the text allows and anywhere
 * only when nothing else fits (`wrap-anywhere`). The scan reads every file in scope whole, not a diff.
 */
const src = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const SCOPE = [
  'views/admin/DashboardView.vue',
  'views/admin/UsageView.vue',
  'views/admin/AccountsView.vue',
  'views/admin/ops',
  'components/admin/dashboard',
  'components/admin/insight',
  'components/admin/usage',
  'components/admin/account',
  'components/admin/resilience',
  'components/account',
  'components/viz'
]
function files(path: string): string[] {
  const abs = join(src, path)
  if (statSync(abs).isFile()) return [abs]
  return readdirSync(abs).flatMap((name) => (name === '__tests__' || name === '__demo__' ? [] : files(join(path, name))))
}
const sources = SCOPE.flatMap(files).filter((f) => /\.(vue|ts|css)$/.test(f))

describe('core pages text wrapping', () => {
  it('reads the scope', () => {
    expect(sources.length).toBeGreaterThan(100)
  })
  it('uses no break-all anywhere in the four pages and the components they open', () => {
    const hits = sources.flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .flatMap((line, i) => (/(?<![\w-])break-all(?![\w-])|word-break:\s*break-all/.test(line) ? [`${relative(src, f)}:${i + 1}`] : []))
    )
    expect(hits).toEqual([])
  })
})
