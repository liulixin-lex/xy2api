/**
 * Round 11 F3: the dashboard's "recent usage" time cell keeps the room of its longest form. A record of another day is
 * written "MM-DD HH:MM" (eleven characters); at 768 and 412 the cell was a fixed 64px and that form ran about 11px past
 * it into the model's column. Now the cell reserves eleven figures in its own face (no separator is wider than a figure)
 * and its column is sized by it, at every width; every row's cell is that wide, so the columns still line up, and the
 * not-yet-loaded rows hold the same room.
 *
 * The real component renders the records; userDashboard.css is compiled as production ships it (lightningcss, the
 * configured CSS target), its phone rules included (jsdom skips @media). Widths in a browser at six widths and both
 * themes are measured on the production build (设计规划/开发/F3/报告.md).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import UserRecentList from '../UserRecentList.vue'
import type { UsageLog } from '@/types'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const root = resolve(__dirname, '../../../../..')
const lightningcss = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))('lightningcss') as typeof import('lightningcss')
function cssTarget(): string[] {
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8')
  const match = config.match(/cssTarget:\s*\[([^\]]*)\]/)
  return match ? [...match[1].matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, b, v]) => `${b} ${v}`) : []
}
const css = lightningcss
  .transform({ filename: 'userDashboard.css', code: readFileSync(resolve(__dirname, '../userDashboard.css')), minify: true, targets: lightningcss.browserslistToTargets(cssTarget()) })
  .code.toString()

/** The inside of `@media <query>{…}` in minified CSS. */
function media(query: string): string {
  const at = css.indexOf(`@media ${query}{`)
  expect(at, query).toBeGreaterThanOrEqual(0)
  let depth = 0
  for (let i = css.indexOf('{', at); i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return css.slice(css.indexOf('{', at) + 1, i)
  }
  return ''
}
/** The declarations of the rules for exactly `selector` in a block of minified CSS (outside any @media when `block` is the sheet). */
function decls(block: string, selector: string): string {
  const flat = block.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
  return [...flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').map((s) => s.trim()).includes(selector)).map((m) => m[2]).join(';')
}
/** The first track of a grid-template-columns value. */
function firstTrack(d: string): string {
  const cols = /grid-template-columns:([^;]+)/.exec(d)?.[1] ?? ''
  const m = /^(minmax\([^)]*\)|[^\s]+)/.exec(cols.trim())
  return m ? m[1] : ''
}

const log = (id: number, at: Date): UsageLog =>
  ({ id, created_at: at.toISOString(), model: 'claude-sonnet-4-5', input_tokens: 1200, output_tokens: 340, actual_cost: 0.0123, total_cost: 0.015, api_key: { name: 'key-a' } }) as unknown as UsageLog

describe('the recent list’s time cell keeps the room of "MM-DD HH:MM" (round 11 F3)', () => {
  const today = new Date()
  const otherDay = new Date(today.getTime() - 2 * 24 * 3600e3)
  otherDay.setHours(23, 59, 0, 0)
  const w = mount(UserRecentList, { props: { rows: [log(1, today), log(2, otherDay)] } })
  const times = w.findAll('.ud-rec__t').map((t) => t.text())

  it('writes today’s record as HH:MM and another day’s as MM-DD HH:MM', () => {
    expect(times[0]).toMatch(/^\d\d:\d\d$/)
    expect(times[1]).toMatch(/^\d\d-\d\d \d\d:\d\d$/)
  })

  it('reserves the longest form’s figures in the cell’s own face, and never cuts or wraps it', () => {
    const t = decls(css, '.ud-rec__t')
    const ch = /min-width:(\d+(?:\.\d+)?)ch/.exec(t)
    expect(ch, t).not.toBeNull()
    expect(Number(ch![1])).toBeGreaterThanOrEqual(Math.max(...times.map((x) => x.length)))
    expect(t).toMatch(/white-space:nowrap/)
    expect(t).not.toMatch(/overflow:hidden|text-overflow/)
    // its face: the figures' (the "num" class), so the ch is a figure's width
    expect(w.get('.ud-rec__t').classes()).toContain('num')
  })

  it('sizes the time column by that cell on the desktop (never under its 92px) and on phones (no fixed 64px)', () => {
    // Round 18 (G1, G2): the tracks live on the list (every row a subgrid of it), so each column is as wide as its widest
    // value: time | model | key | Token | charge; Token and the charge by their figures (no fixed 76px / 132px)
    const desk = firstTrack(decls(css, '.ud-rec__rows'))
    expect(desk).toMatch(/^minmax\(92px,max-content\)$/)
    const tracks = /grid-template-columns:([^;]+)/.exec(decls(css, '.ud-rec__rows'))![1].trim()
    expect(tracks.replace(/\s+/g, ' ')).toBe('minmax(92px,max-content) minmax(0,1fr) fit-content(180px) max-content max-content'.replace(/,\s*/g, ','))
    expect(decls(css, '.ud-rec__row')).toMatch(/grid-template-columns:subgrid/)
    // the phone rule (max-width: 820px, which the CSS target writes as a range)
    expect(firstTrack(decls(media('(width<=820px)'), '.ud-rec__row'))).toBe('max-content')
  })

  it('writes the model and the key it used in two cells of their own (round 18, G1)', () => {
    const w = mount(UserRecentList, { props: { rows: [{ ...log(1, new Date()), model: 'claude-opus-4-1', api_key: { name: 'CI key' } } as unknown as UsageLog] } })
    const row = w.get('[data-testid="ud-recent-row"]')
    expect(row.get('[data-testid="ud-recent-model"]').text().replace(/\u200b/g, '')).toBe('claude-opus-4-1')
    expect(row.get('[data-testid="ud-recent-key"]').text().replace(/\u200b/g, '')).toBe('CI key')
    expect(row.find('.ud-rec__nm').exists()).toBe(false)
    w.unmount()
  })

  it('the not-yet-loaded rows hold the same cell, so the list does not move when the records arrive', () => {
    const hold = mount(UserRecentList, { props: { rows: null } })
    const cells = hold.findAll('[data-testid="ud-recent-hold"] .ud-rec__t')
    expect(cells.length).toBeGreaterThan(0)
    for (const c of cells) expect(c.classes()).toEqual(expect.arrayContaining(['ud-rec__t', 'num']))
    hold.unmount()
  })
})
