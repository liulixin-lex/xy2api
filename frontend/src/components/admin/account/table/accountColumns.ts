/**
 * The accounts table's column widths: each column has a fixed width in two sizes, [compact, roomy]; the name column
 * takes what is left, between NAME_MIN and NAME_MAX. Round 10 sized every column again for the console's larger type
 * (13px values, 12px labels) from the widths measured in the real fonts (Geist, PingFang), with 10px of padding on
 * each side of a cell (the groups 8px, the rate columns 8px and 6px, the paper's edges 20px and 16px):
 *
 * - Status 118: "● 临时不可调度" (92px) and "23h 59m 后恢复" (97px) in 98px.
 * - Scheduling 84: the 28px switch over "优先级 100" (62px at 12px) in 64px; 64 when the priority column is shown and
 *   the switch is alone (its header "调度" and the sort arrow, 44px).
 * - Groups 174: three 50px pills, 4px apart (158px), a row; at most three rows, the rest folded into "+N".
 * - Recent 134: first token, errors and cache on one line, 34px each ("0.84s", "100%"), 6px apart, under their names
 *   in the header (114px).
 * - IQ 160: the 28px switch, 8px, and a pill "● 检测中 Astra" (about 104px) in 140px.
 * - Capacity 124: "5h $12.34/$100" (100px) or the concurrency's "125/125" and its bar, in 104px.
 * - Today 168: two lines of two values ("12,345" "1.23B" / "$1,234.56" "$1,234.56"), 69px each, under their names in a
 *   two-line header (148px).
 * - The two rate columns are 88px compact and 96px roomy, with 8px and 6px of padding: "9.9999x" and its 18px refresh
 *   button (72px) in 74px.
 * - Priority 104: the quick editor's − value + (82px). Upstream balance 104: "-$1,234.56" (66px) in its 80px trigger.
 * - Last used 92: "12 个月前" (59px).
 * - Actions 84: the pencil and "⋯" (30px each, 2px apart) inside 4px and 16px of padding.
 *
 * Compact, the nine default columns besides the name take 1002px, the table at least 1150px with the name column: the
 * 1158px paper at 1440 with the navigation open holds them, the page scrolling and nothing sideways. The owner's
 * thirteen columns take 1598px with the name, which the 1638px paper at 1920 holds. Roomy they take more: from
 * `sum(roomy) + NAME_MAX` the table switches to the roomy widths.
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
  select: [36, 40], status: [118, 128], schedulable: [84, 92], groups: [174, 184], sq_recent: [134, 144], iq_check: [160, 172],
  capacity: [124, 140], upstream_billing_rate: [88, 96], today_stats: [168, 180], actions: [84, 92], id: [72, 80],
  platform_type: [168, 180], priority: [104, 112], usage: [220, 240], proxy: [160, 176], rate_multiplier: [88, 96],
  upstream_balance: [104, 120], last_used_at: [92, 100], created_at: [150, 160], expires_at: [150, 160], notes: [180, 200]
}
/** The scheduling column without the priority under its switch (the priority column is shown beside it). */
export const SCHEDULABLE_ALONE: [number, number] = [64, 72]
export const NAME_MIN = 148
export const NAME_MAX = 240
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
  // The priority column shown: the scheduling switch has no priority under it (round 10, one place per value).
  const alone = keys.includes('priority')
  const width = (key: string, size: 0 | 1) => {
    if (key === 'actions' && device.phone) return PHONE_ACTIONS_WIDTH
    if (key === 'actions' && device.touch) return Math.max(TOUCH_ACTIONS_WIDTH, COLUMN_WIDTHS.actions[size])
    if (key === 'select' && device.touch) return Math.max(TOUCH_SELECT_WIDTH, COLUMN_WIDTHS.select[size])
    if (key === 'schedulable' && alone) return SCHEDULABLE_ALONE[size]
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
