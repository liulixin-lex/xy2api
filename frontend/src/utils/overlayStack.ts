// Open dialogs, drawers and popovers, in opening order (design spec 0.2).
// - A newly opened (or reused) layer is drawn above every open one, so the layer on top on screen is the one that
//   owns focus and Escape.
// - Below the topmost modal layer, the page (#app) and every lower layer are inert (the page once the layer's entrance
//   has played, see setPageInert); the body is scroll-locked while a modal layer is open, the page keeping its width
//   (utils/scrollLock.ts). Non-modal layers (popovers) neither lock nor make anything inert.
// - When the top layer closes, focus goes to: its opener if still usable in the new top layer (or in the page when
//   no layer is left); else the element with the same data-* attributes there; else the new top layer's panel;
//   with no layer left, the element that opened the first layer from the page. A layer reused from inside itself
//   keeps its earlier opener. If a re-render right after the close drops focus to the body, it goes to the target's
//   new copy (see settleFocus). Focus the user has already moved out of the closing layer stays where it is, and so
//   does focus when a press outside the layer closes it: the press gives focus to what it lands on (7q-1). Focus
//   given back never scrolls anything.
// - A sub-layer (modal: false) is a menu or popover opened from the page or a layer, possibly teleported out of
//   it (a Select menu in a dialog). While open it is the top layer, so the layer below neither answers Escape nor
//   pulls focus back with holdFocus; it makes nothing inert.
import { setScrollLock } from './scrollLock'

const OVERLAY_BASE_Z = 50

interface FocusRef {
  el: HTMLElement | null
  data: Record<string, string>
  /** The table row (its record's key, data-row-id) the element was in: focus goes back into that record's row only. */
  row: string | null
}

interface Layer {
  token: symbol
  z: number
  modal: boolean
  root: () => HTMLElement | null
  panel: () => HTMLElement | null
  opener: FocusRef
  onCovered?: () => void
}

export interface OverlayOptions {
  /** Lowest z-index for this layer. */
  floor?: number
  /** Modal layers make the page and lower layers inert and lock scrolling. */
  modal?: boolean
  /** Outermost element of the layer (gets `inert` while a modal layer is above it). */
  root: () => HTMLElement | null
  /** Element that takes focus when nothing better is left in this layer. */
  panel: () => HTMLElement | null
  /** Sub-layers: called when a modal layer opens above; the sub-layer should close (a menu under a new dialog). */
  onCovered?: () => void
  /**
   * Modal layers: whether opening it closes the sub-layers below (default). False leaves them open and inert under
   * it, as the layers below a modal one are (a phone's popover sheet over the bar it was opened from).
   */
  covers?: boolean
  /**
   * The element the layer opens from (its trigger), when it is not the focused one: a tap that never focuses what it
   * taps (Safari, a programmatic click) leaves focus elsewhere. Defaults to the focused element.
   */
  opener?: () => HTMLElement | null | undefined
}

const layers: Layer[] = []
let pageOpener: FocusRef | null = null
let closedCount = 0

// The press under way: a pointerdown or a click, until the task that dispatched it is over. A layer closed while it
// lasts closes in the press's handlers or in the microtasks right after them.
let press: EventTarget | null = null
let pressTimer: ReturnType<typeof setTimeout> | undefined
function onPress(event: Event) {
  press = event.target
  clearTimeout(pressTimer)
  pressTimer = setTimeout(() => { press = null })
}
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', onPress, true)
  window.addEventListener('click', onPress, true)
}

/**
 * Whether a press under way landed outside `root`: a layer it closes leaves focus where the press puts it, so
 * nothing moves or scrolls under the pointer before the click lands (7q-1). A pressed element the press itself
 * took away (a confirm button replaced by a busy state) proves nothing either way.
 */
export const pressedOutside = (root: Element | null | undefined) =>
  press instanceof Node && press.isConnected && !root?.contains(press)

/**
 * The record a table row shows (DataTable's data-row-id). Rows are keyed by their record (round 19: no table reuses its
 * rows by place any more), so an opener stays in its record's row through a sort or records arriving above it. When the
 * opener itself was re-rendered, its copy (same data-*) is looked for in the record's own row only: the same control of
 * another record (same data-testid, another row) is never a return target. A row element that came to show another
 * record (a table outside DataTable) does not count as the opener's either.
 */
const rowOf = (el: Element | null) => el?.closest('[data-row-id]')?.getAttribute('data-row-id') ?? null
const inRow = (el: Element, row: string | null) => row === null || rowOf(el) === row

