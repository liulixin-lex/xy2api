/**
 * The keys page's row helpers (batch 4): a key's state as a status dot, and its rate windows with a limit set.
 */
import type { StatusDotTone } from '@/components/common/StatusDot.vue'
import type { ApiKey } from '@/types'
import { maskApiKey } from '@/utils/maskApiKey'

/** Active is quiet green, disabled a hollow ring, quota used up amber, expired red. */
export function keyStatusTone(status: string): StatusDotTone {
  if (status === 'active') return 'ok'
  if (status === 'quota_exhausted') return 'back'
  if (status === 'expired') return 'error'
  return 'off'
}

export interface KeyWindow {
  id: '5h' | '1d' | '7d'
  limit: number
  used: number
  resetAt: string | null
}

/** The rate windows that have a limit, in order. */
export function keyWindows(key: ApiKey): KeyWindow[] {
  const all: KeyWindow[] = [
    { id: '5h', limit: key.rate_limit_5h ?? 0, used: key.usage_5h ?? 0, resetAt: key.reset_5h_at ?? null },
    { id: '1d', limit: key.rate_limit_1d ?? 0, used: key.usage_1d ?? 0, resetAt: key.reset_1d_at ?? null },
    { id: '7d', limit: key.rate_limit_7d ?? 0, used: key.usage_7d ?? 0, resetAt: key.reset_7d_at ?? null }
  ]
  return all.filter((w) => w.limit > 0)
}

/** The masked key as the page shows it: first 6 and last 4 with dots between (no "..." that reads as a cut). */
export function keyMask(key: string): string {
  return maskApiKey(key).replace('...', '••••').replace('***', '••••')
}
