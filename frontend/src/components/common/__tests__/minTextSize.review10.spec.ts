/**
 * Round 10: no visible text under 12px on the user pages, the sign-in and public pages, or in the shared components
 * (chart axes excepted; see components/viz/__tests__/readoutSize.review10.spec.ts). A fixed size written in a source
 * file is the usual way small text comes back: a Tailwind arbitrary size (text-[11px]) or a CSS font-size in px
 * under 12, or an em size that is not floored with max().
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = resolve(__dirname, '../../..')
const ROOTS = [
  'views/user', 'views/auth', 'views/public', 'views/HomeView.vue', 'views/KeyUsageView.vue', 'views/ModelPlazaView.vue',
  'views/NotFoundView.vue', 'components/user', 'components/auth', 'components/common', 'components/ui', 'components/desk',
  'components/payment', 'components/keys', 'components/modelPlaza', 'components/public', 'features/support-widget',
  'features/support-tickets', 'features/mcp',
]

function files(path: string): string[] {
  const abs = join(src, path)
  if (statSync(abs).isFile()) return [abs]
  return readdirSync(abs).flatMap((name) => {
    if (name === '__tests__' || name === '__demo__') return []
    const child = join(abs, name)
    if (statSync(child).isDirectory()) return files(relative(src, child))
    return /\.(vue|css|ts)$/.test(name) ? [child] : []
  })
}

function smallSizes(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/\btext-\[(\d+(?:\.\d+)?)px\]/g)) if (Number(m[1]) < 12) out.push(m[0])
  for (const m of text.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) if (Number(m[1]) < 12) out.push(m[0])
  for (const m of text.matchAll(/font:\s*\d{3}\s+(\d+(?:\.\d+)?)px/g)) if (Number(m[1]) < 12) out.push(m[0])
  for (const m of text.matchAll(/font-size:\s*(0?\.\d+)em/g)) out.push(m[0])
  return out
}

describe('text is 12px or more on the user, sign-in and public pages and in shared components (round 10)', () => {
  const all = ROOTS.flatMap(files)

  it('scans the owned sources', () => {
    expect(all.length).toBeGreaterThan(150)
  })

  it('writes no fixed text size under 12px', () => {
    const found = all.flatMap((file) => smallSizes(readFileSync(file, 'utf8')).map((hit) => `${relative(src, file)}: ${hit}`))
    expect(found).toEqual([])
  })
})
