/**
 * Round 11 (A0 P2-02): run work after the browser has painted the next frame. A click that reloads the usage list (a
 * sort, a page, a refresh, a range) first shows its own answer — the sort arrow, the current page, the pressed
 * segment — and only then starts the reload, whose new rows are the expensive part (a full table layout at ×4 CPU
 * is over 100ms): with a quick answer both used to land in the click's frame, so the click itself took 250ms to paint.
 * A frame (≈16ms) later the reload starts; the old rows stay until the new ones arrive (useLiveTable).
 */
export function afterPaint(fn: () => void): void {
  if (typeof requestAnimationFrame !== 'function') {
    setTimeout(fn, 0)
    return
  }
  // The rAF callback runs before this frame's paint; the timeout after it runs once the frame is out.
  requestAnimationFrame(() => setTimeout(fn, 0))
}
