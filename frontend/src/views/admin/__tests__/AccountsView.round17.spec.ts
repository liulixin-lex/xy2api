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

  it('names the capacity "容量" alone, centred (text-center on the column centres the shared header too)', () => {
    const capacity = slot('header-capacity')!
    expect(capacity).toMatch(/<span data-test="capacity-head">\{\{ column\.label \}\}<\/span>/)
    expect(capacity).not.toMatch(/capacity\.labels\.concurrency/)
    expect(source).toMatch(/const COLUMN_ALIGN: Record<string, string> = \{ actions: ' text-right', capacity: ' text-center' \}/)
    expect(source).toMatch(/class: `acol acol-\$\{column\.key\}\$\{COLUMN_ALIGN\[column\.key\] \?\? ''\}`/)
  })
})
