/**
 * The desktop sidebar folds and unfolds with transforms only (no width or margin animated frame by frame). The layout
 * is committed once: the html class, and with it the main column's margin, at the start; the sidebar's own width
 * (fixed, nothing else is sized from it) at the start of an unfold and the end of a fold. The compositor plays the move:
 * - the sidebar box slides by the difference of the two widths and its children slide back by as much, so the content
 *   stays where it is and the box's right edge (its border) sweeps across it, clipping it, as a changing width did;
 * - the panel (the background: a horizontal gradient in the space look) is held at the left and scaled, so it
 *   compresses and stretches the way it did with the width;
 * - the main column, already at its new margin, starts from where it was and slides into place.
 * With motion off (the setting, the system, screenshot mode) or without the Web Animations API the class just changes.
 */
import { animOK, cssMs } from '@/components/viz/core/motion'

/** On <html> while a slide plays: the sidebar keeps its full width and clips; the app clips the column's overflow. */
export const SLIDING_CLASS = 'sidebar-sliding'

type Keyframes = Keyframe[]
interface Running {
  anims: Animation[]
  done: () => void
}
let running: Running | null = null

function px(style: CSSStyleDeclaration, name: string, fallback: number): number {
  const v = parseFloat(style.getPropertyValue(name))
  return Number.isFinite(v) ? v : fallback
}

/** Ends a slide still playing at its last frame (a second toggle starts from the committed layout). */
export function finishSidebarSlide(): void {
  const r = running
  if (!r) return
  running = null
  r.anims.forEach((a) => a.cancel())
  r.done()
}

/**
 * Fold (`fold` true) or unfold the desktop sidebar: `commit` applies the new state (the html class) once, at the start.
 * Returns the animations played (none when the change is instant).
 */
export function slideSidebar(fold: boolean, commit: () => void, root: HTMLElement = document.documentElement): Animation[] {
  finishSidebarSlide()
  const sidebar = root.querySelector<HTMLElement>('.sidebar')
  const main = root.querySelector<HTMLElement>('.main-col')
  const panel = sidebar?.querySelector<HTMLElement>(':scope > .sidebar__panel') ?? null
  const dur = cssMs('--motion-base', 220, root)
  if (!sidebar || !main || !panel || !animOK() || !(dur > 0) || typeof sidebar.animate !== 'function') {
    commit()
    return []
  }
  const style = getComputedStyle(root)
  const wide = px(style, '--sidebar-w', 248)
  const narrow = px(style, '--sidebar-w-collapsed', 72)
  const d = wide - narrow
  if (!(d > 0)) {
    commit()
    return []
  }
  const easing = style.getPropertyValue('--ease-move').trim() || 'cubic-bezier(.77, 0, .175, 1)'
  const timing: KeyframeAnimationOptions = { duration: dur, easing, fill: 'forwards' }

  root.classList.add(SLIDING_CLASS)
  commit()

  // Folded end: the box d to the left (its right edge at the narrow width), the content and the panel's left edge
  // held, the panel narrowed to the box's visible part.
  const shut = {
    box: `translateX(${-d}px)`,
    back: `translateX(${d}px)`,
    panel: `translateX(${d}px) scaleX(${narrow / wide})`
  }
  const from = (a: string, b: string): Keyframes => (fold ? [{ transform: a }, { transform: b }] : [{ transform: b }, { transform: a }])
  const content = [...sidebar.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== panel)
  const anims = [
    sidebar.animate(from('none', shut.box), timing),
    panel.animate(from('none', shut.panel), timing),
    ...content.map((el) => el.animate(from('none', shut.back), timing)),
    // The column is already at its new margin: it starts from the old one (d further right when folding).
    main.animate([{ transform: `translateX(${fold ? d : -d}px)` }, { transform: 'none' }], timing)
  ]
  const r: Running = {
    anims,
    done: () => root.classList.remove(SLIDING_CLASS)
  }
  running = r
  void Promise.all(anims.map((a) => a.finished)).then(
    () => {
      if (running !== r) return
      running = null
      // Same task as the class removal: the committed width replaces the last frame with nothing drawn between.
      anims.forEach((a) => a.cancel())
      r.done()
    },
    () => {}
  )
  return anims
}
