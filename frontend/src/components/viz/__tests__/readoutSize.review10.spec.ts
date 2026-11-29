/**
 * Round 10: chart text is legible. Axis labels are 11px (--fs-axis); everything the chart reads out on the plot — the
 * cursor's value and time chips, a threshold's tag, a histogram's counts, its focus pill and its percentile labels —
 * is at least 12px (--fs-micro), and the chips are tall enough for it.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CHIP_BASE, CHIP_H, yChipBox } from '../core/ticks'

const css = readFileSync(resolve(__dirname, '../viz.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The font size a rule sets (font-size or the font shorthand), as written. */
function sizeOf(selector: string): string | null {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const rule = css.match(new RegExp(`(?:^|[},])\\s*${esc}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, 'm'))
  if (!rule) return null
  const fs = rule[1].match(/font-size:\s*([^;]+);/)
  if (fs) return fs[1].trim()
  const font = rule[1].match(/font:\s*\d+\s+([^/\s]+(?:\([^)]*\))?)\//)
  return font ? font[1].trim() : null
}

describe('chart read-outs (round 10)', () => {
  it('draws axis labels at the axis size', () => {
    expect(sizeOf('.xy-axis-label')).toBe('var(--fs-axis, 11px)')
  })

  it.each(['.xy-limit__tag', '.xy-xchip text', '.xy-pmark__label', '.xy-pill text', '.xy-bar__val'])('reads %s out at 12px or more', (sel) => {
    expect(sizeOf(sel)).toBe('var(--fs-micro, 12px)')
  })

  it('keeps 3px of chip above and below 12px digits', () => {
    expect(CHIP_H).toBeGreaterThanOrEqual(18)
    expect(CHIP_BASE).toBeGreaterThan(12)
    expect(CHIP_H - CHIP_BASE).toBeGreaterThanOrEqual(4)
    expect(yChipBox(50, 10, 700).h).toBe(CHIP_H)
  })
})
