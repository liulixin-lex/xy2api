/*
 * Round 20 (round 19's problem 1): with reduced motion (<html data-motion="reduce">, styles/motion.css) every element
 * eases every property for 0.01ms, so a value a table changes (a cap, a gap, a row's height) still reads as the old one
 * in the frame it changes in, and the reading place was held against that stale layout (the row moved 40px on admin
 * 1920, 20px on user). Inside a table nothing transitions then: the same end state, without the stale frame. Zero
 * specificity, so a cell's own transition of a colour or an opacity keeps its 0.01ms.
 *
 * The rule exists only while motion is reduced. Written as a fixed rule
 * (`:where(:root[data-motion='reduce'] .table-wrapper *)`), it was checked against every element in every style pass,
 * motion on or off: a `*` subject inside :where() has no fast reject, so each element walked all its ancestors (about
 * 24 ms of style per 100 new rows at 4x CPU, 1700 px, Dec 5 rowcost). One rule for every table on the page, held while
 * any is mounted; <html data-motion> is watched for the appearance menu's switch.
 */
import { createFitSheet, type FitSheet } from './fitSheet'

/** Every table (its wrapper carries data-dt-fit) and everything in it. */
export const REDUCED_MOTION_SELECTOR = ':where([data-dt-fit], [data-dt-fit] *)'

let holders = 0
let sheet: FitSheet | null = null
let observer: MutationObserver | null = null

function apply(doc: Document) {
  sheet?.set(REDUCED_MOTION_SELECTOR, 'transition-property', doc.documentElement.dataset.motion === 'reduce' ? 'none' : null)
}

/** Keeps the rule for as long as the caller holds it (a mounted table); the returned function lets go (once). */
export function holdReducedMotionRule(doc: Document = document): () => void {
  if (holders++ === 0) {
    sheet = createFitSheet(doc)
    apply(doc)
    // A MutationObserver's callback runs before the next rendering: a switch applies in the frame it is made in.
    if (typeof MutationObserver === 'function') {
      observer = new MutationObserver(() => apply(doc))
      observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
    }
  }
  let held = true
  return () => {
    if (!held) return
    held = false
    if (--holders > 0) return
    observer?.disconnect()
    observer = null
    sheet?.dispose()
    sheet = null
  }
}
