/**
 * Flow ribbons: from a stacked source bar on the left to each row of the list on the right. The list is the legend;
 * every ribbon lands centred on its row. Both ends leave horizontally (S-curve with control points at 46% and 56%).
 */

export interface RibbonItem {
  id: string | number
  /** Share of the total, 0–1. */
  share: number
  /** Any CSS colour, e.g. 'var(--rank-1)'. */
  color: string
}

export interface RibbonLayoutOptions {
  /** Row height of the list the ribbons land on. */
  rowH: number
  /** y of the first row's top. */
  rowTop: number
  /** Width of the ribbon area. */
  width: number
  /** Gap between ribbons at the source, px. */
  gap: number
}

export interface RibbonBand {
  id: string | number
  color: string
  /** Thickness. */
  th: number
  /** Source top y (left). */
  y0: number
  /** Landing top y (right). */
  yr: number
  /** Body path, closed. */
  d: string
  /** Top edge curve (open). */
  edge: string
}

/**
 * The gap between two neighbouring ribbons, as a closed shape: the lower ribbon's top curve under the upper ribbon's
 * bottom curve. Near the source it is exactly `gap` px tall; towards the list it opens into a wedge.
 */
export interface RibbonSeam {
  d: string
  /** Colours of the ribbon above and below. */
  above: string
  below: string
}

export interface RibbonLayout {
  bands: RibbonBand[]
  seams: RibbonSeam[]
  /** Source bar x range and landing bar x. */
  x0: number
  x1: number
  height: number
}

/** Thinnest ribbon drawn, so a tiny share still reads. */
export const MIN_TH = 1.5
/** Width of the source bar. */
export const SRC_W = 6
/** Width of the landing bar. */
export const DST_W = 2

const f = (v: number) => Math.round(v * 100) / 100

function sPath(x0: number, ya: number, x1: number, yb: number, ca: number, cb: number): string {
  return `M${f(x0)},${f(ya)}C${f(ca)},${f(ya)} ${f(cb)},${f(yb)} ${f(x1)},${f(yb)}`
}

/** Closed band between two S-curves: top from (x0, y0) to (x1, yr), bottom offset by `th`. */
function band(x0: number, x1: number, y0: number, yr: number, th: number, ca: number, cb: number): string {
  return (
    `${sPath(x0, y0, x1, yr, ca, cb)}L${f(x1)},${f(yr + th)}` +
    `C${f(cb)},${f(yr + th)} ${f(ca)},${f(y0 + th)} ${f(x0)},${f(y0 + th)}Z`
  )
}

export function ribbonLayout(items: readonly RibbonItem[], o: RibbonLayoutOptions): RibbonLayout {
  const n = items.length
  const { rowH, rowTop: top, width: W, gap } = o
  const x0 = SRC_W
  const x1 = W - 3
  const height = top + n * rowH
  if (!n) return { bands: [], seams: [], x0, x1, height }
  const maxShare = Math.max(0.0001, ...items.map((m) => m.share))
  /* The thickest ribbon takes 82% of a row; the stack never outgrows the list. */
  const src = Math.min((rowH * 0.82) / maxShare, n * rowH - gap * (n - 1) - 8)
  const total = items.reduce((a, m) => a + Math.max(MIN_TH, src * m.share), 0) + gap * (n - 1)
  let cum = top + (n * rowH - total) / 2
  const ca = x0 + (x1 - x0) * 0.46
  const cb = x0 + (x1 - x0) * 0.56
  const bands = items.map((m, i) => {
    const th = Math.max(MIN_TH, src * m.share)
    const y0 = cum
    const yr = top + i * rowH + (rowH - th) / 2
    cum += th + gap
    return {
      id: m.id,
      color: m.color,
      th,
      y0,
      yr,
      d: band(x0, x1, y0, yr, th, ca, cb),
      edge: sPath(x0, y0, x1, yr, ca, cb)
    }
  })
  const seams: RibbonSeam[] = []
  for (let i = 0; i + 1 < bands.length; i++) {
    const a = bands[i]
    const b = bands[i + 1]
    const ya = a.y0 + a.th
    const yra = a.yr + a.th
    seams.push({
      d:
        `${sPath(x0, ya, x1, yra, ca, cb)}L${f(x1)},${f(b.yr)}` +
        `C${f(cb)},${f(b.yr)} ${f(ca)},${f(b.y0)} ${f(x0)},${f(b.y0)}Z`,
      above: a.color,
      below: b.color
    })
  }
  return { bands, seams, x0, x1, height }
}
