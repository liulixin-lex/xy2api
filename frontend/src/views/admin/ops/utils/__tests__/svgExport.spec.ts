import { afterEach, describe, expect, it, vi } from 'vitest'
import { downloadSvgPng, svgDocument } from '../svgExport'

const SVG_NS = 'http://www.w3.org/2000/svg'
/** A chart-like SVG built in the SVG namespace, as the chart components build theirs. */
function chartSvg() {
  const svg = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement
  const g = document.createElementNS(SVG_NS, 'g')
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', 'M0 0 L10 10')
  const text = document.createElementNS(SVG_NS, 'text')
  text.textContent = '12:00 & <p50>'
  g.append(path, text)
  svg.append(g)
  document.body.append(svg)
  return svg
}
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

/* Review item 14: the saved SVG must be a well-formed standalone document, and a failure must not vanish. */
describe('chart SVG export', () => {
  it('writes one namespace declaration and reads back with a strict XML parser', () => {
    const xml = svgDocument(chartSvg(), 320, 180)
    expect(xml.match(/xmlns=/g)).toHaveLength(1)
    // jsdom's XML parsing is saxes, a strict parser: a repeated attribute gives a parsererror document.
    const doc = new DOMParser().parseFromString(xml, 'image/svg+xml')
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0)
    expect(doc.documentElement.namespaceURI).toBe(SVG_NS)
    expect(doc.documentElement.getAttribute('width')).toBe('320')
    expect(doc.getElementsByTagName('text')[0]?.textContent).toBe('12:00 & <p50>')
    expect(doc.getElementsByTagName('path')[0]?.getAttribute('style')).toContain('stroke:')
  })

  it('rejects when the image cannot be decoded, so the caller can report it', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:chart')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const RealImage = globalThis.Image
    class FailingImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) { queueMicrotask(() => this.onerror?.()) }
    }
    globalThis.Image = FailingImage as unknown as typeof Image
    try {
      await expect(downloadSvgPng(chartSvg(), 'x.png')).rejects.toThrow('svg image failed to load')
      expect(revoke).toHaveBeenCalledWith('blob:chart')
    } finally {
      globalThis.Image = RealImage
    }
  })
})
