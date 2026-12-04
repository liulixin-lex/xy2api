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
