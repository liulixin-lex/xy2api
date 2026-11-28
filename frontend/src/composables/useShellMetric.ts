import { onScopeDispose, readonly, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'

/**
 * The metric a page is looking at (its selected KPI tab): Token, requests, cost or cache. The shell writes it onto
 * <html data-metric>, which the backdrop's light, the glass's ambient colour and the sticky fog read (theme/), and leans
 * the light toward the selected KPI cell. Pages without metrics (accounts, ops, the rest) set nothing: the shell keeps
 * the plain sky light.
 */
export type ShellMetric = 'token' | 'request' | 'cost' | 'cache'

const ALIASES: Record<string, ShellMetric> = {
  token: 'token',
  tokens: 'token',
  request: 'request',
  requests: 'request',
  cost: 'cost',
  actual_cost: 'cost',
  money: 'cost',
  cache: 'cache'
}

/** Maps a page's own id (tokens, requests, actual_cost…) to the shell's four, or null. */
export function toShellMetric(id: string | null | undefined): ShellMetric | null {
  return id ? (ALIASES[id] ?? null) : null
}

const current = ref<ShellMetric | null>(null)
let owner: symbol | null = null

/** The page's selected metric, while the calling component is mounted. */
export function useShellMetric(source: MaybeRefOrGetter<string | null | undefined>) {
  const me = Symbol('shell-metric')
  owner = me
  watch(
    () => toShellMetric(toValue(source)),
    (m) => {
      if (owner === me) current.value = m
    },
    { immediate: true }
  )
  onScopeDispose(() => {
    if (owner !== me) return
    owner = null
    current.value = null
  })
}

/** Read side, for the shell. */
export function useCurrentShellMetric() {
  return readonly(current)
}
