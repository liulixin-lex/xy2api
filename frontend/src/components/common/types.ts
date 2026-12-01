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
  /** Contiguous columns with the same group share a header cell above them (slot `header-group-<group>`). */
  group?: string
  /** aria-sort for a column whose sorting the parent manages. */
  ariaSort?: 'ascending' | 'descending' | 'none'
  formatter?: (value: any, row: any) => string
  /**
   * The column that takes the room the others leave (round 12, DataTable): from 768px every other column of the table
   * is as wide as its content and this one has the rest, instead of the browser sharing it out between all of them
   * (blank columns at 1920). One per table: the most variable text (a name, a message, a description), or the actions,
   * whose buttons then keep to the row's right edge.
   */
  flex?: boolean
  /**
   * With a flex column: this column's width in px, padding included, for a column whose cells wrap inside a width of
   * their own choosing (a bar, a block of text without a cap); the others are as wide as their content.
   */
  width?: number
}
