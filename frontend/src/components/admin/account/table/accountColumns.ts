/**
 * The accounts table's column widths (prototype accounts, batch 2C): each column has a fixed width in two sizes,
 * [compact, roomy]; the name column takes what is left, between NAME_MIN and NAME_MAX.
 *
 * Compact, the nine default columns besides the name take 968px, the table at least 1144px with the name column. At
 * 1440 with the navigation open the paper is 1158px wide (measured), so the whole page scrolls and nothing scrolls
 * sideways; at 1366 the table keeps its bounded region and scrolls, the name and actions frozen. Roomy, they take
 * 1100px: from 1332px (1100 + NAME_MAX) the table switches to the roomy widths, which 1920 reaches with the navigation
 * open or folded. Cells have 12px of padding on each side, 20px at the paper's edges (the check box's left, the
 * actions' right).
 *
 * - Status 116: "● 临时不可调度" (81px) and "23h 59m 后恢复" (90px) in 92px.
 * - Scheduling 76: the 28px switch over "优先级 100" (52px at 11px) in 52px.
 * - Recent 100: "首字 0.84s" (label 22 + gap 10 + value 38) in 76px.
 * - IQ 172: the 28px switch, 8px, and a pill "● 检测中 · Astra" (about 110px) in 148px; the full name is in its tip.
 * - Capacity 160: name 22 + value ("$12.34/$100" at most 70px) + a bar of at least 24px, 8px apart, in 136px.
 * - The two rate columns are 88px compact and 96px roomy, with 8px and 6px of padding: "9.9999x" and its 18px refresh
 *   button (72px) in 74px.
 * - Actions 88: the pencil and "⋯" (30px each, 2px apart) inside 4px and 20px of padding.
 *
 * In either size, once the name column has reached NAME_MAX the room left over is shared evenly between the content
 * columns only: the check box, the scheduling switch, capacity, the two rate columns and the actions keep their width.
 *
 * Phones and touch (mobile list plan): below 768px the name column is the frozen identity column at
 * clamp(120px, 36vw, 160px) (CSS, --table-identity-width), so the table's minimum is `columns` plus that width, and the
 * actions column holds only "⋯" in 44px; on a touch screen the check box column is 44px, room for its 40px hit area,
 * and from 768px the actions column 104px, room for two 40px buttons 8px apart.
 */
export const COLUMN_WIDTHS: Record<string, [number, number]> = {
  select: [40, 44], status: [116, 136], schedulable: [76, 84], groups: [128, 168], sq_recent: [100, 116], iq_check: [172, 184],
  capacity: [160, 176], upstream_billing_rate: [88, 96], today_stats: [152, 168], actions: [88, 96], id: [80, 88],
  platform_type: [168, 180], priority: [112, 120], usage: [220, 240], proxy: [160, 176], rate_multiplier: [88, 96],
  upstream_balance: [140, 152], last_used_at: [120, 132], created_at: [150, 160], expires_at: [150, 160], notes: [180, 200]
}
export const NAME_MIN = 176
export const NAME_MAX = 232
/** Columns that keep their own width on a wide table (12.5; capacity 11-21). */
const FIXED = new Set(['select', 'schedulable', 'capacity', 'upstream_billing_rate', 'rate_multiplier', 'actions'])
const DEFAULT_WIDTH = 120

export interface AccountColumnLayout {
  roomy: boolean
  /** The table's minimum width: the columns' widths and NAME_MIN; narrower containers scroll sideways. */
  min: number
  /** The columns' widths without the name column (a phone adds its identity width in CSS). */
  columns: number
  /** Each column's width (the name column's excluded), its share of the room left over included. */
  widths: Record<string, number>
}

export const PHONE_ACTIONS_WIDTH = 44
export const TOUCH_SELECT_WIDTH = 44
/** Touch from 768px: edit and "⋯" at 40px, 8px apart, inside the column's 4px and 12px of padding. */
export const TOUCH_ACTIONS_WIDTH = 104

/** The widths of the columns `keys` (the name column left out) in a scroll container `tableWidth` wide. */
export function accountColumnLayout(keys: string[], tableWidth: number, device: { phone?: boolean; touch?: boolean } = {}): AccountColumnLayout {
  const width = (key: string, size: 0 | 1) => {
    if (key === 'actions' && device.phone) return PHONE_ACTIONS_WIDTH
    if (key === 'actions' && device.touch) return Math.max(TOUCH_ACTIONS_WIDTH, COLUMN_WIDTHS.actions[size])
    if (key === 'select' && device.touch) return Math.max(TOUCH_SELECT_WIDTH, COLUMN_WIDTHS.select[size])
    return COLUMN_WIDTHS[key]?.[size] ?? DEFAULT_WIDTH
  }
  const sum = (size: 0 | 1) => keys.reduce((total, key) => total + width(key, size), 0)
  const roomy = tableWidth >= sum(1) + NAME_MAX
  const size = roomy ? 1 : 0
  const sharers = keys.filter((key) => !FIXED.has(key)).length
  // Exactly NAME_MAX left for the name column: the table has no side borders, and the auto column takes any rounding.
  const share = sharers ? Math.max(0, (tableWidth - sum(size) - NAME_MAX) / sharers) : 0
  return {
    roomy,
    min: sum(size) + NAME_MIN,
    columns: sum(size),
    widths: Object.fromEntries(keys.map((key) => [key, width(key, size) + (FIXED.has(key) ? 0 : share)]))
  }
}
