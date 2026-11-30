import type { Plugin } from 'vite'

/**
 * Round 10 (T7, smoothness): SortableJS's touch guard on the sortable lists instead of the whole document.
 *
 * vue-draggable-plus bundles SortableJS, which registers at import time
 *
 *     document.addEventListener('touchmove', (e) => (dragging && e.cancelable && e.preventDefault()), { passive: false })
 *
 * so the guard is in place before a touch starts (a listener added during a touch cannot cancel its moves). Explicitly
 * not passive, on the document, it makes every touch anywhere on the page wait for the main thread before the page may
 * scroll: once the accounts page (whose column settings import it) has loaded, a finger's scroll stalls behind any
 * busy moment of the main thread on every page until the next reload.
 *
 * The same guard now goes on each sortable list as the list is created and comes off when it is destroyed. A drag
 * always starts on an item inside its list, and touch events go to the element the touch started on, so the guard
 * still cancels every move of a drag (and of the wait before one); a touch anywhere else meets no blocking listener.
 *
 * The edits are exact text of vue-draggable-plus 0.6.1's ESM build; if any is missing (the package changed) the build
 * stops here rather than ship the document-wide listener again.
 */
const FILE = /[\\/]vue-draggable-plus[\\/]dist[\\/]vue-draggable-plus\.js$/

const EDITS: ReadonlyArray<{ find: string; replace: string }> = [
  // the import-time registration on the document becomes a named function
  {
    find: 'Ve && S(document, "touchmove", function(t) {\n  (p.active || ve) && t.cancelable && t.preventDefault();\n});',
    replace: 'function xyTouchGuard(t) {\n  (p.active || ve) && t.cancelable && t.preventDefault();\n}'
  },
  // new Sortable(el): the guard on the list (S = addEventListener with { capture: false, passive: false })
  { find: 'je.push(this.el)', replace: 'Ve && S(t, "touchmove", xyTouchGuard), je.push(this.el)' },
  // sortable.destroy(): and off again
  { find: 'E(e, "mousedown", this._onTapStart),', replace: 'E(e, "touchmove", xyTouchGuard), E(e, "mousedown", this._onTapStart),' }
]

export function patchSortableTouchGuard(code: string): string {
  let out = code
  for (const { find, replace } of EDITS) {
    if (out.split(find).length !== 2) {
      throw new Error(`[sortable-touch-guard] vue-draggable-plus no longer matches the expected build (looked for ${JSON.stringify(find.slice(0, 48))}…); re-check vite-plugins/sortableTouchGuard.ts`)
    }
    out = out.replace(find, replace)
  }
  return out
}

export function sortableTouchGuard(): Plugin {
  return {
    name: 'sortable-touch-guard',
    enforce: 'pre',
    transform(code, id) {
      if (!FILE.test(id.split('?')[0])) return null
      return { code: patchSortableTouchGuard(code), map: null }
    }
  }
}
