/**
 * A cursor shared by time value across the charts of one group (e.g. the ops throughput, error and switch charts).
 * Charts may differ in range and bucket size; a time outside a chart's range hides that chart's rule (it does not jump
 * back to its resting bucket). Pointer moves are batched to one apply per animation frame; leaving waits 100ms so
 * crossing the gap between two charts does not flicker.
 */
import { locate } from './scale'

export interface CrosshairMember {
  id: string
  /** Bucket index for time `ts`, or -1 when outside this member's range. */
  locate(ts: number): number
  /**
   * i ≥ 0: in this member's bucket i; i = -1 with ts set: outside this member's range (hide the rule);
   * ts = null: the pointer left (return to the resting bucket).
   */
  show(i: number, ts: number | null, source: string | null): void
}

export type CrosshairListener = (ts: number | null, source: string | null) => void

export class CrosshairGroup {
  ts: number | null = null
  source: string | null = null
  private members: CrosshairMember[] = []
  private subs: CrosshairListener[] = []
  private raf = 0
  private pending: { ts: number | null; src: string | null } | null = null
  private leaveT: ReturnType<typeof setTimeout> | undefined

  constructor(readonly name: string) {}

  add(m: CrosshairMember): () => void {
    this.members.push(m)
    return () => {
      const i = this.members.indexOf(m)
      if (i >= 0) this.members.splice(i, 1)
    }
  }

  subscribe(fn: CrosshairListener): () => void {
    this.subs.push(fn)
    return () => {
      const i = this.subs.indexOf(fn)
      if (i >= 0) this.subs.splice(i, 1)
    }
  }

  get size(): number {
    return this.members.length + this.subs.length
  }

  publish(ts: number | null, source: string | null): void {
    clearTimeout(this.leaveT)
    this.pending = { ts, src: source }
    if (this.raf) return
    if (typeof requestAnimationFrame !== 'function') {
      this.flush()
      return
    }
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.flush()
    })
  }

  leave(source: string | null, delay = 100): void {
    clearTimeout(this.leaveT)
    this.leaveT = setTimeout(() => this.dispatch(null, source), delay)
  }

  clear(): void {
    clearTimeout(this.leaveT)
    if (this.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.raf)
    this.raf = 0
    this.pending = null
    this.dispatch(null, null)
  }

  private flush(): void {
    const p = this.pending
    this.pending = null
    if (p) this.dispatch(p.ts, p.src)
  }

  private dispatch(ts: number | null, src: string | null): void {
    this.ts = ts
    this.source = src
    for (const m of [...this.members]) {
      const i = ts == null ? -1 : m.locate(ts)
      m.show(i, ts, src)
    }
    for (const fn of [...this.subs]) fn(ts, src)
  }
}

const groups = new Map<string, CrosshairGroup>()

/** The named group, created on first use. */
export function crosshairGroup(name: string): CrosshairGroup {
  let g = groups.get(name)
  if (!g) {
    g = new CrosshairGroup(name)
    groups.set(name, g)
  }
  return g
}

/** Drop a group once nobody is in it (called by members as they unmount). */
export function releaseGroup(name: string): void {
  const g = groups.get(name)
  if (g && g.size === 0) {
    g.clear()
    groups.delete(name)
  }
}

/** A member locator over bucket starts. */
export function timeLocator(times: () => readonly number[] | null | undefined, bucketMs: () => number) {
  return (ts: number) => locate(times(), bucketMs(), ts)
}
