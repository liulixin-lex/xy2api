import type { UsageLog } from '@/types'

/*
 * Round 18 (owner decision 1, 「表头筛选 + 点选下钻」): a list column whose filter exists carries a funnel in its header that
 * opens a small picker under the header cell (UsageHeadFilter.vue); a few identity cells offer "only this one" on hover
 * or focus (UsageTable.vue). The page owns the filters: it hands the table one spec per filterable column and hears the
 * picks.
 */

/** One choice in a header picker. */
export interface HeadFilterOption {
  value: string | number | boolean
  label: string
  /** A quiet second track on the right (an id such as "#12"), shown once. */
  hint?: string
  /** A state word after the label (a deleted user). */
  mark?: string
}

/** A filterable column's picker. */
export interface HeadFilterSpec {
  /** The filter is set: the funnel shows the accent, "clear" is offered. */
  active: boolean
  /** The value set now (its option is marked in the list). */
  value?: unknown
  /** The text of what is set now, for the funnel's name ("Filter: …"). */
  activeText?: string
  /** Fixed options, narrowed by what is typed. */
  options?: HeadFilterOption[]
  /** Or a search: the options matching what is typed (asked again as the text changes). */
  search?: (query: string) => Promise<HeadFilterOption[]>
  /** The search box's placeholder. */
  placeholder?: string
}

/** The click-to-filter cells (只看此用户 …): which value each kind filters on now, and whether the page offers it. */
export type CellPickKind = 'user' | 'api_key' | 'account' | 'model' | 'group'
export type CellPicks = Partial<Record<CellPickKind, { value: unknown }>>

/** Round 19: row actions follow the primary input, including a mouse in a narrow window. */
export const HOVER_PICK_QUERY = '(hover: hover) and (pointer: fine)'

const PICK_WORDS: Record<CellPickKind, string> = {
  user: 'admin.usage.pick.user',
  api_key: 'admin.usage.pick.apiKey',
  account: 'admin.usage.pick.account',
  model: 'admin.usage.pick.model',
  group: 'admin.usage.pick.group',
}

export function isPicked(picks: CellPicks | undefined, kind: CellPickKind, value: unknown) {
  const current = picks?.[kind]?.value
  return current != null && current !== '' && current === value
}

export function pickWordKey(picks: CellPicks | undefined, kind: CellPickKind, value: unknown) {
  return isPicked(picks, kind, value) ? 'admin.usage.pick.clear' : PICK_WORDS[kind]
}

/** Only offer actions for fields the page filters and values present on this record. Group picks use the serving id. */
export function detailPickWords(picks: CellPicks | undefined, row: UsageLog | null) {
  const words: Partial<Record<CellPickKind, string>> = {}
  if (!row || !picks) return words
  const values: Record<CellPickKind, unknown> = {
    user: row.user_id, api_key: row.api_key_id, account: row.account_id,
    model: row.model, group: row.group_id ?? row.group?.id,
  }
  for (const kind of Object.keys(picks) as CellPickKind[]) {
    const value = values[kind]
    if (picks[kind] && value != null && value !== '') words[kind] = pickWordKey(picks, kind, value)
  }
  return words
}
