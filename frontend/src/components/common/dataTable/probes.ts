/*
 * Hooks for the browser probes that check the table (the smoothness, switch and wait probes of rounds 19 and 20). Each
 * one does nothing unless a probe has set its global first, so a page without a probe pays one property read.
 */

type Globals = {
  __dtTrace?: Record<string, number>
  __dtMeasureLog?: unknown[]
  __dtSwitch?: SwitchWatch
  __dtStageLog?: unknown[]
  __dtNoWindow?: boolean
  __dtFitLog?: unknown[]
}
const globals = globalThis as Globals

/** The parity probes' baseline: a document-windowed table renders every row, as the same build's full render. */
export const windowingOff = () => globals.__dtNoWindow === true

/** Counts what the table did (fits, sandbox reads, holds). */
export function trace(what: string) {
  const counts = globals.__dtTrace
  if (counts) counts[what] = (counts[what] ?? 0) + 1
}

/** One entry per measuring batch or switch step, with its time (the probes find the long tasks that hold one). */
export function measureLog(entry: Record<string, unknown>) {
  const log = globals.__dtMeasureLog
  if (Array.isArray(log)) log.push({ at: Math.round(performance.now()), ...entry })
}

/** The switch from the full render to the window: its phase, a hold the probe releases, a check after it. */
export type SwitchWatch = { phase?: string; hold?: boolean; check?: boolean; log?: unknown[] }
export function switchWatch(): SwitchWatch | null {
  const watched = globals.__dtSwitch
  return watched && typeof watched === 'object' ? watched : null
}
export function switchNote(what: string, n = 0, extra?: Record<string, unknown>) {
  const at = Math.round(performance.now())
  measureLog({ n, f1: what, ...extra })
  const watched = switchWatch()
  if (watched) {
    watched.phase = what
    ;(watched.log ??= []).push({ at, what, n, ...extra })
  }
}

/*
 * Round 20 (decision 6): when a refresh's records reach the table, when they are measured and when they are shown, so
 * the wait a scroll adds (click -> data -> shown) can be reported in numbers. `held` says the records waited for a
 * scroll to end.
 */
export function stageNote(what: 'data' | 'measured' | 'held' | 'shown', extra?: Record<string, unknown>) {
  const log = globals.__dtStageLog
  if (Array.isArray(log)) log.push({ at: Math.round(performance.now() * 10) / 10, what, ...extra })
}

/** Each fit's inputs and answer (the fit-path probes: where a fit stops short of its fixed point). */
export function fitNote(entry: () => Record<string, unknown>) {
  const log = globals.__dtFitLog
  if (Array.isArray(log)) log.push({ at: Math.round(performance.now() * 10) / 10, ...entry() })
}
