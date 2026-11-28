/**
 * The frame every time chart shares: measured width, geometry, the cursor (pointer, touch, keyboard), membership in a
 * shared crosshair group, and exact label widths for read-out chips and tick give-way.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { bindPointer } from '../core/pointer'
import { crosshairGroup, releaseGroup, type CrosshairGroup } from '../core/crosshair'
import { clamp, indexAt, locate } from '../core/scale'
import { useTextProbe } from './probe'
import type { ChartGeom, Pad, ReadHow } from '../types'

/** Cursor values: ≥ 0 the pointer's bucket; REST: none (shows the resting bucket); OUT: shared cursor outside. */
export const REST = -1
export const OUT = -2

export interface CartesianOptions {
  host: Ref<HTMLElement | null>
  svg: Ref<SVGSVGElement | null>
  height: () => number
  pad: () => Partial<Pad> | undefined
  defaultPad: Pad
  /** Slots on the x axis (≥ 2). */
  n: () => number
  limit: () => number
  pin: () => number
  times: () => readonly number[] | undefined
  bucketMs: () => number | undefined
  group: () => string | undefined
  id: string
  keys: () => boolean
  /** No series has a sample: no cursor, no read-out, nothing published to the group (the grid alone shows). */
  empty?: () => boolean
  onRead: (i: number, how: ReadHow) => void
  onCursor: (i: number | null) => void
  onOut: () => void
}

let seq = 0
/** A document-unique id prefix for gradients, masks and clip paths inside one chart. */
export function vizUid(prefix = 'viz'): string {
  seq += 1
  return `${prefix}${seq}`
}

/** Width of an element, kept current with a ResizeObserver (600 when it cannot be measured). */
export function useWidth(el: Ref<HTMLElement | null>, fallback = 600) {
  const width = ref(0)
  let ro: ResizeObserver | null = null
  const read = () => {
    const w = el.value?.clientWidth ?? 0
    width.value = w > 0 ? w : fallback
  }
  onMounted(() => {
    read()
    if (typeof ResizeObserver === 'function' && el.value) {
      ro = new ResizeObserver(() => read())
      ro.observe(el.value)
    }
  })
  onBeforeUnmount(() => ro?.disconnect())
  return width
}

/** Width and height of an element (SVG included), kept current with a ResizeObserver. */
export function useSize(el: Ref<Element | null>, fallback: { w: number; h: number }) {
  const w = ref(0)
  const h = ref(0)
  let ro: ResizeObserver | null = null
  const read = () => {
    const r = el.value?.getBoundingClientRect()
    w.value = r && r.width > 0 ? r.width : fallback.w
    h.value = r && r.height > 0 ? r.height : fallback.h
  }
  onMounted(() => {
    read()
    if (typeof ResizeObserver === 'function' && el.value) {
      ro = new ResizeObserver(() => read())
      ro.observe(el.value)
    }
  })
  onBeforeUnmount(() => ro?.disconnect())
  return { w, h }
}

export function useCartesian(o: CartesianOptions) {
  const width = useWidth(o.host)
  const g = computed<ChartGeom>(() => {
    const p = { ...o.defaultPad, ...(o.pad() ?? {}) }
    return { W: width.value || 600, H: o.height(), L: p.l, R: p.r, T: p.t, B: p.b }
  })
  const cursor = ref(REST)
  /* Exact label widths (same font, weight and tabular digits as drawn). */
  const probe = useTextProbe(o.host)
  const measure = probe.measure

  let group: CrosshairGroup | null = null
  let offGroup: (() => void) | null = null
  let offPointer: (() => void) | null = null

  const noSamples = () => o.empty?.() ?? false

  function show(i: number, out = false) {
    if (out) {
      cursor.value = OUT
      o.onOut()
      return
    }
    // Nothing to read: no cursor drawn and no read-out sent (not even the resting bucket's), whoever asks
    if (noSamples()) {
      rest()
      return
    }
    cursor.value = i
    o.onRead(i >= 0 ? i : o.pin(), i >= 0 ? 'pointer' : 'pin')
    o.onCursor(i >= 0 ? i : null)
  }

  /** Back to rest without a read-out (the chart has nothing to read). */
  function rest() {
    if (cursor.value === REST) return
    cursor.value = REST
    o.onCursor(null)
  }

  function publish(i: number) {
    if (noSamples()) return
    const t = o.times()
    if (group && t && t[i] != null) group.publish(t[i], o.id)
    else show(i)
  }

  function leave() {
    if (group) group.leave(o.id)
    else show(REST)
  }

  function join(name: string | undefined) {
    offGroup?.()
    offGroup = null
    if (group) releaseGroup(group.name)
    group = null
    if (!name) return
    group = crosshairGroup(name)
    offGroup = group.add({
      id: o.id,
      locate: (ts) => locate(o.times(), o.bucketMs() ?? 0, ts),
      show: (i, ts) => show(i, ts != null && i < 0)
    })
  }

  onMounted(() => {
    join(o.group())
    const svg = o.svg.value
    if (!svg) return
    offPointer = bindPointer(svg, {
      index: (e) => {
        const r = svg.getBoundingClientRect()
        const geo = g.value
        return indexAt(e.clientX - r.left, o.n(), geo.L, geo.W - geo.R, o.limit())
      },
      move: (i) => {
        if (i >= 0) publish(i)
      },
      leave,
      keys: o.keys()
        ? (dir) => {
            if (noSamples()) return
            const base = cursor.value >= 0 ? cursor.value : o.pin()
            publish(clamp(base + dir, 0, Math.max(0, o.limit())))
          }
        : null
    })
  })
  watch(o.group, (name) => join(name))
  // The data emptied under an active cursor: drop it (a refill reads its resting bucket again, from the chart)
  watch(noSamples, (none) => {
    if (none) rest()
  })
  onBeforeUnmount(() => {
    offPointer?.()
    offGroup?.()
    if (group) releaseGroup(group.name)
  })

  return { width, g, cursor, measure, show }
}
