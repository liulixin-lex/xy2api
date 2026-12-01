import type { Directive } from 'vue'
import { anyOverlayOpen } from './overlayStack'
import { motionAllowed } from './interactionSpring'

/**
 * v-tip="text": short tip (design spec E): shown after 400ms hover, or on keyboard focus (Tab to an element not
 * wholly in view scrolls it in first, at once); hidden on leave, blur, scroll or Escape. With no layer open Escape only closes
 * the tip; while a popover, panel or dialog is open the key goes on to it as well, so one press closes both (7m-2).
 * One shared element with role="tooltip"; while it is shown the target's aria-describedby also points to it (the
 * target's own description stays). No native title. Empty text = no tip. Line breaks in the text are kept.
 * v-tip.focus: keyboard focus only. The value may be a function: it is called when the tip shows, so a countdown in it
 * needs no re-render to stay right. Instead of text the value may be a card (12.7): a title, a state at the top right,
 * column heads and rows of data, built node by node (text only, never markup) in the same element, with the same
 * timing and placement.
 * A long description (isLongTip: more than LONG_TIP_CHARS characters, or several lines) pressed open by its ⓘ is held
 * (toggleHeldTip): no time limit, it takes the pointer and scrolls inside when taller than the screen allows, and goes
 * on a second press of the ⓘ, a press elsewhere, a focus elsewhere or Escape (which then closes nothing else). Escape or
 * the second press leaves focus on the ⓘ (review 10 #3).
 */
const TIP_ID = 'sq-tip'
const HOVER_DELAY_MS = 400
const GAP = 6
const EDGE = 8
/** The narrowest a held tip goes beside its ⓘ (place): narrower than this it lies against the edge as any tip. */
const SIDE_MIN = 200

/** `slow`: a probe's slow or degraded check, in the light yellow of its block (round 14; review 11, G1 #9). */
export type TipTone = 'ok' | 'slow' | 'back' | 'exempt' | 'observe' | 'stopped' | 'error' | 'info' | 'muted'
export interface TipCell { text: string; tone?: TipTone; dot?: boolean }
export interface TipCard {
  /** Top left. */
  title?: string
  /** Top right: the state, with its dot. */
  chip?: TipCell
  /** Column heads. */
  head?: string[]
  /** Rows of data, each with the same number of columns. */
  rows?: (string | TipCell)[][]
  /**
   * With three columns or more: the note column wraps in what is left, so the label and value columns keep their
   * width on a narrow screen (by default the note keeps its width and they give way with an ellipsis).
   */
  wrapEnd?: boolean
  /**
   * The widest text each column can hold (a line each, for several cases): drawn as an invisible row of no height, so
   * the columns, and the card, keep that width whatever the rows hold this time.
   */
  sizer?: string[]
}
export type TipContent = string | TipCard

type TipText = TipContent | null | undefined | (() => TipContent | null | undefined)

type TipTarget = HTMLElement & {
  __tipText?: TipText
  __tipHandlers?: Record<string, (event: Event) => void>
}

let tipEl: HTMLDivElement | null = null
let current: TipTarget | null = null
let timer: ReturnType<typeof setTimeout> | undefined
/**
 * A tip a tap or a pen brought up (showTipNow): the browser sends mouse events after the tap, and their mouseleave
 * would put the tip away at once. It stays until the next press elsewhere, a scroll, Escape or PINNED_MS (7q-6).
 */
