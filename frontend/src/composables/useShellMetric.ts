import { onScopeDispose, readonly, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'

/**
 * The metric a page is looking at (its selected KPI tab): Token, requests, cost or cache. The shell writes it onto
 * <html data-metric>, which the backdrop's light, the glass's ambient colour and the sticky fog read (theme/), and leans
 * the light toward the selected KPI cell. Pages without metrics (accounts, ops, the rest) set nothing: the shell keeps
 * the plain sky light.
 */
export type ShellMetric = 'token' | 'request' | 'cost' | 'cache'

const ALIASES = new Map<string, ShellMetric>([
  ['token', 'token'],
  ['tokens', 'token'],
  ['request', 'request'],
  ['requests', 'request'],
  ['cost', 'cost'],
  ['actual_cost', 'cost'],
  ['money', 'cost'],
  ['cache', 'cache']
])

/** Maps a page's own id (tokens, requests, actual_cost…) to the shell's four, or null. */
export function toShellMetric(id: string | null | undefined): ShellMetric | null {
  return id ? (ALIASES.get(id) ?? null) : null
}

const current = ref<ShellMetric | null>(null)
/** Mounted claims, oldest first: the newest one with a metric wins; one without a metric claims nothing. */
const claims: Array<{ metric: ShellMetric | null }> = []

function settle() {
  let metric: ShellMetric | null = null
  for (let i = claims.length - 1; i >= 0 && !metric; i--) metric = claims[i].metric
  current.value = metric
}

/**
 * The page's selected metric, while the calling component (or effect scope) lives. Several may be mounted (a paper
 * per section): the newest with a metric wins, and when it goes the one before it shows again.
 */
export function useShellMetric(source: MaybeRefOrGetter<string | null | undefined>) {
  const claim = { metric: null as ShellMetric | null }
  claims.push(claim)
  watch(
    () => toShellMetric(toValue(source)),
    (m) => {
      claim.metric = m
      settle()
    },
    { immediate: true }
  )
  onScopeDispose(() => {
    const i = claims.indexOf(claim)
    if (i >= 0) claims.splice(i, 1)
    settle()
  })
}

/** Read side, for the shell. */
export function useCurrentShellMetric() {
  return readonly(current)
}
