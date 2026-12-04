import { getCurrentInstance, watch } from 'vue'
import type { LocationQuery, Router } from 'vue-router'

/**
 * Round 18 fix (deep links): a filter a link can set (?user_id=, ?account_id=, the user page's ?model=) keeps the URL
 * in step when it changes on the page — a header picker, a chip, a cell's "only this one", the filter bar — so a reload
 * shows what is set now, not what the link once said. The param is replaced (a cleared filter removes it); every other
 * param stays as it is. History is replaced, not pushed (a filter is not a page to go back to).
 *
 * The router is the app's own ($router), read lazily: a page mounted without one (tests) simply keeps its URL.
 */
export type QueryValue = string | number | null | undefined

/** The next query: `values` written over `current` (an empty value removes its key); null when nothing changes. */
export function nextQuery(current: LocationQuery, values: Record<string, QueryValue>): LocationQuery | null {
  const next: LocationQuery = { ...current }
  let changed = false
  for (const [key, value] of Object.entries(values)) {
    const text = value == null || value === '' ? undefined : String(value)
    const now = current[key]
    const nowText = Array.isArray(now) ? (now[0] ?? undefined) : (now ?? undefined)
    if (text === nowText && !Array.isArray(now)) continue
    if (text === undefined) delete next[key]
    else next[key] = text
    changed = true
  }
  return changed ? next : null
}

export function useQuerySync(values: () => Record<string, QueryValue>): void {
  const router = getCurrentInstance()?.appContext.config.globalProperties.$router as Router | undefined
  watch(
    values,
    (now) => {
      if (!router?.currentRoute) return
      const current = router.currentRoute.value
      const query = nextQuery(current.query, now)
      if (query) void router.replace({ query, hash: current.hash }).catch(() => undefined)
    },
    { flush: 'post' }
  )
}
