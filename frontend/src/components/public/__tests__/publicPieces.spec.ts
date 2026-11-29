import { describe, expect, it } from 'vitest'
import { splitBrandName } from '../brandName'
import { ribbonGeometry } from '../homeRibbons'

describe('splitBrandName', () => {
  it('sets a trailing AI apart, keeping the space before it in the lead', () => {
    expect(splitBrandName('GGUU AI')).toEqual({ lead: 'GGUU ', accent: 'AI' })
    expect(splitBrandName('NovaAI')).toEqual({ lead: 'Nova', accent: 'AI' })
  })

  it('leaves a name without a trailing AI whole', () => {
    expect(splitBrandName('XY2API')).toEqual({ lead: 'XY2API', accent: '' })
    expect(splitBrandName('AI 网关')).toEqual({ lead: 'AI 网关', accent: '' })
  })
})

describe('ribbonGeometry', () => {
  const field = ribbonGeometry({ width: 1000, height: 640, landX: 820 })
  const numbers = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)

  it('lands every band at the landing line, stacked without overlap and keeping its thickness', () => {
    let previousBottom = -Infinity
    for (const band of field.ribbons) {
      const n = numbers(band.body)
      const sourceTop = n[1]
      const landTop = n[7]
      const landBottom = n[9]
      const sourceBottom = n[n.length - 1]
      expect(n[6]).toBe(820)
      expect(landTop).toBeGreaterThan(previousBottom)
      expect(landBottom - landTop).toBeCloseTo(sourceBottom - sourceTop, 5)
      previousBottom = landBottom
    }
  })

  it('draws the landing over the whole stack and one line out to the right edge', () => {
    const [x0, top, x1, bottom] = numbers(field.land)
    expect(x0).toBe(820)
    expect(x1).toBe(820)
    expect(top).toBe(numbers(field.ribbons[0].body)[7])
    expect(bottom).toBe(numbers(field.ribbons[field.ribbons.length - 1].body)[9])
    const [ox0, oy0, ox1, oy1] = numbers(field.out)
    expect([ox0, ox1]).toEqual([820, 1000])
    expect(oy0).toBe(oy1)
    expect(oy0).toBeGreaterThan(top)
    expect(oy0).toBeLessThan(bottom)
  })
})