const PINNED_MS = 4000
let pinned: TipTarget | null = null
let pinTimer: ReturnType<typeof setTimeout> | undefined
/** A held tip's target (toggleHeldTip): pinned too, with no time limit. */
let held: TipTarget | null = null
/** A target given focus back by the tip itself: its focus shows nothing. */
let quietFocus: TipTarget | null = null
/** A press on the target or inside a held tip (scrolling it, selecting its words) keeps it. */
function onPressElsewhere(event: Event) {
  const at = event.target instanceof Node ? event.target : null
  if (at && (pinned?.contains(at) || (held && tipEl?.contains(at)))) return
  hide()
}
/** Focus moving on to anything else (Tab away from the ⓘ) puts a held tip away; focus falling to the body does not. */
function onFocusElsewhere(event: Event) {
  const at = event.target instanceof Node ? event.target : null
  if (at && !held?.contains(at) && !tipEl?.contains(at)) hide()
}
/** A scroll hides the tip, except a held tip's own scrolling. */
function onScroll(event: Event) {
  if (held && event.target instanceof Node && tipEl?.contains(event.target)) return
  hide()
}

/** Longer than this (or more than one line), a description is held open when its ⓘ is pressed. */
export const LONG_TIP_CHARS = 80
export function isLongTip(content: TipContent | null | undefined): boolean {
  return typeof content === 'string' && (content.length > LONG_TIP_CHARS || content.includes('\n'))
}
/** The kind of the latest press: a mouse click's tip still goes on mouseleave, as a hover tip does. */
let pressType = ''
/**
 * Only the focus a Tab (or Shift+Tab) lands on may scroll the page for its tip (showOnFocus); a focus given back by a
 * script (a closing panel's preventScroll), a click or anything else leaves the page where it is. The key sets
 * `tabbing`; the next focus, whatever it lands on (with a v-tip or not), takes it as `tabLanding` and clears it, so a
 * script's focus while the key is still down is not Tab's. Cleared too on keyup, on a press, and when read. The focus
 * is caught in the capture phase, before the element's own focus listener (browsers send focusin after focus).
 */
let tabbing = false
let tabLanding: EventTarget | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (event) => {
    pressType = event.pointerType
    tabbing = false
    tabLanding = null
  }, true)
  window.addEventListener('keydown', (event) => {
    tabbing = event.key === 'Tab'
    tabLanding = null
  }, true)
  window.addEventListener('keyup', () => {
    tabbing = false
    tabLanding = null
  }, true)
  window.addEventListener('focus', (event) => {
    tabLanding = tabbing ? event.target : null
    tabbing = false
  }, true)
}

function tip() {
  if (!tipEl || !tipEl.isConnected) {
    tipEl = document.createElement('div')
    tipEl.id = TIP_ID
    tipEl.className = 'sq-tip'
    tipEl.setAttribute('role', 'tooltip')
    tipEl.hidden = true
    document.body.appendChild(tipEl)
  }
  return tipEl
}

/**
 * Above the target; below when it does not fit above; against the viewport's edge when it fits neither. Its size is
 * capped first, to the viewport less EDGE on each side (styles/schedQuality.css caps it further, 320px or a card's
 * 340px, and cuts what does not fit inside it), so it is placed at the size it shows at and no edge leaves the
 * screen (12.12-2).
 */
function place(target: HTMLElement, el: HTMLElement) {
  el.style.setProperty('--tip-room-w', `${window.innerWidth - EDGE * 2}px`)
  el.style.setProperty('--tip-room-h', `${window.innerHeight - EDGE * 2}px`)
  // Measured where nothing squeezes it (a fixed box at its last left has only the room right of it): the same size and
  // line breaks however the tip sat before.
  el.style.left = '0px'
  el.style.top = '0px'
  const rect = target.getBoundingClientRect()
  const width = el.offsetWidth
  const height = el.offsetHeight
  const left = Math.max(EDGE, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - EDGE))
  const above = rect.top - height - GAP
  const below = rect.bottom + GAP
  let top = above >= EDGE ? above : below + height <= window.innerHeight - EDGE ? below : Math.max(EDGE, window.innerHeight - height - EDGE)
  let x = left
  // A held tip that fits neither above nor below would lie over its ⓘ, which then could not be pressed again: it goes
  // beside it instead, on the side with more room, narrowed to that room when it is narrower than the tip (taller then,
  // and scrolling inside), its middle level with the target's as far as it can.
  if (held === target && above < EDGE && below + height > window.innerHeight - EDGE) {
    const roomRight = window.innerWidth - EDGE - (rect.right + GAP)
    const roomLeft = rect.left - GAP - EDGE
    const room = Math.max(roomRight, roomLeft)
    if (room >= SIDE_MIN) {
      if (room < width) {
        el.style.setProperty('--tip-room-w', `${room}px`)
        el.style.left = '0px'
      }
      const w = el.offsetWidth
      const h = el.offsetHeight
      x = roomRight >= roomLeft ? rect.right + GAP : rect.left - GAP - w
      top = Math.max(EDGE, Math.min(rect.top + rect.height / 2 - h / 2, window.innerHeight - h - EDGE))
    }
  }
  el.style.left = `${x}px`
  el.style.top = `${top}px`
}

