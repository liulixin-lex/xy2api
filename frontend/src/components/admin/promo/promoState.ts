import type { PromoCode } from '@/types'
import type { StatusDotTone } from '@/components/common/StatusDot.vue'

/** The promo code drawer's tabs: the code's facts, and who used it. */
export type PromoDrawerTab = 'overview' | 'usages'

/**
 * A promo code's state as the list reads it: past its expiry it is expired, out of uses it is used up, else its own
 * status (active, disabled). Expired takes the amber, used up the grey dot, disabled the hollow ring.
 */
export function promoState(code: PromoCode, t: (key: string) => string, now: number = Date.now()): { tone: StatusDotTone; label: string } {
  if (code.expires_at && new Date(code.expires_at).getTime() < now) return { tone: 'back', label: t('admin.promo.statusExpired') }
  if (code.max_uses > 0 && code.used_count >= code.max_uses) return { tone: 'observe', label: t('admin.promo.statusMaxUsed') }
  return code.status === 'active' ? { tone: 'ok', label: t('admin.promo.statusActive') } : { tone: 'off', label: t('admin.promo.statusDisabled') }
}

/** The sign-up link carrying the code. */
export function promoRegisterLink(code: string, origin: string = window.location.origin): string {
  return `${origin}/register?promo=${encodeURIComponent(code)}`
}
