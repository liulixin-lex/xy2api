/**
 * The accounts table's groups column (spec 4.3): which pills a row shows, their text, and each pill's dot.
 */
import type { BackendAccountSummary } from '@/api/admin/schedQualityTypes'

/** A pill's dot, in the spec's order of precedence. `none`: no quality data (not an OpenAI account): no dot. */
export type GroupDotState = 'stopped' | 'exempt' | 'back' | 'trial' | 'unknown' | 'ok'

/** What the dot derivation reads from the account's quality summary. */
export type AccountQualityView = Pick<BackendAccountSummary, 'group_status' | 'stop' | 'rear' | 'trial' | 'exemptions'>

const STATUS_DOTS = { rear: 'back', trial: 'trial', pass: 'ok', unknown: 'unknown' } as const

/**
 * The dot for one group, first match wins (H.11):
 * 1 stopped: the whole account takes no part in scheduling (`stop` set);
 * 2 exempt: an exemption for this group or for every group (group_id 0);
 * 3 the backend's identity of the group (`group_status`): rear → back, trial, pass → ok, unknown; a group the summary
 *   does not name has no data, which is unknown.
 */
export function groupDotState(quality: AccountQualityView, groupId: number): GroupDotState {
  if (quality.stop) return 'stopped'
  if (quality.exemptions.some((exemption) => exemption.group_id === groupId || exemption.group_id === 0)) return 'exempt'
  const status = quality.group_status?.[String(groupId)]
  return status && status in STATUS_DOTS ? STATUS_DOTS[status] : 'unknown'
}

const SEVERITY: Record<GroupDotState, number> = { ok: 1, exempt: 2, unknown: 3, trial: 4, back: 5, stopped: 6 }

/** The worst of several dots (the "+N" pill shows the worst of the groups folded into it). */
export function worstDotState(states: GroupDotState[]): GroupDotState | null {
  return states.reduce<GroupDotState | null>((worst, state) => (worst === null || SEVERITY[state] > SEVERITY[worst] ? state : worst), null)
}

/**
 * Round 18 (G4, G5): a pill is as wide as its text — a real alias in the pill's 50px, a group without one its whole
 * name (until round 18 every pill was 50px, nine at most in a 3×3 grid, and a name was cut to its first two
 * characters or three letters: "Gem").
 * The pills flow in rows inside the groups column's cap, two rows at most; what does not fit is "+N" at the end of the
 * last row (its tip lists every folded group). The widths are worked out from the text, on the generous side, so the
 * browser never needs a row more than this packing: a pill's padding and dot zone, a wide character at the 13px type,
 * any other at the latin pills' 12px (all-ASCII text) or the 13px one, at its widest usual advance.
 */
export const PILL_MIN = 50
const PILL_GAP = 4
/** The dot's zone at the pill's left, the text's 6px on its right; without a dot 6px each side. */
const DOT_ZONE = 14
const PILL_PAD = 12
const TEXT_PAD_RIGHT = 6
const WIDE_CHAR = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u

/** A pill's width (px) for its text, with a dot zone or without. */
export function pillWidth(text: string, dot: boolean): number {
  const latin = text.length > 0 && Array.from(text).every((char) => char.charCodeAt(0) < 0x80)
  const narrow = latin ? 12 * 0.62 : 13 * 0.62
  let width = 0
  for (const char of text) width += WIDE_CHAR.test(char) ? 13 : char === ' ' ? 4 : narrow
  return Math.max(PILL_MIN, Math.ceil(width) + (dot ? DOT_ZONE + TEXT_PAD_RIGHT : PILL_PAD))
}

/**
 * The pills that show and the ones "+N" folds: pills placed in order, a row as long as fits in `cap` px, at most `rows`
 * rows; when some do not fit, the last row keeps room for "+N" (as wide as a pill with a dot).
 */
export function packPills<T>(items: T[], widthOf: (item: T) => number, cap: number, rows = 2): { shown: T[]; rest: T[] } {
  const place = (list: T[], reserve: number) => {
    let row = 1
    let used = 0
    let count = 0
    for (const item of list) {
      const width = Math.min(widthOf(item), cap)
      const next = used ? used + PILL_GAP + width : width
      const room = row === rows ? cap - reserve : cap
      if (next <= room) {
        used = next
      } else if (row < rows && width <= (row + 1 === rows ? cap - reserve : cap)) {
        row++
        used = width
      } else {
        break
      }
      count++
    }
    return count
  }
  if (place(items, 0) === items.length) return { shown: items, rest: [] }
  const shown = place(items, PILL_GAP + PILL_MIN)
  return { shown: items.slice(0, shown), rest: items.slice(shown) }
}

/** Groups in the order of the groups page (sort_order, then id): a pill keeps its place whatever its state. */
export function orderGroups<T extends { id: number; sort_order?: number | null }>(groups: T[]): T[] {
  return [...groups].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id)
}

