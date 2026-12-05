import { onUnmounted, watch, type ComputedRef, type Ref } from 'vue'
import { whenScrollIdle } from './scrollIdle'

/*
 * Round 20 (review 3, #4): a table windowed in its own box keeps the record being read where it is when its window
 * comes on or goes off over the same rows, a change of layout and not of data: the accounts page crossing its phone
 * breakpoint (a page of up to 150 rows drawn whole below it, windowed from 50 above; a tablet turning). TanStack's
 * virtualizer writes its starting offset to the box as it attaches, 0 unless told: an already-scrolled box went back
 * to row one, and a focused control down the list was unmounted. Now the window starts where the box is, at the
 * record being read, and a box whose window goes off puts that record back after the patch.
 *
 * The record being read is the one the reader left in view: read when their scroll of the box ends (and on a focus in
 * it), from the layout they saw. By the time a resize is seen the browser has laid the rows out at the new width (the
 * page's rules from 768px change the rows' height), and the record then in view is another one; that is the one read
 * only when the box was never scrolled by the reader since.
 */

/** The record being read: its key and its top below the box's top (px), and the body's top in the box's content. */
export type BoxAnchor = { key: string; dy: number; bodyTop: number }

const rowsOf = (body: HTMLElement) => body.querySelectorAll<HTMLElement>(':scope > tr[data-row-id]')

/**
 * The focused record while it is in view, else the first record whose top is at or below the header's bottom (a
 * record the header half covers is not the one being read). Null at the top of the box (nothing to keep) or with no
 * record in view.
 */
export function readBoxAnchor(wrapper: HTMLElement, body: HTMLElement | null): BoxAnchor | null {
  if (!body || !(wrapper.scrollTop > 0)) return null
  const box = wrapper.getBoundingClientRect()
  const head = wrapper.querySelector(':scope > table > thead')?.getBoundingClientRect().bottom ?? box.top
  const top = Math.max(box.top, head)
  const bottom = box.top + wrapper.clientHeight
  const bodyTop = body.getBoundingClientRect().top - box.top + wrapper.scrollTop
  const focused = document.activeElement && body.contains(document.activeElement) ? document.activeElement.closest<HTMLElement>('tr[data-row-id]') : null
  if (focused?.parentElement === body) {
    const rect = focused.getBoundingClientRect()
    if (rect.bottom > top && rect.top < bottom) return { key: focused.dataset.rowId!, dy: rect.top - box.top, bodyTop }
  }
  for (const row of rowsOf(body)) {
    const rect = row.getBoundingClientRect()
    if (rect.top < top - 0.5) continue
    return rect.top < bottom ? { key: row.dataset.rowId!, dy: rect.top - box.top, bodyTop } : null
  }
  return null
}

/** Moves the box so the record is `dy` below its top again (after the patch's layout). False when it is not drawn. */
export function restoreBoxAnchor(wrapper: HTMLElement, body: HTMLElement | null, anchor: BoxAnchor): boolean {
  const row = body ? [...rowsOf(body)].find((tr) => tr.dataset.rowId === anchor.key) : undefined
  if (!row) return false
  const shift = row.getBoundingClientRect().top - wrapper.getBoundingClientRect().top - anchor.dy
  if (Math.abs(shift) >= 0.5) wrapper.scrollTop += shift
  return true
}

export type BoxAnchorOptions = {
  wrapper: Ref<HTMLElement | null>
  body: Ref<HTMLElement | null>
  shouldVirtualize: ComputedRef<boolean>
  sortedData: ComputedRef<any[] | undefined>
  keyText: (row: any, index: number) => string
  /** Each record's start in the window for the options just set (the virtualizer's measurements). */
  starts: () => ArrayLike<{ start: number } | undefined>
}

/** A box-windowed table's reading place across its window coming on or going off; `seed` is the window's start. */
export function useBoxAnchor(o: BoxAnchorOptions) {
  /** The anchor of the change under way (undefined: none read yet). */
  let taken: BoxAnchor | null | undefined
  /** The rows drawn last: a window that comes on or goes off over the very same rows is a change of layout. */
  let drawnRows: unknown = null
  /** The record being read as the reader last left the box, and the box's scroll then. */
  let seen: (BoxAnchor & { at: number }) | null = null
  let cancelSee: (() => void) | null = null
  const see = () => {
    cancelSee = null
    const wrapper = o.wrapper.value
    const anchor = wrapper ? readBoxAnchor(wrapper, o.body.value) : null
    seen = wrapper && anchor ? { ...anchor, at: wrapper.scrollTop } : null
  }
  const onScroll = () => {
    if (!cancelSee) cancelSee = whenScrollIdle(see)
  }
  watch(o.wrapper, (el, old) => {
    old?.removeEventListener('scroll', onScroll)
    old?.removeEventListener('focusin', see)
    el?.addEventListener('scroll', onScroll, { passive: true })
    el?.addEventListener('focusin', see)
  }, { immediate: true })
  onUnmounted(() => {
    cancelSee?.()
    o.wrapper.value?.removeEventListener('scroll', onScroll)
    o.wrapper.value?.removeEventListener('focusin', see)
  })

  const take = () => {
    if (taken !== undefined) return taken
    const wrapper = o.wrapper.value
    if (!wrapper || o.sortedData.value !== drawnRows) return (taken = null)
    taken = seen && Math.abs(seen.at - wrapper.scrollTop) < 1 ? seen : readBoxAnchor(wrapper, o.body.value)
    return taken
  }
  watch(o.shouldVirtualize, () => void take(), { flush: 'pre' })
  watch(o.shouldVirtualize, (on) => {
    const anchor = taken
    taken = undefined
    const wrapper = o.wrapper.value
    if (anchor && !on && wrapper && restoreBoxAnchor(wrapper, o.body.value, anchor)) seen = { ...anchor, at: wrapper.scrollTop }
  }, { flush: 'post' })
  watch(o.sortedData, (rows) => (drawnRows = rows), { flush: 'post', immediate: true })

  return {
    /** The box window's starting offset (TanStack's initialOffset, read as it attaches, before the patch). */
    seed(): number {
      const wrapper = o.wrapper.value
      if (!wrapper) return 0
      const anchor = take()
      const index = anchor ? (o.sortedData.value ?? []).findIndex((row, i) => o.keyText(row, i) === anchor.key) : -1
      const item = anchor && index >= 0 ? o.starts()[index] : undefined
      return anchor && item ? Math.max(0, anchor.bodyTop + item.start - anchor.dy) : wrapper.scrollTop
    }
  }
}
