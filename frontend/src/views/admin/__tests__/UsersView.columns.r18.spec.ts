import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(__dirname, '../UsersView.vue'), 'utf8')
const columnsBlock = source.slice(source.indexOf('const allColumns = computed<Column[]>'), source.indexOf('// Columns that can be toggled'))
const column = (key: string) => columnsBlock.match(new RegExp(`\\{ key: '${key}',[^}]*\\}`))?.[0] ?? ''

// Round 18 (inventory /admin/users, G1, G2, G3): one field a column, no column taking the spare width, figures right-aligned.
describe('UsersView columns (round 18)', () => {
  it('splits the address, the user name and the id; the exclusive and the public groups', () => {
    expect(column('email')).toMatch(/columns\.email'\), sortable: true, wrap: 180/)
    expect(column('groups')).toMatch(/columns\.exclusiveGroups'/)
    expect(column('groups_public')).toMatch(/columns\.publicGroups'/)
    expect(columnsBlock).not.toMatch(/flex: true/)
    const hidden = source.slice(source.indexOf('const DEFAULT_HIDDEN_COLUMNS = ['), source.indexOf(']', source.indexOf('const DEFAULT_HIDDEN_COLUMNS = [')))
    expect(hidden).not.toMatch(/'id'|'username'/)
    expect(hidden).toMatch(/'groups_public'/)
  })

  it('uses the full-note popover with a two-line budget and shows the subscription rate in its capsule', () => {
    expect(source).toMatch(/<TruncatedTextPopover v-if="value" :text="value" enabled class="ud-notes line-clamp-2"/)
    expect(source.match(/<GroupBadge[^>]*>/)?.[0]).toContain('always-show-rate')
  })

  it.each(['balance', 'balance_platform_quota', 'usage', 'usage_anthropic', 'usage_openai', 'usage_gemini', 'usage_antigravity', 'concurrency', 'groups', 'groups_public', 'actions'])(
    'right-aligns the %s column, header and cells',
    (key) => expect(column(key)).toMatch(/align: 'right'/)
  )

  it('keeps the amounts on the right edge: the usage sort trigger before its label, the deposit among the actions', () => {
    expect(source).toMatch(/<span class="order-2">\{\{ column\.label \}\}<\/span>\s*<div class="usage-sort-trigger relative order-1">/)
    const balance = source.slice(source.indexOf('<template #cell-balance='), source.indexOf('</template>', source.indexOf('<template #cell-balance=')))
    expect(balance).not.toMatch(/user-deposit/)
  })
})
