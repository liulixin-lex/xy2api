import { getAPIBaseURL } from '@/api/url'

/**
 * Round 21 (F5, the owner's 1707px start): the accounts table's last settled fit, per signed-in user and set of columns,
 * in this browser. Its first rows fit the page mode's box; the values that come a round trip later (today's stats,
 * balances, quality) widen it past the box, and the page mode painted those rows for 3–6 frames before the region. What
 * settled last time says where the same data goes: an overflow remembered with the paper it was seen on starts the next
 * visit in the region while the paper is not wider by that overflow; a fit remembers nothing.
 *
 * Keyed by site (base path and API base), user id and the shown columns' keys; at most MAX_ENTRIES, the oldest dropped.
 * Every read and write is guarded: storage that is missing, full or refused reads as nothing remembered. Cleared on
 * sign-out (auth's clearAuth).
 */

export const ACCOUNTS_FIT_KEY = 'xy2api:accounts-fit:v1'
const MAX_ENTRIES = 16

/**
 * An overflow that settled, as the region's anchor: the paper (the page mode's width) it was seen on, the page mode's box
 * then, and by how much its columns overflowed that box (the region goes back once the paper is wider by that much).
 */
export interface RememberedOverflow {
  paper: number
  box: number
  by: number
}

interface Entry extends RememberedOverflow {
  /** When it was last written (the oldest goes first) */
  t: number
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage ?? null
  } catch {
    return null
  }
}

const keyOf = (userId: number | string, columns: string) => `${import.meta.env.BASE_URL || '/'}|${getAPIBaseURL()}#${userId}|${columns}`

function readStored(store: Storage): Record<string, Entry> {
  try {
    const parsed: unknown = JSON.parse(store.getItem(ACCOUNTS_FIT_KEY) || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, Entry> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const { paper, box, by, t } = (value ?? {}) as Record<string, unknown>
      if (typeof paper !== 'number' || typeof box !== 'number' || typeof by !== 'number') continue
      if (!(paper > 0) || !(box > 0) || !(by >= 1) || !Number.isFinite(paper + box + by)) continue
      out[key] = { paper, box, by, t: typeof t === 'number' ? t : 0 }
    }
    return out
  } catch {
    return {}
  }
}

/** The overflow remembered for this user and these columns, or null (a fit, a first visit, no storage). */
export function recallAccountsOverflow(userId: number | string | null | undefined, columns: string): RememberedOverflow | null {
  if (userId == null) return null
  const store = storage()
  const entry = store ? readStored(store)[keyOf(userId, columns)] : undefined
  return entry ? { paper: entry.paper, box: entry.box, by: entry.by } : null
}

/** Remember how the table settled for this user and these columns: an overflow, or null for a fit (nothing kept). */
export function rememberAccountsFit(userId: number | string | null | undefined, columns: string, overflow: RememberedOverflow | null): void {
  if (userId == null) return
  const store = storage()
  if (!store) return
  const map = readStored(store)
  const key = keyOf(userId, columns)
  if (!overflow) {
    if (!(key in map)) return
    delete map[key]
  } else {
    const prev = map[key]
    if (prev && prev.paper === overflow.paper && prev.box === overflow.box && prev.by === overflow.by) return
    map[key] = { paper: overflow.paper, box: overflow.box, by: overflow.by, t: Date.now() }
    const keys = Object.keys(map)
    if (keys.length > MAX_ENTRIES) {
      keys.sort((a, b) => map[a].t - map[b].t)
      for (const old of keys.slice(0, keys.length - MAX_ENTRIES)) delete map[old]
    }
  }
  try {
    if (Object.keys(map).length) store.setItem(ACCOUNTS_FIT_KEY, JSON.stringify(map))
    else store.removeItem(ACCOUNTS_FIT_KEY)
  } catch {
    // full or refused: the next visit starts as before
  }
}

/** Sign-out: forget every remembered fit. */
export function forgetAccountsFit(): void {
  try {
    storage()?.removeItem(ACCOUNTS_FIT_KEY)
  } catch {
    // ignore storage failures
  }
}
