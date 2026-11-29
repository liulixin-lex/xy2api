import { nextTick, onUnmounted, ref, toValue, watch, type MaybeRefOrGetter, type Ref, type WatchSource } from 'vue'
import { closeOverlay, holdFocus, insideLayerAbove, isTopOverlay, openOverlay, setOverlayModal, syncOverlays, trapTab } from '@/utils/overlayStack'

interface OverlayLayerOptions {
  /** Outermost element of the layer (made inert while a modal layer is above it). */
  root: Readonly<Ref<HTMLElement | null>>
  /** Element focused when nothing better is left in the layer; give it tabindex="-1". Defaults to `root`. */
  panel?: Readonly<Ref<HTMLElement | null>>
  /**
   * true (default): a modal layer. The page and every lower layer are inert while it is open and focus moves into
   * it. false: a sub-layer, i.e. a menu or popover opened from the page or from another layer (a Select menu in a
   * dialog). The layer it belongs to stays usable and keeps its focus rules, but while the sub-layer is open it is
   * the top layer: re-renders below do not pull focus out of it and Escape closes it first. It never moves focus by
   * itself. A getter switches the open layer between the two (the quality panel is modal only while it takes the
   * whole screen).
   */
  modal?: MaybeRefOrGetter<boolean>
  /** Lowest z-index (for a sub-layer: its own z-index). The layer is always drawn above those opened before it. */
  floor?: number
  /** Modal only: element that takes focus once the layer has rendered. Defaults to the panel. */
  initialFocus?: () => HTMLElement | null | undefined
  /** Escape while this layer is on top (after the layer's own key handlers, unless they prevented it). */
  onEscape?: () => void
  /** Sub-layer only: how to close it when a modal layer opens above it, without moving focus. Defaults to onEscape. */
  onCovered?: () => void
  /** Modal only: false leaves the sub-layers below open (inert) instead of closing them (overlayStack `covers`). */
  covers?: boolean
  /** The trigger focus goes back to when the layer closes, when it is not the focused element (overlayStack `opener`). */
  opener?: () => HTMLElement | null | undefined
  /**
   * Where focus goes once the layer has closed when it would otherwise be lost: on the body, gone with the layer, or
   * left in it (a tap on a mist that takes no focus, a trigger a touch never focused). Focus the user has put on
   * something else stays there. Without it, the stack's own rules alone.
   */
  returnFocus?: () => HTMLElement | null | undefined
}

/**
 * Registers a hand-built layer (one that does not use BaseDialog or BaseDrawer) with the overlay stack (design
 * spec 0.2). A modal layer must be teleported out of #app, which is inert while any modal layer is open. When the
 * layer closes, focus goes back to the layer below unless the user has already moved it somewhere else.
 */
export function useOverlayLayer(show: WatchSource<boolean>, options: OverlayLayerOptions) {
  const token = Symbol('layer')
  const isModal = () => toValue(options.modal) !== false
  const zIndex = ref<number>()
  const panel = () => options.panel?.value ?? options.root.value

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || !isTopOverlay(token)) return
    event.preventDefault()
    options.onEscape?.()
  }

  let attached = false
  function detach() {
    document.removeEventListener('keydown', onKeydown)
    closeOverlay(token)
    if (attached && options.returnFocus) {
      const root = options.root.value
      void nextTick(() => {
        const active = document.activeElement as HTMLElement | null
        const lost = !active || active === document.body || !active.isConnected || !!root?.contains(active) || !!active.closest('[inert]')
        if (lost) options.returnFocus?.()?.focus({ preventScroll: true })
      })
    }
    attached = false
  }

  // A sub-layer closes when a modal layer opens above it.
  const covered = () => { if (toValue(show)) (options.onCovered ?? options.onEscape)?.() }

  watch(
    [() => toValue(show), isModal],
    async ([open, modal], previous) => {
      if (!open) return detach()
      // Only the modal flag changed (the panel crossing 1024px): the layer keeps its place in the stack, under a
      // dialog or popover opened above it (7p-2).
      const switched = previous?.[0] === true && setOverlayModal(token, modal, modal ? undefined : covered)
      if (!switched) {
        zIndex.value = openOverlay(token, { floor: options.floor, modal, covers: options.covers, opener: options.opener, root: () => options.root.value, panel, onCovered: modal ? undefined : covered })
        document.addEventListener('keydown', onKeydown)
        attached = true
      }
      await nextTick()
      if (!isTopOverlay(token)) return
      syncOverlays()
      if (modal) (options.initialFocus?.() ?? panel())?.focus()
    },
    { immediate: true }
  )

  onUnmounted(detach)

  return {
    zIndex,
    /** Keeps Tab and Shift+Tab inside a modal layer; bind to keydown.tab on the root. */
    trapTab: (event: KeyboardEvent) => trapTab(event, panel()),
    /**
     * Call before an async step or busy state that may remove or disable the focused element; call the returned
     * function once it has rendered. Focus goes back to that element, else to the one with the same data-*, else
     * to the panel. Does nothing unless this layer is on top (a layer opened above in the meantime keeps focus).
     */
    holdFocus: () => holdFocus(token),
    /** Whether `el` lies in a layer opened above this one (a popover or dialog it opened): not "outside" it. */
    insideAbove: (el: Element) => insideLayerAbove(token, el)
  }
}
