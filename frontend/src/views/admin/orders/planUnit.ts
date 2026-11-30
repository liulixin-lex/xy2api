/**
 * A plan's validity unit as the admin form names it (days / weeks / months). The database default and older plans
 * store the singular ("day"), and the billing (psComputeValidityDays) reads week/weeks as ×7, month/months as ×30 and
 * anything else as days; the list, the drawer and the edit form read it the same way instead of showing a raw key.
 */
export type PlanUnit = 'days' | 'weeks' | 'months'

export function planUnit(unit: string | null | undefined): PlanUnit {
  const base = String(unit || '').trim().toLowerCase().replace(/s$/, '')
  return base === 'week' ? 'weeks' : base === 'month' ? 'months' : 'days'
}
