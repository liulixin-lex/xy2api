/**
 * The accounts table's columns (round 18).
 *
 * Widths (G2, the owner's choice 乙): every column is as wide as its content, header included — DataTable's rule, the
 * same as every list of the console. The table's spare width goes first to the gaps between columns (at most 40px
 * each), then to a blank before the row's buttons; no column takes it. Until round 18 this file gave every column a
 * preset width in two sizes (table-layout: fixed), the name the rest up to 240px and the actions column everything past
 * that: a "—" sat in 96px (recent status), 88px (upstream rate) or 150px (expiry), and the actions held 49px of buttons
 * in 138px at 1536, 460px at 1920.
 *
 * Three columns have a cap (Column.wrap): the status (STATUS_WRAP), and two that wrap, only at their natural points:
 * - the name, at "-", "_", ".", "/" and spaces (BreakText), inside NAME_WRAP: about 20 characters of a name a line,
 *   two lines at most for the names the console sees;
 * - the groups, whole pills (an alias, or a group's whole name without one), inside GROUPS_WRAP: two rows of pills at
 *   most, the rest folded into "+N" (AccountGroupPills).
 *
 * One field a column (G1): the platform and the type are default columns (until round 18 the name's second line, and an
 * optional "platform / type" column again); what that optional column added — the plan (or an Antigravity account's
 * tier), the privacy setting, the plan's end, OpenAI's compact support — and the learned stream-only limit of the status
 * cell and the proxy's expiry are optional columns of their own.
 */

/** The name column's cap (px, its padding not included): "claude-max-01 (team@)" (152px) on one line. */
export const NAME_WRAP = 160
/**
 * The status column's cap (px): the status and its reason, two lines at most — a reason ("23h 59m 后恢复", an error's
 * message) shows whole on the second line when it fits the cap, else only in the status's tip (AccountStatusCell folds
 * it whole, never cut).
 */
export const STATUS_WRAP = 150
/** The groups column's cap (px): two rows of pills fit in it as AccountGroupPills packs them (GROUP_PILLS_WIDTH). */
export const GROUPS_WRAP = 180

/** Version 18 split platform and type. Version 19 adds the optional auto-pause column. */
export const ACCOUNT_COLUMN_VERSION = '19'
/** Round 18's new optional columns: hidden in a set saved before (a user who never saw them never chose them). */
export const ROUND18_OPTIONAL_COLUMNS = ['plan', 'privacy', 'plan_expires', 'compact', 'capability', 'proxy_expires', 'auto_pause_on_expired'] as const
/** The column round 18 split ("platform / type"), and its default parts. */
export const SPLIT_COLUMN = 'platform_type'
export const SPLIT_PARTS = ['platform', 'type'] as const

/**
 * A hidden set saved before round 18, to round 18's columns. The user's choices stay: every column they showed or hid
 * keeps that. The platform and the type show: whatever the user chose for the optional "platform / type" column, both
 * were always on screen, on the name's second line (a shown "platform / type" column shows as its two default parts).
 * The new optional columns are hidden. Returns whether the set changed.
 */
export function migrateAccountHiddenColumns(hidden: Set<string>, version = 0): boolean {
  if (version >= Number(ACCOUNT_COLUMN_VERSION)) return false
  if (version >= 18) {
    const alreadyHidden = hidden.has('auto_pause_on_expired')
    hidden.add('auto_pause_on_expired')
    return !alreadyHidden
  }
  const before = [...hidden].sort().join()
  hidden.delete(SPLIT_COLUMN)
  for (const key of SPLIT_PARTS) hidden.delete(key)
  for (const key of ROUND18_OPTIONAL_COLUMNS) hidden.add(key)
  return [...hidden].sort().join() !== before
}

/** The subset of Storage the order migration reads and writes. */
type KeyStore = Pick<Storage, 'getItem' | 'setItem'>

/**
 * A saved column order from before round 18: where the user had put a shown "platform / type" column, the platform and
 * the type take its place; a hidden one's place meant nothing, so the two take their default place (first, after the
 * name) and the old key goes. An order without the old key is left as it is. Returns whether it changed.
 */
export function migrateAccountColumnOrder(store: KeyStore, orderKey: string, hiddenKey: string): boolean {
  let order: unknown
  try {
    order = JSON.parse(store.getItem(orderKey) || '[]')
  } catch {
    return false
  }
  if (!Array.isArray(order) || !order.includes(SPLIT_COLUMN)) return false
  let hidden: unknown = null
  try {
    hidden = JSON.parse(store.getItem(hiddenKey) || 'null')
  } catch {
    hidden = null
  }
  // Nothing saved for the columns: the old default hid the column.
  const shown = Array.isArray(hidden) && !hidden.includes(SPLIT_COLUMN)
  const parts: readonly unknown[] = SPLIT_PARTS
  const next = order.flatMap((key: unknown) => (key === SPLIT_COLUMN ? (shown ? [...SPLIT_PARTS] : []) : parts.includes(key) ? [] : [key]))
  store.setItem(orderKey, JSON.stringify(next))
  return true
}
