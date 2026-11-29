/** The group drawer's tabs. */
export type GroupDrawerTab = 'overview' | 'edit'

/** A group's costs (the usage summary) and live capacity (the capacity summary), as the drawer reads them. */
export interface GroupDrawerUsage {
  today_cost: number
  yesterday_cost: number
  total_cost: number
}
export interface GroupDrawerCapacity {
  concurrency_used: number
  concurrency_max: number
  sessions_used: number
  sessions_max: number
  rpm_used: number
  rpm_max: number
}

/** "used / max", or "used" alone when there is no limit (0). */
export const usedOfMax = (used: number, max: number) => (max > 0 ? `${used.toLocaleString()} / ${max.toLocaleString()}` : used.toLocaleString())
