/**
 * Round 11 (A0 P2-03): a channel's description on a phone. While it is short (about two lines of the frozen name
 * column) it stays the name's second line; a longer one would take the column over (a first row half a screen tall,
 * the status and prices out of step with it), so it goes whole into the name's tip (a tap, the keyboard, a hover) and
 * the cell shows the name alone with a mark after it. Width counts a CJK (or other wide) character as two.
 */
export const PHONE_DESC_MAX = 40

export const descWidth = (text: string) => [...text].reduce((n, ch) => n + (/[ᄀ-￿]/.test(ch) ? 2 : 1), 0)

const clean = (description: string | null | undefined) => description?.trim() || ''

/** The description as the second line, when it is short enough; otherwise none. */
export function phoneDescLine(description: string | null | undefined): string | undefined {
  const desc = clean(description)
  return desc && descWidth(desc) <= PHONE_DESC_MAX ? desc : undefined
}

/** The tip for a long description: the name, then the whole description; none for a short or missing one. */
export function phoneDescTip(description: string | null | undefined, name: string): string | undefined {
  const desc = clean(description)
  return desc && descWidth(desc) > PHONE_DESC_MAX ? `${name}\n${desc}` : undefined
}
