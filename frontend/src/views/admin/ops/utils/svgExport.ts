/**
 * Saves a chart's SVG as a PNG. The chart draws with theme variables and stylesheet rules, which a standalone image
 * cannot resolve, so every element's computed paint is written inline first; the paper's colour goes underneath.
 * The namespace declaration is the serializer's own (the clone is an SVG-namespace element): writing an `xmlns`
 * attribute by hand would come out twice and the image would not parse. A failure rejects, so the caller can say so.
 */
const PROPS = [
  'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin',
  'opacity', 'visibility', 'display', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'text-anchor',
  'dominant-baseline', 'stop-color', 'stop-opacity', 'font-variant-numeric'
]

export function inlineSvg(svg: SVGSVGElement): SVGSVGElement {
  const clone = svg.cloneNode(true) as SVGSVGElement
  const src = [svg, ...Array.from(svg.querySelectorAll<SVGElement>('*'))]
  const dst = [clone, ...Array.from(clone.querySelectorAll<SVGElement>('*'))]
  src.forEach((el, i) => {
    const cs = getComputedStyle(el)
    const style = PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';')
    dst[i]?.setAttribute('style', style)
  })
  return clone
}

/** The standalone SVG document for a chart: inline paint, its size, one namespace declaration. */
export function svgDocument(svg: SVGSVGElement, w: number, h: number): string {
  const clone = inlineSvg(svg)
  clone.setAttribute('width', String(w))
  clone.setAttribute('height', String(h))
  return new XMLSerializer().serializeToString(clone)
}

function paperColor(el: Element): string {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const bg = getComputedStyle(n).backgroundColor
    if (bg && bg !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(bg)) return bg
  }
  return getComputedStyle(document.body).backgroundColor || '#fff'
}

export async function downloadSvgPng(svg: SVGSVGElement, filename: string, scale = 2): Promise<void> {
  const box = svg.getBoundingClientRect()
  const w = Math.max(1, Math.round(box.width))
  const h = Math.max(1, Math.round(box.height))
  const url = URL.createObjectURL(new Blob([svgDocument(svg, w, h)], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('svg image failed to load'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = w * scale
    canvas.height = h * scale
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas 2d context unavailable')
    ctx.scale(scale, scale)
    ctx.fillStyle = paperColor(svg)
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)
    const a = document.createElement('a')
    a.href = canvas.toDataURL('image/png')
    a.download = filename
    a.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}