const tipText = (target: TipTarget): TipContent => {
  const value = target.__tipText
  return (typeof value === 'function' ? value() : value) ?? ''
}

function node(tag: string, className: string, text?: string) {
  const el = document.createElement(tag)
  el.className = className
  if (text !== undefined) el.textContent = text
  return el
}

/** A cell's text with its tone and, for a state, its dot (the table's dot: a ring for stopped). */
function cell(className: string, value: string | TipCell) {
  const data = typeof value === 'string' ? { text: value } : value
  const el = node('span', data.tone ? `${className} sq-tip__tone--${data.tone}` : className)
  if (data.dot) el.appendChild(node('span', 'sq-tip__dot'))
  el.appendChild(document.createTextNode(data.text))
  return el
}

function render(el: HTMLElement, content: TipContent) {
  if (typeof content === 'string') {
    el.className = 'sq-tip'
    el.textContent = content
    return
  }
  el.className = 'sq-tip sq-tip--card'
  const parts: HTMLElement[] = []
  if (content.title || content.chip) {
    const top = node('div', 'sq-tip__top')
    if (content.title) top.appendChild(node('span', 'sq-tip__title', content.title))
    if (content.chip) top.appendChild(cell('sq-tip__chip', content.chip))
    parts.push(top)
  }
  const rows = content.rows ?? []
  const cols = content.head?.length ?? rows[0]?.length ?? 0
  if (cols) {
    // The first column is the label; with three columns or more the last one is a note, at the right.
    const column = (base: string, index: number) =>
      index === 0 ? `${base} sq-tip__first` : cols >= 3 && index === cols - 1 ? `${base} sq-tip__end` : base
    const wrapEnd = !!content.wrapEnd && cols >= 3
    const grid = node('div', wrapEnd ? 'sq-tip__grid sq-tip__grid--wrap' : 'sq-tip__grid')
    // Columns as wide as their text, a long one wrapping when the card is at its widest; the note column keeps its
    // text and takes what is left over, so it sits against the right edge. With wrapEnd the note column gives way
    // instead, on two lines if it must.
    grid.style.gridTemplateColumns = wrapEnd
      ? `repeat(${cols - 1}, max-content) minmax(0, 1fr)`
      : cols >= 3 ? `repeat(${cols - 1}, minmax(0, max-content)) minmax(max-content, 1fr)` : `repeat(${cols}, minmax(0, max-content))`
    content.head?.forEach((text, index) => grid.appendChild(node('span', column('sq-tip__h', index), text)))
    for (const row of rows) row.forEach((value, index) => grid.appendChild(cell(column('sq-tip__c', index), value)))
    if (content.sizer && rows.length) {
      grid.classList.add('sq-tip__grid--sized')
      content.sizer.forEach((text, index) => grid.appendChild(node('span', column('sq-tip__c sq-tip__sizer', index), text)))
    }
    parts.push(grid)
  }
  el.replaceChildren(...parts)
}

const describedBy = (el: HTMLElement) => (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id && id !== TIP_ID)
const setDescribedBy = (el: HTMLElement, ids: string[]) => {
  if (ids.length) el.setAttribute('aria-describedby', ids.join(' '))
  else el.removeAttribute('aria-describedby')
}

