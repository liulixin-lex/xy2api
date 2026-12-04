/**
 * The element to anchor a popover on for one of a segmented control's options (the "custom" dates of InsightRange, the
 * ops board and the audit log). Round 19 (review): folded in the page bar, the options stay laid out but hidden under
 * the folded button, so the popover anchors on that button instead — it is what the reader sees, it is where the
 * keyboard focus is (UiPopover moves focus into its panel only when its trigger has it), and Esc gives focus back to it.
 */
export function segOptionAnchor(root: ParentNode | null | undefined, value: string): HTMLElement | null {
  if (!root) return null
  return (
    root.querySelector<HTMLElement>('.seg--folded > .seg__fold') ??
    root.querySelector<HTMLElement>(`.seg__opt[data-value="${CSS.escape(value)}"]`)
  )
}
