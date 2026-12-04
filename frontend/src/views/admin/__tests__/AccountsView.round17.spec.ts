import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Round 17 (#6, #7): the accounts table's headers for today's stats and the capacity are their names alone, and the
// capacity's is centred over its centred cell. Read from the view's source: mounting the whole view for two header
// slots would test the shared table more than these lines.
const source = readFileSync(resolve(__dirname, '../AccountsView.vue'), 'utf8')
const slot = (name: string) => {
  const at = source.indexOf(`<template #${name}="{ column }">`)
  return at < 0 ? null : source.slice(at, source.indexOf('</template>', at))
}

describe('AccountsView headers (round 17)', () => {
  it('names today\'s stats with one name, "今日统计", not round 10\'s two lines of four', () => {
    const today = slot('header-today_stats')!
    expect(today).toMatch(/<span data-test="today-head">\{\{ column\.label \}\}<\/span>/)
    expect(today).not.toMatch(/todayRequestsHead|todayCost|ahead/)
    expect(source).not.toMatch(/\.ahead--grid|\.ahead__k|todayRequestsHead/)
  })

  // Round 18 (G3): the capacity's name alone, right-aligned over its right-aligned figures (round 17 centred both).
  it('names the capacity "容量" alone, right-aligned with its figures (Column.align)', () => {
    const capacity = slot('header-capacity')!
    expect(capacity).toMatch(/<span class="acc-capacity-label" data-test="capacity-head">\{\{ column\.label \}\}<\/span>/)
    expect(capacity).not.toMatch(/capacity\.labels\.concurrency/)
    expect(source).toMatch(/const ALIGN: Record<string, 'right'> = \{ capacity: 'right'/)
    expect(source).toMatch(/\.\.\.\(ALIGN\[column\.key\] \? \{ align: ALIGN\[column\.key\] \} : \{\}\)/)
    expect(source).not.toMatch(/capacity: ' text-center'/)
    // R-render #16: the label ends where the figures do, inside the capsule's 7px trailing padding.
    expect(source).toMatch(/\.acc-capacity-label \{\s*margin-inline-end: 7px;/)
  })
})
