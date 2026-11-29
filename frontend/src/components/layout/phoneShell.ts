import { effectScope, onBeforeUnmount, onMounted, onScopeDispose, ref, watch, watchEffect, type Ref } from 'vue'

/**
 * The phone shell (设计规划/原型/第八轮/visual/mobile.css, VISUAL-API §9): at 820px and below the sidebar becomes the
 * "all" sheet over a bottom tab bar, the floating bar folds to one line that expands in place, drawers, popovers and
 * dialogs rise from the bottom edge and the bulk bar sits in the thumb zone. A 768px tablet uses the same shell.
 *
 * JS asks the stylesheet's own query (theme/phone.css `@media (max-width: 820px)`), negated: the two never disagree,
 * not even at a fractional width such as 820.5px (a `min-width: 821px` would call that a phone while the stylesheet
 * draws the desktop). Asked negated, where matchMedia always answers yes (the unit tests' stub) the app renders its
 * desktop shell.
 */
export const PHONE_SHELL_MAX = 820
/** The stylesheet's phone query */
export const PHONE_SHELL_QUERY = `(max-width: ${PHONE_SHELL_MAX}px)`
export const DESKTOP_SHELL_QUERY = `not all and ${PHONE_SHELL_QUERY}`
const DESKTOP_QUERY = DESKTOP_SHELL_QUERY

/** Whether the viewport is phone-shell wide now (no window, or no matchMedia: false). */
export function isPhoneShell(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return !window.matchMedia(DESKTOP_QUERY).matches
}

/** Whether the viewport is phone-shell wide, following resizes. False until mounted. */
export function usePhoneShell(): Ref<boolean> {
  const phone = ref(false)
  let mq: MediaQueryList | null = null
  const sync = () => (phone.value = !!mq && !mq.matches)
  onMounted(() => {
    mq = typeof window.matchMedia === 'function' ? window.matchMedia(DESKTOP_QUERY) : null
    sync()
    mq?.addEventListener?.('change', sync)
  })
  onBeforeUnmount(() => mq?.removeEventListener?.('change', sync))
  return phone
}

/** The phone sheet's drag-to-close rule (Vaul): past a quarter of its height, or flicked faster than 0.4px/ms. */
export const SHEET_CLOSE_RATIO = 0.25
export const SHEET_CLOSE_VELOCITY = 0.4
/** A drag starts once the finger has moved this far (smaller moves are a tap on the grab: close). */
export const SHEET_DRAG_SLOP = 6

export function shouldCloseSheet(dy: number, ms: number, height: number): boolean {
  if (dy <= 0) return false
  const v = dy / Math.max(1, ms)
  return dy > height * SHEET_CLOSE_RATIO || (dy > 24 && v > SHEET_CLOSE_VELOCITY)
}

/**
 * Whether an announcement is unread, for the phone shell's dots (the avatar, "all"): the bell lives in the "all" sheet
 * there. The store is loaded only once the phone shell is on (it pulls in the API client).
 */
export function useUnreadNotice(enabled: Ref<boolean>): Ref<boolean> {
  const unread = ref(false)
  const scope = effectScope()
  let started = false
  const stop = watch(
    enabled,
    async (on) => {
      if (!on || started) return
      started = true
      const { useAnnouncementStore } = await import('@/stores/announcements')
      const store = useAnnouncementStore()
      scope.run(() => watchEffect(() => (unread.value = store.unreadCount > 0)))
    },
    { immediate: true }
  )
  onScopeDispose(() => {
    stop()
    scope.stop()
  })
  return unread
}
