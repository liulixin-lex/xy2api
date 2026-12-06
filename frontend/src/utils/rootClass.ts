import { ref, watch } from 'vue'

/*
 * Round 20: the phone shell's states that restyle the tab bar, the dock and the page's end (the dock is up, a sheet or
 * another layer is open) are classes on <html>, set by the code that opens them (theme/phone.css reads them). They
 * replace three :root:has() rules: a :has() on the root made every element attached or detached anywhere in the page
 * (a windowed row scrolled into view) ask the root's rules again. Each owner holds its class while it is open; the
 * class stays while any owner holds it.
 */
const held = new Map<string, number>()

/** Holds `name` on <html> until the returned release is called (once). */
export function holdRootClass(name: string): () => void {
  if (typeof document === 'undefined') return () => {}
  const count = (held.get(name) ?? 0) + 1
  held.set(name, count)
  if (count === 1) document.documentElement.classList.add(name)
  let released = false
  return () => {
    if (released) return
    released = true
    const left = (held.get(name) ?? 1) - 1
    if (left > 0) {
      held.set(name, left)
      return
    }
    held.delete(name)
    document.documentElement.classList.remove(name)
  }
}

/** While `on()` is true (and the calling component is mounted), <html> has the class `name`. */
export function useRootClass(name: string, on: () => boolean) {
  watch(on, (value, _old, onCleanup) => {
    if (value) onCleanup(holdRootClass(name))
  }, { immediate: true, flush: 'sync' })
}

/** The hooks a layer's <Transition> takes from `useLayerRootClass`. */
export interface LayerTransitionHooks {
  onBeforeLeave: () => void
  onAfterLeave: () => void
  onLeaveCancelled: () => void
}

/**
 * A layer drawn through a <Transition> (a dialog, the command palette, the announcements, a phone's select sheet):
 * <html> has `name` from the moment `on()` turns true until the layer's element has left the page, at the end of its
 * fade, as the old `:root:has(body > …)` rule saw it. Bind the returned hooks on the <Transition>.
 * - Reopened mid-fade, the class stays.
 * - Closed before it was ever drawn (open and shut in one tick), or with no fade to play, it goes after that render.
 */
export function useLayerRootClass(name: string, on: () => boolean): LayerTransitionHooks {
  const present = ref(on())
  let leaving = false
  watch(on, (value) => {
    if (value) present.value = true
  }, { flush: 'sync' })
  // After the render: shut, and no element fading out (none was drawn, or it left at once).
  watch([on, present], () => {
    if (!on() && !leaving) present.value = false
  }, { flush: 'post' })
  useRootClass(name, () => present.value)
  return {
    onBeforeLeave: () => { leaving = true },
    onAfterLeave: () => {
      leaving = false
      if (!on()) present.value = false
    },
    onLeaveCancelled: () => { leaving = false }
  }
}

/** The dock (the phone's bulk bar) is up. */
export const ROOT_DOCK_ON = 'm-dock-on'
/** A sheet, drawer, popover, dialog, the command palette, the announcements or the phone's sidebar is open above the page. */
export const ROOT_LAYER_OPEN = 'm-layer-open'
