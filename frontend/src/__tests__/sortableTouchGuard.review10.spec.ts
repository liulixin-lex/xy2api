/**
 * Round 10 (T7, smoothness): SortableJS (inside vue-draggable-plus) must not put a non-passive touchmove listener on the
 * whole document. The installed package is loaded for real, once as shipped and once through the build's patch
 * (vite-plugins/sortableTouchGuard.ts), and every touch listener it registers is recorded.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { patchSortableTouchGuard } from '../../vite-plugins/sortableTouchGuard'

const root = resolve(__dirname, '../..')
const DIST = resolve(root, 'node_modules/vue-draggable-plus/dist/vue-draggable-plus.js')
// Next to node_modules so the module's own `import … from "vue"` resolves as it does in the app.
const TMP = resolve(root, 'node_modules/.cache/xy-r10-sortable')

interface Reg { target: EventTarget; type: string; passive: unknown; on: boolean }
let log: Reg[] = []
const add = EventTarget.prototype.addEventListener
const remove = EventTarget.prototype.removeEventListener

beforeEach(() => {
  log = []
  EventTarget.prototype.addEventListener = function (type: string, fn: EventListenerOrEventListenerObject | null, opts?: boolean | AddEventListenerOptions) {
    if (type === 'touchmove') log.push({ target: this, type, passive: typeof opts === 'object' ? opts.passive : undefined, on: true })
    return add.call(this, type, fn, opts)
  }
  EventTarget.prototype.removeEventListener = function (type: string, fn: EventListenerOrEventListenerObject | null, opts?: boolean | EventListenerOptions) {
    if (type === 'touchmove') log.push({ target: this, type, passive: undefined, on: false })
    return remove.call(this, type, fn, opts)
  }
})
afterEach(() => {
  EventTarget.prototype.addEventListener = add
  EventTarget.prototype.removeEventListener = remove
})

let n = 0
/** Imports a copy of the package's ESM build (fresh module instance each time), optionally patched. */
async function load(patched: boolean) {
  const code = readFileSync(DIST, 'utf8')
  mkdirSync(TMP, { recursive: true })
  const file = resolve(TMP, `vdp-${patched ? 'patched' : 'shipped'}-${process.pid}-${++n}.mjs`)
  writeFileSync(file, patched ? patchSortableTouchGuard(code) : code)
  return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as typeof import('vue-draggable-plus')
}

const blockingOn = (target: EventTarget) => log.filter((r) => r.on && r.target === target && r.passive === false)

describe('SortableJS touch guard (round 10, T7)', () => {
  it('as shipped, blocks every touch on the page (the probe sees the problem)', async () => {
    await load(false)
    expect(blockingOn(document).length).toBe(1)
  })

  it('through the build patch, leaves the document alone and guards each list while it exists', async () => {
    const { useDraggable } = await load(true)
    expect(blockingOn(document)).toEqual([])

    const list = document.createElement('ul')
    list.innerHTML = '<li>a</li><li>b</li>'
    document.body.appendChild(list)
    const sortable = useDraggable(list, [], { immediate: false })
    sortable.start(list)
    expect(blockingOn(list).length).toBe(1)

    sortable.destroy()
    expect(log.filter((r) => !r.on && r.target === list).length).toBeGreaterThanOrEqual(1)
    expect(blockingOn(document)).toEqual([])
    list.remove()
  })

  it('still cancels the moves of a touch that starts in a list while a drag is on', async () => {
    const { useDraggable } = await load(true)
    const list = document.createElement('ul')
    list.innerHTML = '<li>a</li><li>b</li>'
    document.body.appendChild(list)
    const sortable = useDraggable(list, [], { immediate: false })
    sortable.start(list)
    // Sortable.active is set while a drag runs; the guard reads it (and the wait before a drag) at the time of the move.
    const Sortable = (list as unknown as Record<string, { constructor: { active: unknown } }>)[Object.keys(list).find((k) => k.startsWith('Sortable'))!]
    Sortable.constructor.active = {}
    const move = new Event('touchmove', { bubbles: true, cancelable: true })
    list.firstElementChild!.dispatchEvent(move)
    expect(move.defaultPrevented).toBe(true)
    Sortable.constructor.active = null
    const idle = new Event('touchmove', { bubbles: true, cancelable: true })
    list.firstElementChild!.dispatchEvent(idle)
    expect(idle.defaultPrevented).toBe(false)
    sortable.destroy()
    list.remove()
  })

  it('stops the build if the package no longer matches', () => {
    expect(() => patchSortableTouchGuard('export const x = 1')).toThrow(/sortable-touch-guard/)
  })
})
