import { afterEach, describe, expect, it } from 'vitest'

import { closeOverlay, openOverlay } from '../overlayStack'

// Round 11, G4: a table that reuses its rows (DataTable reuseRows) writes another record into the same elements. A layer
// opened from a control in a row returns focus to that record's row (data-row-id), never to the control now showing
// another record, and never to the same control of a different record.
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

describe('focus back into the opener\'s record', () => {
  it('goes to the record\'s own row once its row element shows another record', () => {
    const body = table(['a', 'b'])
    const opener = tip('a')
    opener.focus()
    const layer = dialog()
    layer.open()
    // The rows are reused: the first row now shows b, the second a.
    const [first, second] = body.querySelectorAll('tr')
    first.dataset.rowId = 'b'
    second.dataset.rowId = 'a'
    layer.close()
    expect(document.activeElement).toBe(tip('a'))
    expect(document.activeElement).not.toBe(opener)
  })

  it('stays out of other records\' rows when the record has left the page', () => {
    const body = table(['a', 'b'])
    tip('a').focus()
    const layer = dialog()
    layer.open()
    body.querySelectorAll('tr').forEach((tr, i) => { tr.dataset.rowId = ['c', 'd'][i] })
    layer.close()
    expect((document.activeElement as HTMLElement).closest('tr')).toBeNull()
  })

  it('returns to the opener itself while its row keeps its record (rows kept by record, as before)', () => {
    table(['a', 'b'])
    const opener = tip('b')
    opener.focus()
    const layer = dialog()
    layer.open()
    layer.close()
    expect(document.activeElement).toBe(opener)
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
