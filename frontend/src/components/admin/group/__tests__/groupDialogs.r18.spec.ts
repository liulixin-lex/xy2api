import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8')

// Round 18 (inventory /admin/groups dialogs, G1, G3, G4).
describe('groups dialogs (round 18)', () => {
  it.each([['../GroupRPMOverridesModal.vue', 'rpmOverride'], ['../GroupRateMultipliersModal.vue', 'rateMultiplier']])(
    '%s: the editable figure is right-aligned, header and field; notes never break inside a word',
    (file, key) => {
      const source = read(file)
      expect(source).toMatch(new RegExp(`<th class="py-2 pl-3 pr-\\[21px\\] text-right[^"]*"[^>]*>\\{\\{ t\\('admin\\.groups\\.columns\\.${key}'\\) \\}\\}</th>`))
      expect(source).toMatch(/class="hide-spinner w-20 [^"]*text-right[^"]*tabular-nums/)
      expect(source).not.toMatch(/text-center text-sm font-medium/)
      expect(source).not.toMatch(/wrap-anywhere/)
    }
  )

  it('the final rate is right-aligned under a right-aligned header', () => {
    const source = read('../GroupRateMultipliersModal.vue')
    expect(source).toMatch(/<th v-if="showFinalRate" class="px-3 py-2 text-right/)
    expect(source).toMatch(/<td v-if="showFinalRate" class="whitespace-nowrap px-3 py-2 text-right tabular-nums/)
  })

  it('composite routes: a field a column, the priority right-aligned', () => {
    const view = read('../../../../views/admin/GroupsView.vue')
    const table = view.slice(view.indexOf('data-test="composite-routes-table"'), view.indexOf('</table>', view.indexOf('data-test="composite-routes-table"')))
    const heads = [...table.matchAll(/t\("admin\.groups\.(?:compositeRoutes|columns)\.(\w+)"\)/g)].slice(0, 8).map((m) => m[1])
    expect(heads).toEqual(['publicModel', 'matchType', 'enabled', 'targetPlatform', 'upstreamModel', 'endpoint', 'priority', 'actions'])
    expect(table).toMatch(/<th class="px-3 py-2 text-right">\{\{ t\("admin\.groups\.compositeRoutes\.priority"\) \}\}<\/th>/)
    expect(table).toMatch(/<td class="px-3 py-2 text-right tabular-nums[^"]*">\{\{ route\.priority \}\}<\/td>/)
    expect(table).not.toMatch(/wrap-anywhere/)
  })

  it('the group drawer prints a real alias only (no name twice)', () => {
    expect(read('../drawer/GroupDrawer.vue')).toMatch(/<GroupAliasPill v-if="group && hasGroupAlias\(group\)"/)
  })
})

describe('user platform quota dialog (round 18)', () => {
  it('a window a column: the field and its use under it, right-aligned under a right-aligned header; no strung-together uses', () => {
    const source = read('../../user/UserPlatformQuotaModal.vue')
    expect(source).toMatch(/<DataTable[\s\S]*?:columns="quotaColumns"/)
    expect(source).toMatch(/QUOTA_WINDOWS\.map\(w => \(\{[^}]*\$\{w\}[^\n]*align: 'right'/)
    expect(source).toMatch(/class="input w-24 text-right tabular-nums"/)
    expect(source).toMatch(/admin\.users\.platformQuota\.usedLine/)
    expect(source).not.toMatch(/formatUsage\(row\.daily_usage_usd\) \}\} \/ \{\{/)
    expect(source).toMatch(/inline-flex w-5 flex-none justify-center/)
  })
})
