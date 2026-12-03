/**
 * The accounts table's column widths: each column has a fixed width in two sizes, [compact, roomy]; the name column
 * takes what is left, between NAME_MIN and NAME_MAX. Round 10 sized every column again for the console's larger type
 * (13px values, 12px labels) from the widths measured in the real fonts (Geist, PingFang), with 10px of padding on
 * each side of a cell (the groups 8px, the rate columns 8px and 6px, the paper's edges 20px and 16px):
 *
 * - Status 122 (round 17; 118 before): "● 临时不可调度" (92px) and "23h 59m 后恢复" (97px), and the stream-only note's two
 *   lines, "仅流式 · 自动学习" (96px) and "剩余 45 分钟 清除" (102px; English "Stream only, auto" 98px), in 102px.
 * - Scheduling 84: the 28px switch over "优先级 100" (62px at 12px) in 64px; 64 when the priority column is shown and
 *   the switch is alone (its header "调度" and the sort arrow, 44px).
 * - Groups 174: three 50px pills, 4px apart (158px), a row; at most three rows, the rest folded into "+N".
 * - Recent 96: first token, errors and cache on three lines (round 12, v0.7.0's layout), each its short name and the
 *   value right-aligned in at least 38px ("首字 59.9s", "报错 100%", "首字 超时"; English "First T/O"): 24px (26px
 *   English) + 10px + 38px in 76px.
 * - IQ 148 (round 17, the words without their capsules; 160 before): the 28px switch, 8px, and "Degraded Astra" (89px;
 *   "检测中 Astra" 70px) in 128px.
 * - Capacity 136 (round 17; 124 before): centred, the concurrency's "125/125/12" (73px) over its 64px bar, then a line
 *   per other limit, "Total $276.43/$500" (114px; "总额 $276.43/$500" 111px) in 116px.
 * - Today 208 (round 17; 168 before): two lines of two named values, "Token 80.8M" (79px) · "扣费 $244.50" (83px) on a
 *   three-track grid with the 22px "·" between them, 184px in 188px; roomy 224 holds "扣费 $1,234.56" (95px). A pair too
 *   wide for its track puts its value under its name.
 * - The two rate columns are 88px compact and 96px roomy, with 8px and 6px of padding: "9.9999x" and its 18px refresh
 *   button (72px) in 74px.
 * - Priority 104: the quick editor's − value + (82px). Upstream balance 104: "-$1,234.56" (66px) in its 80px trigger.
 * - Last used 92: "12 个月前" (59px).
 * - Actions 84: the pencil and "⋯" (30px each, 2px apart) inside 4px and 16px of padding.
 *
 * Compact, the nine default columns besides the name took 964px, the table at least 1112px with the name column: the
 * 1158px paper at 1440 with the navigation open held them with 194px for the name, the page scrolling and nothing
 * sideways. Round 17: 968px and 1116px (the IQ column's 12px went to the capacity's, 4px more to the status), 190px for
 * the name at 1440. The owner's thirteen columns take 1604px with the name, which the 1638px paper at 1920 holds. Roomy
 * they take more: from `sum(roomy) + NAME_MAX` (1278px for the defaults) the table switches to the roomy widths.
 *
 * Room left over (round 12): every column keeps its own width, which is its widest content's; the name column takes
 * what is left up to NAME_MAX, and anything past that goes to the actions column, whose buttons sit at its right edge,
 * so the values stay together and the blank lies once at the end of the row, before the row's buttons. Round 10 had
 * shared it between the content columns, which left blank columns between status and scheduling and between IQ and
 * capacity at 1920 (their content keeps to the left). One flexible column beside fixed ones is how rc-table fills a
 * table (the columns without a width take the rest, src/hooks/useColumns/useWidthColumns.tsx:29-64) and Primer's
 * DataTable sizes a column given a width ("will be exactly that width and will not grow or shrink", column.ts:66).
 *
 * Phones and touch (mobile list plan): below 768px the name column is the frozen identity column at
 * clamp(120px, 36vw, 160px) (CSS, --table-identity-width), so the table's minimum is `columns` plus that width, and the
 * actions column holds only "⋯" in 44px; on a touch screen the check box column is 44px, room for its 40px hit area,
 * and from 768px the actions column 104px, room for two 40px buttons 8px apart.
 */
export const COLUMN_WIDTHS: Record<string, [number, number]> = {
  select: [36, 40], status: [122, 130], schedulable: [84, 92], groups: [174, 184], sq_recent: [96, 104], iq_check: [148, 156],
  capacity: [136, 144], upstream_billing_rate: [88, 96], today_stats: [208, 224], actions: [84, 92], id: [72, 80],
  platform_type: [168, 180], priority: [104, 112], usage: [220, 240], proxy: [160, 176], rate_multiplier: [88, 96],
  upstream_balance: [104, 120], last_used_at: [92, 100], created_at: [150, 160], expires_at: [150, 160], notes: [180, 200]
}
/** The scheduling column without the priority under its switch (the priority column is shown beside it). */
export const SCHEDULABLE_ALONE: [number, number] = [64, 72]
export const NAME_MIN = 148
export const NAME_MAX = 240
const DEFAULT_WIDTH = 120

export interface AccountColumnLayout {
  roomy: boolean
  /** The table's minimum width: the columns' widths and NAME_MIN; narrower containers scroll sideways. */
  min: number
  /** The columns' widths without the name column (a phone adds its identity width in CSS). */
  columns: number
  /** Each column's width (the name column's excluded); the actions column's includes the room past NAME_MAX. */
  widths: Record<string, number>
  /** The room past NAME_MAX, at the end of the row (in the actions column; 0 when the name column is below its cap). */
  tail: number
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
  // Exactly NAME_MAX left for the name column: the table has no side borders, and the auto column takes any rounding.
  // Without an actions column (none today) the name column, the auto one, takes the rest itself; so it does with only
  // "⋯" in the row (a phone, or touch below 1024px), whose frozen 44px column holds it in its middle.
  const tail = keys.includes('actions') && !device.phone ? Math.max(0, tableWidth - sum(size) - NAME_MAX) : 0
  return {
    roomy,
    min: sum(size) + NAME_MIN,
    columns: sum(size),
    widths: Object.fromEntries(keys.map((key) => [key, width(key, size) + (key === 'actions' ? tail : 0)])),
    tail
  }
}