/*
 * Coming and going (round 11, M): a tip that appears fades in over 160ms and comes 3px out of its target's side; one
 * that goes fades out over 120ms. The tip's state changes at once either way (hidden, aria-describedby): the leaving
 * picture is a copy of it, marked aria-hidden, that removes itself. A tip moving from one target to the next just
 * changes place. With reduced motion nothing animates.
 */
const TIP_IN: KeyframeAnimationOptions = { duration: 160, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
const TIP_OUT: KeyframeAnimationOptions = { duration: 120, easing: 'cubic-bezier(0.4, 0, 1, 1)' }
function tipIn(el: HTMLElement, target: HTMLElement) {
  if (!motionAllowed() || typeof el.animate !== 'function') return
  const below = el.getBoundingClientRect().top >= target.getBoundingClientRect().bottom
  el.animate([{ opacity: 0, transform: `translateY(${below ? -3 : 3}px)` }, { opacity: 1, transform: 'none' }], TIP_IN)
}
function tipOut(el: HTMLElement) {
  if (el.hidden || !motionAllowed() || typeof el.animate !== 'function' || !el.isConnected) return
  const ghost = el.cloneNode(true) as HTMLElement
  ghost.removeAttribute('id')
  ghost.removeAttribute('role')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.classList.add('sq-tip--leaving')
  ghost.style.pointerEvents = 'none'
  el.after(ghost)
  ghost.animate([{ opacity: 1 }, { opacity: 0 }], TIP_OUT).onfinish = () => ghost.remove()
}

function show(target: TipTarget) {
  clearTimeout(timer)
  const text = tipText(target)
  if (!text || !target.isConnected) return
  if (current && current !== target) hide(false)
  const el = tip()
  const appearing = el.hidden
  render(el, text)
  if (held === target) el.classList.add('sq-tip--held')
  el.hidden = false
  place(target, el)
  if (appearing) tipIn(el, target)
  current = target
  setDescribedBy(target, [...describedBy(target), TIP_ID])
  document.addEventListener('keydown', onKeydown, true)
  window.addEventListener('scroll', onScroll, true)
}

/** `fade` false: another target takes the tip over at once (show), so nothing leaves. */
function hide(fade = true) {
  clearTimeout(timer)
  clearTimeout(pinTimer)
  pinned = null
  held = null
  document.removeEventListener('pointerdown', onPressElsewhere, true)
  document.removeEventListener('focusin', onFocusElsewhere, true)
  if (tipEl) {
    if (fade) tipOut(tipEl)
    tipEl.hidden = true
    tipEl.classList.remove('sq-tip--held')
    tipEl.scrollTop = 0
  }
  if (current) setDescribedBy(current, describedBy(current))
  current = null
  document.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('scroll', onScroll, true)
}

/** Focus back on a held tip's ⓘ when it closes (Escape, a second press), without showing its tip again. */
function giveFocusBack(target: TipTarget) {
  if (!target.isConnected || document.activeElement === target) return
  quietFocus = target
  try {
    target.focus({ preventScroll: true })
  } finally {
    quietFocus = null
  }
}

const px = (value: string) => Number.parseFloat(value) || 0

/**
 * Wholly inside the viewport and the visible box of its nearest scrolling ancestor, as the browser decides it: the
 * element with its scroll-margin, the box less its scroll-padding (a table's sticky header, DataTable). An element in
 * that sticky header itself (a column's mark) is not covered by it: no top padding for it.
 */
function wholeInView(el: HTMLElement) {
  const rect = el.getBoundingClientRect()
  const own = getComputedStyle(el)
  const top = rect.top - px(own.scrollMarginTop)
  const bottom = rect.bottom + px(own.scrollMarginBottom)
  const left = rect.left - px(own.scrollMarginLeft)
  const right = rect.right + px(own.scrollMarginRight)
  let box = { top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth }
  for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (!/auto|scroll|overlay/.test(`${style.overflowX} ${style.overflowY}`)) continue
    const r = node.getBoundingClientRect()
    const head = el.closest('thead')
    const inHead = !!head && node.contains(head)
    box = {
      top: Math.max(box.top, r.top + (inHead ? 0 : px(style.scrollPaddingTop))),
      left: Math.max(box.left, r.left + px(style.scrollPaddingLeft)),
      bottom: Math.min(box.bottom, r.bottom - px(style.scrollPaddingBottom)),
      right: Math.min(box.right, r.right - px(style.scrollPaddingRight))
    }
    break
  }
  return top >= box.top && left >= box.left && bottom <= box.bottom && right <= box.right
}

