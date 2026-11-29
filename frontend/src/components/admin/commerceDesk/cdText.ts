/**
 * Text helpers of the commerce list pages (redeem, promo, affiliate records, orders, plans).
 */

/** An e-mail split before its last "@" (the name, then "@domain"); anything else is one part. */
export function emailParts(email: string): [string, string] {
  const at = email.lastIndexOf('@')
  return at > 0 ? [email.slice(0, at), email.slice(at)] : [email, '']
}
