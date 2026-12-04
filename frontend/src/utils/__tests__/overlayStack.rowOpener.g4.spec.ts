import { afterEach, describe, expect, it } from 'vitest'

import { closeOverlay, openOverlay } from '../overlayStack'

// Round 11, G4, rewritten in round 19 (R4): rows are keyed by their record (DataTable's data-row-id), no longer reused by
// place. A layer opened from a control in a row returns focus to that control while it is there, wherever its row went
// (records arriving above it, a sort); when the control was re-rendered, to its copy in the record's own row, never to
// the same control of another record; and to no row at all once the record has left the page.
afterEach(() => {
  document.body.innerHTML = ''
})

function table(keys: string[]) {
  const app = document.createElement('main')
  app.id = 'app'
  const body = document.createElement('tbody')
  for (const key of keys) {
    const tr = document.createElement('tr')
    tr.dataset.rowId = key
    const button = document.createElement('button')
    button.dataset.testid = 'tip'
    tr.appendChild(button)
    body.appendChild(tr)
  }
  app.appendChild(body)
  document.body.appendChild(app)
  return body
}
const tip = (key: string) => document.querySelector<HTMLButtonElement>(`tr[data-row-id="${key}"] [data-testid="tip"]`)!

function dialog() {
  const root = document.createElement('div')
  const panel = document.createElement('section')
  panel.tabIndex = -1
  root.appendChild(panel)
  document.body.appendChild(root)
  const token = Symbol('dialog')
  return { open: () => { openOverlay(token, { root: () => root, panel: () => panel, modal: false }); panel.focus() }, close: () => closeOverlay(token) }
}

/** A record's row as DataTable keys it: inserted above `before` (null: at the end). */
function row(body: HTMLElement, key: string, before: Element | null = null) {
  const tr = document.createElement('tr')
  tr.dataset.rowId = key
  const button = document.createElement('button')
  button.dataset.testid = 'tip'
  tr.appendChild(button)
  body.insertBefore(tr, before)
  return tr
}

describe('focus back into the opener\'s record', () => {
  it('returns to the opener itself after records arrived above its row', () => {
    const body = table(['a', 'b'])
    const opener = tip('b')
    opener.focus()
    const layer = dialog()
    layer.open()
    // A refresh brings two records on top: rows are inserted above, the opener's row is untouched.
    row(body, 'd', body.firstElementChild)
    row(body, 'c', body.firstElementChild)
    layer.close()
    expect(document.activeElement).toBe(opener)
    expect(opener.closest('tr')!.dataset.rowId).toBe('b')
  })

  it('returns to the opener after a sort moved its row', () => {
    const body = table(['a', 'b', 'c'])
    const opener = tip('a')
    opener.focus()
    const layer = dialog()
    layer.open()
    body.appendChild(opener.closest('tr')!)
    layer.close()
    expect(document.activeElement).toBe(opener)
  })

  it('goes to the re-rendered opener in its record\'s row, not to the same control of a record above it', () => {
    const body = table(['a', 'b'])
    tip('b').focus()
    const layer = dialog()
    layer.open()
    // The opener's cell re-renders (a new element with the same data-*), and a record arrives on top: the first
    // [data-testid="tip"] in the page is now the new record's.
    const own = body.querySelector<HTMLElement>('tr[data-row-id="b"]')!
    const copy = document.createElement('button')
    copy.dataset.testid = 'tip'
    own.replaceChildren(copy)
    row(body, 'z', body.firstElementChild)
    layer.close()
    expect(document.activeElement).toBe(copy)
    expect(document.activeElement).not.toBe(tip('z'))
  })

  it('stays out of other records\' rows when the record has left the page', () => {
    const body = table(['a', 'b'])
    tip('a').focus()
    const layer = dialog()
    layer.open()
    // A refresh: a and b leave, c and d arrive.
    body.replaceChildren()
    row(body, 'c')
    row(body, 'd')
    layer.close()
    expect((document.activeElement as HTMLElement).closest('tr')).toBeNull()
  })

  it('does not count a row element that came to show another record as the opener\'s (a table outside DataTable)', () => {
    const body = table(['a', 'b'])
    const opener = tip('a')
    opener.focus()
    const layer = dialog()
    layer.open()
    const [first, second] = body.querySelectorAll('tr')
    first.dataset.rowId = 'b'
    second.dataset.rowId = 'a'
    layer.close()
    expect(document.activeElement).toBe(tip('a'))
    expect(document.activeElement).not.toBe(opener)
  })

  it('leaves openers outside any row as they were', () => {
    table(['a'])
    const outside = document.createElement('button')
    outside.dataset.testid = 'tip'
    document.getElementById('app')!.appendChild(outside)
    outside.focus()
    const layer = dialog()
    layer.open()
    layer.close()
    expect(document.activeElement).toBe(outside)
  })
})