/**
 * Scrolls an element into view at once: smooth scrolling (html has scroll-behavior: smooth) is off for the call, which
 * also stops a smooth scroll the browser started for the focus. Not behavior: 'instant', which older Safari ignores.
 */
function jumpIntoView(el: HTMLElement) {
  const style = document.documentElement.style
  // The root's own declaration, value and priority, put back as it was (or none, as it was).
  const value = style.getPropertyValue('scroll-behavior')
  const priority = style.getPropertyPriority('scroll-behavior')
  style.setProperty('scroll-behavior', 'auto', 'important')
  try {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  } finally {
    if (value) style.setProperty('scroll-behavior', value, priority)
    else style.removeProperty('scroll-behavior')
  }
}

/** A tip waiting to show on keyboard focus (showOnFocus). */
let pending: { target: TipTarget; cancel: () => void } | null = null

/**
 * Tab to an element not wholly in view would have the browser scroll it in, smoothly, and a scroll hides the tip. So
 * the element is scrolled in here at once; a focus from anywhere else (a script giving it back with preventScroll, a
 * click) leaves the page as it is. The tip shows two frames later, once a jump's scroll events have gone by, if the
 * element still has keyboard focus; a scroll after that hides it as any other. Escape (passed on to an open layer, as
 * for a shown tip), blur or unmount before then cancel it.
 */
function showOnFocus(target: TipTarget, byTab: boolean) {
  pending?.cancel()
  if (byTab && !wholeInView(target)) jumpIntoView(target)
  let frame = 0
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    if (!anyOverlayOpen()) {
      event.preventDefault()
      event.stopPropagation()
    }
    state.cancel()
  }
  const state = {
    target,
    cancel: () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKey, true)
      if (pending === state) pending = null
    }
  }
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      state.cancel()
      if (document.activeElement === target && keyboardFocus(target)) show(target)
    })
  })
  document.addEventListener('keydown', onKey, true)
  pending = state
}

/** Keys that scroll a held tip while its ⓘ has focus (the tip itself takes no focus): where each one takes it. */
const SCROLL_KEYS: Record<string, (box: HTMLElement) => number> = {
  ArrowDown: (box) => box.scrollTop + 40,
  ArrowUp: (box) => box.scrollTop - 40,
  PageDown: (box) => box.scrollTop + box.clientHeight - 20,
  PageUp: (box) => box.scrollTop - box.clientHeight + 20,
  End: (box) => box.scrollHeight - box.clientHeight,
  Home: () => 0
}

function onKeydown(event: KeyboardEvent) {
  if (!current) return
  const scroll = SCROLL_KEYS[event.key]
  if (held && scroll && tipEl && document.activeElement === held && tipEl.scrollHeight > tipEl.clientHeight) {
    event.preventDefault()
    tipEl.scrollTop = Math.max(0, Math.min(scroll(tipEl), tipEl.scrollHeight - tipEl.clientHeight))
    return
  }
  if (event.key !== 'Escape') return
  const wasHeld = held
  // A held tip is a layer of its own: its Escape closes it alone, not the dialog it sits in as well.
  if (!anyOverlayOpen() || wasHeld) {
    event.preventDefault()
    event.stopPropagation()
  }
  hide()
  if (wasHeld) giveFocusBack(wasHeld)
}

