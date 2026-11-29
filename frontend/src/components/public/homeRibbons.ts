/**
 * The geometry of the home page's ribbon field (HomeRibbons.vue): bands spread over the height on the left converge,
 * keeping their thickness, into one packed stack at `landX` (sankey links with horizontal tangents at both ends, the
 * control points at the middle of the run, as d3-sankey's linkHorizontal). `k` is the band's share of the ink, the
 * thickest band the strongest.
 */
export interface RibbonBand {
  /** Closed outline of the band. */
  body: string
  /** The band's top edge only (a hairline drawn over the fill). */
  edge: string
  /** Ink weight 0–1. */
  k: number
}

export interface RibbonField {
  ribbons: RibbonBand[]
  /** The landing: a short vertical stroke where the bands meet. */
  land: string
  /** The one line leaving the landing to the right edge. */
  out: string
}

const THICKNESS = [40, 32, 26, 21, 16, 12]
const SOURCE_TOPS = [40, 146, 248, 344, 444, 548]
const PACK_GAP = 3

const r1 = (n: number) => Math.round(n * 10) / 10

export function ribbonGeometry({ width, height, landX }: { width: number; height: number; landX: number }): RibbonField {
  const total = THICKNESS.reduce((a, b) => a + b, 0) + PACK_GAP * (THICKNESS.length - 1)
  const packTop = (height - total) / 2 + height * 0.04
  const mid = landX / 2
  const max = Math.max(...THICKNESS)
  let y = packTop
  const ribbons = THICKNESS.map((t, i) => {
    const s0 = SOURCE_TOPS[i]
    const s1 = s0 + t
    const t0 = y
    const t1 = y + t
    y = t1 + PACK_GAP
    const top = `M0 ${r1(s0)} C${r1(mid)} ${r1(s0)} ${r1(mid)} ${r1(t0)} ${landX} ${r1(t0)}`
    const body = `${top} L${landX} ${r1(t1)} C${r1(mid)} ${r1(t1)} ${r1(mid)} ${r1(s1)} 0 ${r1(s1)} Z`
    return { body, edge: top, k: r1(0.55 + 0.45 * (t / max)) }
  })
  const landTop = r1(packTop)
  const landBottom = r1(y - PACK_GAP)
  const outY = r1((landTop + landBottom) / 2)
  return {
    ribbons,
    land: `M${landX} ${landTop} L${landX} ${landBottom}`,
    out: `M${landX} ${outY} L${width} ${outY}`
  }
}