// data-* attributes identify a re-rendered opener; Vue's scoped-style attributes (data-v-*) are not identifying.
const snapshot = (el: Element | null): FocusRef => {
  const element = el instanceof HTMLElement && el !== document.body ? el : null
  const data: Record<string, string> = {}
  for (const attr of element?.attributes ?? []) {
    if (attr.name.startsWith('data-') && !attr.name.startsWith('data-v-')) data[attr.name] = attr.value
  }
  return { el: element, data, row: rowOf(element) }
}

const visible = (el: HTMLElement) => el.checkVisibility?.({ checkVisibilityCSS: true }) ?? true

const insideLayer = (el: Element) => layers.some((layer) => layer.root()?.contains(el))

/** The active page: #app (teleported tips, menus and toasts outside it are no return targets). */
const pageRoot = () => document.getElementById('app')

/**
 * Usable focus target: connected, enabled, visible, not inert, inside `scope` (null = the page outside any layer)
 * and not inside `leaving` (a layer that has just closed and may still be fading out).
 */
function usable(el: HTMLElement | null, scope: HTMLElement | null, leaving?: HTMLElement | null): el is HTMLElement {
  if (!el || !el.isConnected || el.matches(':disabled') || el.closest('[inert]') || !visible(el)) return false
  if (leaving?.contains(el)) return false
  if (scope) return scope.contains(el)
  const page = pageRoot()
  return (!page || page.contains(el)) && !insideLayer(el)
}

function findByData(data: Record<string, string>, scope: HTMLElement | null, leaving?: HTMLElement | null, row: string | null = null): HTMLElement | null {
  const entries = Object.entries(data)
  if (!entries.length) return null
  const selector = entries.map(([name, value]) => `[${name}="${value.replace(/["\\]/g, '\\$&')}"]`).join('')
  const found = Array.from((scope ?? pageRoot() ?? document).querySelectorAll<HTMLElement>(selector))
  return found.find((el) => inRow(el, row) && usable(el, scope, leaving)) ?? null
}

/** The element itself when still usable (and in its record's row), else its re-rendered copy (same data-*) in `scope`. */
const resolve = (ref: FocusRef, scope: HTMLElement | null, leaving?: HTMLElement | null) =>
  (usable(ref.el, scope, leaving) && inRow(ref.el, ref.row) ? ref.el : null) ?? findByData(ref.data, scope, leaving, ref.row)

/** Where focus goes once `closed` has left the stack; null while nothing is usable. */
function focusTarget(closed: Layer, page: FocusRef | null): HTMLElement | null {
  const top = layers[layers.length - 1]
  const leaving = closed.root()
  if (top) return resolve(closed.opener, top.root(), leaving) ?? top.panel()
  return resolve(closed.opener, null, leaving) ?? (page ? resolve(page, null, leaving) : null)
}

// A close often triggers a re-render of what lies below (the list refreshes once the drawer is gone), which can
// replace the element focus just went to or bring it back only later. Until the next pointer or key input, a new
// layer, or 1 s, focus that has fallen to the body goes to the target's current copy.
const SETTLE_MS = 1000
let stopSettling: (() => void) | null = null

function settleFocus(closed: Layer, page: FocusRef | null) {
  stopSettling?.()
  if (typeof MutationObserver === 'undefined') return
  const top = layers[layers.length - 1]
  const leaving = closed.root()
  const retry = () => {
    if (layers[layers.length - 1] !== top) return stop()
    const active = document.activeElement
    // Focus still in the layer that is leaving (its exit is playing) is lost too: the page it returns to may only now
    // have stopped being inert (setPageInert).
    if (active && active !== document.body && active.isConnected && !leaving?.contains(active)) return
    focusTarget(closed, page)?.focus({ preventScroll: true })
  }
  const observer = new MutationObserver(retry)
  const timer = setTimeout(() => stop(), SETTLE_MS)
  function stop() {
    observer.disconnect()
    clearTimeout(timer)
    window.removeEventListener('pointerdown', stop, true)
    window.removeEventListener('keydown', stop, true)
    if (stopSettling === stop) stopSettling = null
  }
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'inert', 'class', 'style'] })
  window.addEventListener('pointerdown', stop, true)
  window.addEventListener('keydown', stop, true)
  stopSettling = stop
}

