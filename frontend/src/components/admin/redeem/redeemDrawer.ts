/** The redeem code drawer's tabs: the code's facts, and a quick edit (status, expiry, notes, group). */
export type RedeemDrawerTab = 'overview' | 'edit'

/** A subscription group the edit tab may set (the page's options). */
export type RedeemGroupOption = {
  value: number
  label: string
}
