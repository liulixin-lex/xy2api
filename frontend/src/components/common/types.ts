/**
 * Common component types
 */

export interface Column {
  key: string
  label: string
  sortable?: boolean
  class?: string
  /** Classes for the header cell only. */
  headerClass?: string
  /**
   * Round 18 (G3): where the column's header and cells line up — 'right' for numbers, money, percentages, durations
   * and counts (the header label's right edge is the figures' right edge; a sort arrow sits on the label's left),
   * 'left' (default) for text, 'center' for a lone mark. Drives the header cell, the header's inner row and every body
   * cell. Without it the table still reads a text-right / text-center in `class` or `headerClass`.
   */
  align?: 'left' | 'right' | 'center'
  /**
   * Round 18 (G4): the column's content may wrap inside this many px (its cells' white-space is normal, inside a box as
   * wide as the content up to this cap, never narrower than its longest unbreakable piece). Without it the column stays
   * on one line, as wide as its widest value. Pair it with BreakText so a value breaks only at its natural points.
   */
  wrap?: number
  /**
   * Round 20 (review 3, #11): the `wrap` cap holds whatever room the table has. The fit never widens it to the column's
   * one-line width, and the column takes no part in sharing the spare room (the accounts' status in the phone layout:
   * a reason wider than the cap folds whole into the status's tip).
   */
  wrapFixed?: boolean
  /** Contiguous columns with the same group share a header cell above them (slot `header-group-<group>`). */
  group?: string
  /** aria-sort for a column whose sorting the parent manages. */
  ariaSort?: 'ascending' | 'descending' | 'none'
  formatter?: (value: any, row: any) => string
  /**
   * Retired in round 18 (G2): no column takes the room the others leave any more — every data column is as wide as its
   * content and the table's spare width goes to the gaps between columns (at most 40px each) and then to a blank before
   * the actions. A column that still says `flex` and has no `wrap` wraps inside 480px (its text used to have the room).
   * Kept only so pages not yet moved still compile: remove it and give a long-text column a `wrap` instead.
   */
  flex?: boolean
  /**
   * This column's width in px, padding included, for a column whose cells wrap inside a width of their own choosing
   * (a bar, a block of text without a cap); the others are as wide as their content.
   */
  width?: number
}