/** Re-applies inert and the scroll lock; call after a layer's root has rendered. */
export function syncOverlays() {
  if (typeof document === 'undefined') return
  let topModal = -1
  layers.forEach((layer, index) => { if (layer.modal) topModal = index })
  layers.forEach((layer, index) => {
    const root = layer.root()
    if (root) root.inert = index < topModal
  })
  setPageInert(topModal >= 0)
  setScrollLock(topModal >= 0)
}

/*
 * The page under a modal layer (round 11, M). Turning #app inert, or back, restyles every element in it: measured on
 * the production build with 4x CPU, 196–282ms on the usage page (9.8k elements) and 63–80ms on the accounts page,
 * about a quarter of that unthrottled. Done in the click's own frame it held up the layer's entrance, or its exit.
 * - Opening: while the entrance plays the layer already holds the page off (its scrim takes the pointer, its Tab trap
 *   the keyboard, aria-modal the reader), so the page turns inert once the entrance is over (PAGE_INERT_DELAY_MS).
 * - Closing: the page stops being inert two frames later, once the exit has started on the compositor (it keeps
 *   playing through the restyle). Focus goes back to the opener as soon as it can take it: closeOverlay's settleFocus
 *   watches the `inert` attribute and moves focus then.
 * With reduced motion, or where nothing animates, both happen at once.
 */
export const PAGE_INERT_DELAY_MS = 320
let pageInertTimer: ReturnType<typeof setTimeout> | undefined
let pageReleaseFrame = 0

function setPageInert(on: boolean) {
  const app = document.getElementById('app')
  clearTimeout(pageInertTimer)
  pageInertTimer = undefined
  if (pageReleaseFrame) cancelAnimationFrame(pageReleaseFrame)
  pageReleaseFrame = 0
  if (!app || !!app.inert === on) return
  const animated =
    typeof app.animate === 'function' &&
    typeof requestAnimationFrame === 'function' &&
    document.documentElement.dataset.motion !== 'reduce' &&
    !document.documentElement.hasAttribute('data-static')
  if (!animated) {
    app.inert = on
    return
  }
  if (on) {
    pageInertTimer = setTimeout(() => {
      pageInertTimer = undefined
      if (layers.some((layer) => layer.modal)) app.inert = true
    }, PAGE_INERT_DELAY_MS)
    return
  }
  pageReleaseFrame = requestAnimationFrame(() => {
    pageReleaseFrame = requestAnimationFrame(() => {
      pageReleaseFrame = 0
      if (!layers.some((layer) => layer.modal)) app.inert = false
    })
  })
}

/**
 * Registers a layer, or brings an open one to the top with the focused element as its new opener.
 * Returns its z-index: at least `floor` and above every other open layer.
 */
export function openOverlay(token: symbol, options: OverlayOptions): number {
  stopSettling?.()
  const focused = snapshot(options.opener?.() ?? document.activeElement)
  const index = layers.findIndex((layer) => layer.token === token)
  const previous = index === -1 ? null : layers.splice(index, 1)[0]
  // Reused from inside itself (a drawer switching to the parent account): an element of the layer is no place to
  // return to once it closes, so the earlier opener stays. Only a first opening sets the page opener.
  const opener = previous && focused.el && previous.root()?.contains(focused.el) ? previous.opener : focused
  if (!previous && !layers.length) pageOpener = focused
  const modal = options.modal ?? true
  // A modal layer closes the sub-layers (menus, popovers) below it and is not stacked on their own, much higher
  // z-index, so toasts and tips stay above dialogs.
  const covered = modal && options.covers !== false ? layers.filter((layer) => !layer.modal && layer.onCovered) : []
  const below = layers.filter((layer) => !covered.includes(layer))
  const z = Math.max(options.floor ?? OVERLAY_BASE_Z, ...below.map((layer) => layer.z + 1))
  layers.push({ token, z, modal, root: options.root, panel: options.panel, opener, onCovered: options.onCovered })
  syncOverlays()
  covered.forEach((layer) => layer.onCovered?.())
  return z
}

/**
 * Switches an open layer between modal and sub-layer where it stands: the layers opened above it stay above it.
 * Inert and the scroll lock are re-applied. False when the layer is not open.
 */
export function setOverlayModal(token: symbol, modal: boolean, onCovered?: () => void): boolean {
  const layer = layers.find((item) => item.token === token)
  if (!layer) return false
  layer.modal = modal
  layer.onCovered = onCovered
  syncOverlays()
  return true
}

