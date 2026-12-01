// Round 11 (A0 P2-05): on the admin usage page the insight paper and the list paper are one sheet — no gap, no second
// edge or corner between them; the seam is one faded hairline. Read from the app's real CSS (usage.css).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyAppStyles, setTheme } from '@/__tests__/helpers/appStyles'

let removeStyles: (() => void) | null = null
afterEach(() => {
  removeStyles?.()
  removeStyles = null
  document.body.innerHTML = ''
})

const sheet = (joined: boolean) => {
  const host = document.createElement('main')
  host.innerHTML = joined
    ? '<section class="paper ux ux--joined"></section><section class="paper ux-list ux-list--joined"></section>'
    : '<section class="paper ux"></section><section class="paper ux-list"></section>'
  document.body.appendChild(host)
  return [...host.children] as HTMLElement[]
}

describe.each(['light', 'dark'] as const)('usage papers as one sheet (%s)', (theme) => {
  it('joins the list to the insight without a gap or inner corners', async () => {
    const [, apart] = sheet(false)
    const [top, list] = sheet(true)
    setTheme(theme)
    removeStyles = await applyAppStyles({ files: ['components/admin/usage/usage.css'] })
    // two plain papers stand apart (the page's paper gap)…
    expect(parseFloat(getComputedStyle(apart).marginTop)).toBeGreaterThan(0)
    // …the joined pair does not, and meets with square corners and one seam
    expect(getComputedStyle(list).marginTop).toBe('0px')
    expect(getComputedStyle(top).borderBottomLeftRadius).toBe('0px')
    expect(getComputedStyle(top).borderBottomRightRadius).toBe('0px')
    expect(getComputedStyle(list).borderTopLeftRadius).toBe('0px')
    expect(getComputedStyle(list).borderTopRightRadius).toBe('0px')
    expect(getComputedStyle(top).borderBottomWidth).toBe('0px')
    expect(getComputedStyle(list).borderTopWidth).toBe('0px')
  })
})

describe('the admin usage view uses the joined sheet', () => {
  it('marks the insight and the list papers as joined', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/views/admin/UsageView.vue'), 'utf8')
    expect(source).toMatch(/<UsageInsightPaper\s+class="ux--joined"/)
    expect(source).toContain('class="paper ux-list ux-list--joined"')
  })
})
