/** The user drawer's tabs. */
export type UserDrawerTab = 'overview' | 'keys' | 'edit'
/** The page's dialogs the drawer links to (the page closes the drawer, then opens the dialog). */
export type UserDrawerAction = 'apiKeys' | 'groups' | 'deposit' | 'withdraw' | 'quota' | 'balanceHistory'

/** Whole days from now until an expiry, rounded up (a negative count: expired). */
export const daysUntil = (iso: string, now = Date.now()) => Math.ceil((new Date(iso).getTime() - now) / 86_400_000)