const keyboardFocus = (el: HTMLElement) => {
  try {
    return el.matches(':focus-visible')
  } catch {
    return true
  }
}

/** Whether this element's tip is the one on screen (a first tap shows it, a second one acts). */
export function isTipShowing(el: EventTarget | null): boolean {
  return !!el && current === el && !!tipEl && !tipEl.hidden
}

/** Hides the tip that shows or is about to (a click that opens a layer from the element under it). */
export function hideTip() {
  hide()
}

/**
 * Shows an element's v-tip at once, without the hover delay: a click or tap on "+N" lists what it folds, a tap on a
 * pill tells why it has no dot. After a tap it stays through the mouse events that follow (pinned, above); after a
 * mouse click it goes on mouseleave, as a hover tip does.
 */
export function showTipNow(el: EventTarget | null) {
  if (!(el instanceof HTMLElement && (el as TipTarget).__tipHandlers)) return
  show(el as TipTarget)
  if (current !== el || pressType === 'mouse') return
  pinned = el as TipTarget
  clearTimeout(pinTimer)
  pinTimer = setTimeout(hide, PINNED_MS)
  document.addEventListener('pointerdown', onPressElsewhere, true)
}

/**
 * A long description's ⓘ pressed (a click, a tap, Enter or Space): its tip is held open (see the top of this file), or
 * put away when it already is, focus staying on the ⓘ. Placed as any tip; when it fits neither above nor below it goes
 * beside the ⓘ.
 */
export function toggleHeldTip(el: EventTarget | null) {
  if (!(el instanceof HTMLElement && (el as TipTarget).__tipHandlers)) return
  const target = el as TipTarget
  if (held === target && isTipShowing(target)) {
    hide()
    giveFocusBack(target)
    return
  }
  show(target)
  if (current !== target || !tipEl) return
  clearTimeout(pinTimer)
  pinned = target
  held = target
  tipEl.classList.add('sq-tip--held')
  place(target, tipEl)
  document.addEventListener('pointerdown', onPressElsewhere, true)
  document.addEventListener('focusin', onFocusElsewhere, true)
}

export const vTip: Directive<TipTarget, TipText> = {
  mounted(el, binding) {
    el.__tipText = binding.value ?? ''
    const handlers: Record<string, (event: Event) => void> = {
      focus: () => {
        if (quietFocus === el) return
        const byTab = tabLanding === el
        if (byTab) tabLanding = null
        if (keyboardFocus(el)) showOnFocus(el, byTab)
      },
      blur: () => {
        if (pending?.target === el) pending.cancel()
        // (a held tip stays when a press inside it takes focus off the ⓘ; focus moving on elsewhere closes it)
        if (current === el && held !== el) hide()
      }
    }
    if (!binding.modifiers.focus) {
      handlers.mouseenter = () => {
        clearTimeout(timer)
        timer = setTimeout(() => show(el), HOVER_DELAY_MS)
      }
      handlers.mouseleave = () => {
        if (pinned === el) return
        if (current === el) hide()
        else clearTimeout(timer)
      }
    }
    el.__tipHandlers = handlers
    for (const [name, handler] of Object.entries(el.__tipHandlers)) el.addEventListener(name, handler)
  },
  updated(el, binding) {
    el.__tipText = binding.value ?? ''
    if (current !== el) return
    const text = tipText(el)
    if (!text) hide()
    else if (tipEl) {
      render(tipEl, text)
      if (held === el) tipEl.classList.add('sq-tip--held')
      place(el, tipEl)
    }
  },
  beforeUnmount(el) {
    if (pending?.target === el) pending.cancel()
    if (current === el) hide()
    for (const [name, handler] of Object.entries(el.__tipHandlers ?? {})) el.removeEventListener(name, handler)
    delete el.__tipHandlers
  }
}
