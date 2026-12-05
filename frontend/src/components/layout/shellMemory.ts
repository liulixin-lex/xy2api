import { computed, shallowRef, type ComputedRef } from 'vue'
import { getAPIBaseURL } from '@/api/url'

/**
 * Round 20 (review p2 §3.2, option 甲): the shell's last answers, per signed-in user, in this browser.
 *
 * Two parts of the shell wait for a request before they show: the top bar's subscription badge (it pushed the tools
 * 65px aside) and the sidebar's batch-image entry (it pushed the entries under it 38px down). Each remembers what it
 * last drew for this user; the next visit draws that at once, and the live answer changes it only when it differs. The
 * same person's answers rarely change, so nothing moves. Nothing is remembered on a first visit to a browser, for another
 * user, or without storage: those draw as before.
 *
 * Keyed by user id and site (the base path and API base: two sites served from one origin share its storage). At most
 * MAX_USERS entries, the oldest dropped. Every read and write is guarded: storage that is missing, full or refused
 * reads as nothing remembered.
 */

/** A subscription dot's colour (SubscriptionProgressMini): unlimited or under 70%, from 70%, from 90%. */
export type DotTone = 'ok' | 'warn' | 'err'

/** The top bar's badge as last drawn: its dots (at most three) and the count beside them. */
export interface SubscriptionBadgeMemo {
  count: number
  tones: DotTone[]
}

export interface ShellAnswers {
  /** The subscription badge; null: no active subscription (no badge) */
  sub?: SubscriptionBadgeMemo | null
  /** The sidebar's batch-image entry */
  batch?: boolean
}

interface Entry extends ShellAnswers {
  /** When it was last written (the oldest goes first) */
  t: number
}

export const SHELL_ANSWERS_KEY = 'xy2api:shell-answers:v1'
const MAX_USERS = 8
const TONES: readonly DotTone[] = ['ok', 'warn', 'err']

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage ?? null
  } catch {
    return null
  }
}

function site(): string {
  return `${import.meta.env.BASE_URL || '/'}|${getAPIBaseURL()}`
}

/** One user's key within the stored map */
function keyOf(userId: number | string): string {
  return `${site()}#${userId}`
}

function validSub(value: unknown): SubscriptionBadgeMemo | null | undefined {
  if (value === null) return null
  if (!value || typeof value !== 'object') return undefined
  const { count, tones } = value as { count?: unknown; tones?: unknown }
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 9999) return undefined
  if (!Array.isArray(tones) || tones.length !== Math.min(count, 3)) return undefined
  if (!tones.every((tone) => TONES.includes(tone as DotTone))) return undefined
  return { count, tones: tones as DotTone[] }
}

function validEntry(value: unknown): Entry | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const entry: Entry = { t: typeof raw.t === 'number' ? raw.t : 0 }
  const sub = validSub(raw.sub)
  if (sub !== undefined) entry.sub = sub
  if (typeof raw.batch === 'boolean') entry.batch = raw.batch
  return entry
}

function readAll(): Record<string, Entry> {
  const store = storage()
  if (!store) return {}
  try {
    const parsed: unknown = JSON.parse(store.getItem(SHELL_ANSWERS_KEY) || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, Entry> = {}
    for (const [key, value] of Object.entries(parsed)) {
      const entry = validEntry(value)
      if (entry) out[key] = entry
    }
    return out
  } catch {
    return {}
  }
}

/** The stored map, read once per page load; writes keep it and the storage in step (and bump `version`). */
let cache: Record<string, Entry> | null = null
const version = shallowRef(0)
const all = () => (cache ??= readAll())

/** The answers remembered for a user, or null (none: a first visit, another user, no storage). */
export function recallShellAnswers(userId: number | string | null | undefined): ShellAnswers | null {
  if (userId == null) return null
  const entry = all()[keyOf(userId)]
  if (!entry) return null
  const { t: _t, ...answers } = entry
  return answers
}

/** Remember a user's latest answers (only the parts given). Writes nothing when they are what is remembered. */
export function rememberShellAnswers(userId: number | string | null | undefined, patch: ShellAnswers): void {
  if (userId == null) return
  const key = keyOf(userId)
  const map = all()
  const prev = map[key]
  const next: Entry = { ...prev, ...patch, t: Date.now() }
  const same =
    !!prev &&
    (!('sub' in patch) || JSON.stringify(prev.sub) === JSON.stringify(patch.sub)) &&
    (!('batch' in patch) || prev.batch === patch.batch)
  if (same) return
  const updated: Record<string, Entry> = { ...map, [key]: next }
  const keys = Object.keys(updated)
  if (keys.length > MAX_USERS) {
    keys.sort((a, b) => updated[a].t - updated[b].t)
    for (const old of keys.slice(0, keys.length - MAX_USERS)) delete updated[old]
  }
  cache = updated
  version.value++
  const store = storage()
  if (!store) return
  try {
    store.setItem(SHELL_ANSWERS_KEY, JSON.stringify(updated))
  } catch {
    // full or refused: this page load still has them (cache), the next one draws as before
  }
}

/** The signed-in user's remembered answers (null while signed out, or when none are remembered). */
export function useShellAnswers(userId: () => number | string | null | undefined): ComputedRef<ShellAnswers | null> {
  return computed(() => {
    void version.value
    return recallShellAnswers(userId())
  })
}

/** Tests: forget the page load's copy (the next read goes to storage again). */
export function resetShellAnswersCache(): void {
  cache = null
  version.value++
}
