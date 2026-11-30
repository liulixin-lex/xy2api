import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/* Round 10 review sweep (English, 980px touch): "Avg time 11.2s site-wide" in a dashboard KPI cell ran 5px past the
   cell, which clips it. A part wraps as a whole; a part longer than its cell breaks before its qualifier, and the
   value and the qualifier themselves never break. */
const kit = readFileSync(resolve(__dirname, '../theme/kit.css'), 'utf8')

describe('KPI sub-line parts wrap inside their cell (round 10 review)', () => {
  it('lets a part break between its words but keeps the value and the qualifier whole', () => {
    expect(kit).toContain('.kpi__sub > span { white-space: normal; }')
    expect(kit).toContain('.kpi__sub > span > b, .kpi__q { white-space: nowrap; }')
    expect(kit).not.toContain('.kpi__sub > span { white-space: nowrap; }')
  })
})
