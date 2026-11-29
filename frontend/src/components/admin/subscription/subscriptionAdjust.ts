/** The server's bound on an adjustment, either way (subscription_handler: min -36500, max 36500). */
export const MAX_ADJUST_DAYS = 36500

const isExpired = (expiresAt: string, now: Date) => new Date(expiresAt).getTime() <= now.getTime()

/**
 * Where an adjustment of `days` puts a subscription's expiry, as the server reckons it (ExtendSubscription): from now
 * when the subscription has already expired, from its expiry otherwise, in calendar days. Shared by the drawer's
 * "Adjust" and the page's adjust dialog.
 */
export function adjustedExpiry(expiresAt: string | null | undefined, days: number, now: Date = new Date()): Date | null {
  if (!expiresAt || !Number.isFinite(days)) return null
  const next = new Date(isExpired(expiresAt, now) ? now.getTime() : new Date(expiresAt).getTime())
  next.setDate(next.getDate() + days)
  return next
}

/**
 * What stops an adjustment before it is sent, the server's own two refusals: shortening a subscription that has
 * expired, and an expiry that would not be in the future. Null when it may go (a zero or fractional day count is the
 * field's own check).
 */
export function adjustBlock(expiresAt: string | null | undefined, days: number, now: Date = new Date()): 'shortenExpired' | 'wouldExpire' | null {
  if (!expiresAt || !Number.isInteger(days) || days === 0) return null
  if (days < 0 && isExpired(expiresAt, now)) return 'shortenExpired'
  const next = adjustedExpiry(expiresAt, days, now)
  return next && next.getTime() <= now.getTime() ? 'wouldExpire' : null
}
