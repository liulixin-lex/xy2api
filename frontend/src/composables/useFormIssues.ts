import { nextTick, reactive } from 'vue'
import { useEventListener } from '@vueuse/core'

/**
 * In-place validation for a form dialog (batch 3 page guide §4). A failed check names its field: the message shows
 * under that field (the form renders `text(field)` in the block marked `data-field="<field>"`), the field's first
 * control takes the focus, and the dialog's body scrolls just enough to bring the field into view (no scrollIntoView,
 * which would move the embedding page). Editing inside the field (an input or change event in its block) clears it.
 * A field that is not laid out at the time (hidden by the form's state, or a test environment without layout) falls
 * back to `fallback`, the app's toast, so no check is ever silent.
 */
export function useFormIssues(options: {
  /** The form (or the dialog) holding the fields */
  root: () => HTMLElement | null | undefined
  /** Where a message for a field that is not on screen goes */
  fallback: (message: string) => void
}) {
  const state = reactive<{ field: string | null; message: string }>({ field: null, message: '' })

  const fieldEl = (field: string) => options.root()?.querySelector<HTMLElement>(`[data-field="${field}"]`) ?? null

  /** The nearest box that scrolls vertically: the dialog's body as a rule. */
  const scroller = (el: HTMLElement) => {
    for (let e = el.parentElement; e; e = e.parentElement) {
      const overflowY = getComputedStyle(e).overflowY
      if ((overflowY === 'auto' || overflowY === 'scroll') && e.scrollHeight > e.clientHeight) return e
    }
    return null
  }

  const reveal = (el: HTMLElement) => {
    const box = scroller(el)
    if (box) {
      const frame = box.getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      // 24px of air above the field, or below it when it sits past the bottom edge.
      if (rect.top < frame.top + 8) box.scrollTop += rect.top - frame.top - 24
      else if (rect.bottom > frame.bottom - 8) box.scrollTop += rect.bottom - frame.bottom + 24
    }
    const control = el.querySelector<HTMLElement>('input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), select:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex="-1"])')
    control?.focus({ preventScroll: true })
  }

  /** Names the field that failed; returns false so a check can `return fail(…)`. */
  const fail = (field: string, message: string): false => {
    const el = fieldEl(field)
    if (!el || el.getClientRects().length === 0) {
      state.field = null
      state.message = ''
      options.fallback(message)
      return false
    }
    state.field = field
    state.message = message
    void nextTick(() => reveal(el))
    return false
  }

  const clear = () => {
    state.field = null
    state.message = ''
  }

  /** The message under a field, or '' */
  const text = (field: string) => (state.field === field ? state.message : '')
  const is = (field: string) => state.field === field

  const onEdit = (event: Event) => {
    if (!state.field) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest(`[data-field="${state.field}"]`)) clear()
  }
  if (typeof document !== 'undefined') {
    useEventListener(document, 'input', onEdit, true)
    useEventListener(document, 'change', onEdit, true)
  }

  return { state, fail, clear, text, is }
}

export type FormIssues = ReturnType<typeof useFormIssues>
