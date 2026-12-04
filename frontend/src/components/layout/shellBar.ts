import { reactive, shallowRef, type InjectionKey, type ShallowRef } from 'vue'

/**
 * The floating bar's shared state, one per AppLayout (each route view mounts its own layout; during a route change the
 * next one mounts before the old one leaves, so the state is provided, not global).
 *
 * The header (AppHeader) draws the title, the "updated at" stamp and the auto-refresh cluster from this state and
 * keeps four slots for the page: scope, filters, actions and the bulk bar. A page fills them with <PageBar> (it writes
 * the state and teleports its slots into the targets). A page that does not use PageBar gets the route's title and an
 * otherwise empty bar; its own toolbar stays in the page.
 */
export interface ShellStamp {
  /** hh:mm, written by the page after each refresh */
  time: string
  /** Defaults to "更新于" / "Updated" */
  label?: string
  /** warn: the data is older than it should be (an amber dot before the time) */
  tone?: 'warn'
  /** Extra detail for the stamp's tip (hover, focus, tap) */
  tip?: string
}

export interface ShellRefresh {
  /** Whether auto-refresh is on */
  auto: boolean
  /** The auto-refresh period in ms (the refresh button's countdown ring runs this long) */
  interval: number
  /** A refresh is in flight: the bar's bottom edge shows a 1px progress line */
  loading?: boolean
  /** Hide the countdown ring around the refresh button */
  ring?: boolean
  onToggle: (auto: boolean) => void
  onRefresh: () => void
}

/** A detail page's way back to its list (batch 3 page guide §3): an arrow before the title. */
export interface ShellBack {
  to: string
  /** The link's accessible name and tip, e.g. "返回工单列表" */
  label: string
}

export interface ShellBarState {
  /** Overrides the route's title */
  title: string | null
  /** A detail page's back link, before the title */
  back?: ShellBack | null
  stamp: ShellStamp | null
  refresh: ShellRefresh | null
  /** The bulk bar replaces the bar's content in place (160ms cross-fade, nothing below moves) */
  bulk: boolean
  /** Esc and the bulk bar's ✕ call this */
  onBulkClear: (() => void) | null
  /** Slots a PageBar has filled, so the header leaves no gap for an empty one */
  slots: { scope: boolean; filters: boolean; actions: boolean }
  /** Bumped by PageBar when its content changes size, so the header re-runs its fit pass */
  revision: number
  /** The filter chips' own fit (AccountBarChips in the filters slot). The header runs it at each level it tries, so the
   *  chips fold into "+N" only once the bar has folded its own labels and stamp, and both read the same layout. */
  fitChips?: (() => Promise<void>) | null
  /** Round 19 (item 5): the header's last fold step on a desktop. The range in the scope slot (UiSegmented) shows the
   *  chosen option alone with a chevron and opens a menu of all of them, so the bar stays one 48px row. */
  rangeFolded?: boolean
}

export interface ShellBarTargets {
  scope: ShallowRef<HTMLElement | null>
  filters: ShallowRef<HTMLElement | null>
  actions: ShallowRef<HTMLElement | null>
  bulk: ShallowRef<HTMLElement | null>
}

export interface ShellBarContext {
  state: ShellBarState
  targets: ShellBarTargets
}

export const SHELL_BAR_KEY: InjectionKey<ShellBarContext> = Symbol('shell-bar')

export function createShellBar(): ShellBarContext {
  return {
    state: reactive<ShellBarState>({
      title: null,
      back: null,
      stamp: null,
      refresh: null,
      bulk: false,
      onBulkClear: null,
      slots: { scope: false, filters: false, actions: false },
      revision: 0,
      fitChips: null,
      rangeFolded: false
    }),
    targets: {
      scope: shallowRef(null),
      filters: shallowRef(null),
      actions: shallowRef(null),
      bulk: shallowRef(null)
    }
  }
}

/** "hh:mm" of a date in local time, for the stamp. */
export function stampTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
