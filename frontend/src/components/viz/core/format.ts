/** Formats the charts need on their own (pages pass their own formatters for everything else). */

/** 850ms · 3.82s · 12.4s · 1m 27s · 2h 5m (the prototype's XY.num.dur). Missing values read "—". */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 10) return `${s.toFixed(2)}s`
  if (s < 60) return `${s.toFixed(1)}s`
  const m = Math.floor(s / 60)
  const r = Math.round(s - m * 60)
  if (m < 60) return `${m}m${r ? ` ${r}s` : ''}`
  const hh = Math.floor(m / 60)
  const mm = m - hh * 60
  return `${hh}h${mm ? ` ${mm}m` : ''}`
}