/** Removes a layer; when it was the top layer, focus moves as described above. */
export function closeOverlay(token: symbol) {
  const index = layers.findIndex((layer) => layer.token === token)
  if (index === -1) return
  const [closed] = layers.splice(index, 1)
  closedCount++
  const root = closed.root()
  if (root) root.inert = false
  syncOverlays()
  const page = pageOpener
  if (!layers.length) pageOpener = null
  if (index !== layers.length || pressedOutside(root)) return
  // The user already moved focus somewhere else (clicked outside a menu): leave it there.
  const active = document.activeElement
  if (active instanceof HTMLElement && active !== document.body && active.isConnected && !root?.contains(active)) return
  focusTarget(closed, page)?.focus({ preventScroll: true })
  if (closed.modal) settleFocus(closed, page)
}

/**
 * Call before a layer's content re-renders; the returned function, called after the render, puts focus back when
 * the update removed the focused element: the same element if still usable, else the one with the same data-*
 * attributes, else the layer's panel. Does nothing unless the layer is on top.
 */
export function holdFocus(token: symbol): () => void {
  const layer = layers[layers.length - 1]
  if (layer?.token !== token) return () => {}
  const before = snapshot(document.activeElement)
  return () => {
    const root = layer.root()
    if (layers[layers.length - 1] !== layer || !root) return
    const active = document.activeElement as HTMLElement | null
    if (active && active !== document.body && usable(active, root)) return
    ;((usable(before.el, root) ? before.el : null) ?? findByData(before.data, root) ?? layer.panel())?.focus()
  }
}

/** Whether `el` lies in a layer drawn above `token`'s layer: a popover, menu or dialog opened while it was open. */
export function insideLayerAbove(token: symbol, el: Element): boolean {
  const index = layers.findIndex((layer) => layer.token === token)
  return index !== -1 && layers.slice(index + 1).some((layer) => !!layer.root()?.contains(el))
}

/**
 * Which element of `regions` the focus belongs to, for a caller about to remove them (a toolbar changing form across
 * a width): the focused element when it lies in one; when it lies in a layer opened from one (a Select's list,
 * teleported out of a bottom sheet), that layer's opener, followed down through nested layers. A press that does not
 * focus what it presses (Safari) leaves the opener on whatever held focus, such as the sheet's panel: an opener that
 * is not itself the open control gives way to the open control inside it (`aria-expanded="true"`). Failing an opener
 * in the regions, the regions' open control (the first region first). Null when focus is elsewhere on the page.
 */
export function focusOrigin(regions: readonly (Element | null | undefined)[], active: Element | null = document.activeElement): HTMLElement | null {
  const within = regions.filter((region): region is Element => !!region)
  const inRegion = (el: Element) => within.some((region) => region.contains(el))
  const OPEN = '[aria-expanded="true"]'
  let at: Element | null = active
  for (let depth = 0; at instanceof HTMLElement && depth <= layers.length; depth++) {
    if (inRegion(at)) {
      if (at === active || at.matches(OPEN)) return at
      return at.querySelector<HTMLElement>(OPEN) ?? at
    }
    const el: Element = at
    const layer = [...layers].reverse().find((candidate) => candidate.root()?.contains(el))
    if (!layer) return null
    if (layer.opener.el && layer.opener.el !== at) {
      at = layer.opener.el
      continue
    }
    break
  }
  for (const region of within) {
    const open = region.querySelector<HTMLElement>('[aria-expanded="true"]')
    if (open) return open
  }
  return null
}

/** Whether any layer is open: a dialog, drawer, popover or menu. */
export const anyOverlayOpen = () => layers.length > 0

/** How many layers have closed so far: a different count later means a layer closed in between. */
export const overlaysClosed = () => closedCount

export function isTopOverlay(token: symbol) {
  return layers[layers.length - 1]?.token === token
}

/**
 * Tab and Shift+Tab stay inside `panel`. When focus is not on one of its focusable elements (for example on the
 * panel itself right after opening), Tab goes to the first and Shift+Tab to the last.
 */
export function trapTab(event: KeyboardEvent, panel: HTMLElement | null) {
  if (!panel) return
  const elements = focusableIn(panel)
  const first = elements[0]
  const last = elements[elements.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (!first) {
    event.preventDefault()
    panel.focus()
    return
  }
  const at = active ? elements.indexOf(active) : -1
  if (at === -1) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
  } else if (event.shiftKey && at === 0) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && at === elements.length - 1) {
    event.preventDefault()
    first.focus()
  }
}

function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, summary, [tabindex]'))
    .filter((element) => !element.matches(':disabled, [tabindex="-1"]') &&
      !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
      visible(element))
}
