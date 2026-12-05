import { computed, defineComponent, EffectScope, getCurrentInstance, h, normalizeClass, onBeforeUnmount, renderSlot, toDisplayString, type ComponentInternalInstance, type PropType, type Slots, type VNode } from 'vue'
import type { Column } from './types'

/**
 * 桌面表格的单行。拆成独立组件后，DataTable 因虚拟滚动重渲染时，
 * props 未变的行直接跳过，只有新进入窗口的行才执行单元格插槽；
 * 插槽内读取的响应式数据由本行自己的渲染副作用追踪，数据变化时仍按行更新。
 */
export default defineComponent({
  name: 'DataTableRow',
  props: {
    row: { type: null as unknown as PropType<any>, required: true },
    /**
     * The row's place in the sorted data, in a holder kept per record (round 19, P1): records arriving above a row move
     * its place without a new prop, so the row is not rendered again (a prepend re-rendered every row on the page). Read
     * by the computed class and the check box's event.
     */
    place: { type: Object as PropType<{ index: number }>, required: true },
    columns: { type: Array as PropType<Column[]>, required: true },
    /** Each column's cell classes, joined once by the table (not per cell and render). */
    cellClasses: { type: Array as PropType<string[]>, required: true },
    /**
     * Each column's wrap box (Column.wrap, round 18 G4): the cell's content goes in a box with these class and style, or
     * straight in the cell (null). One object per column, shared by every row.
     */
    wrapBoxes: { type: Array as PropType<Array<{ col?: number; cap?: number; class: string; style: Record<string, string> } | null>>, default: () => [] },
    /** The blank's place (round 18 G2): before the column at this index, or after the last one (the column count). */
    fillerAt: { type: Number, default: -1 },
    /** The built-in check box cell's frozen classes (the table layout), empty otherwise. */
    selectClass: { type: String, default: '' },
    selectable: { type: Boolean, default: false },
    selected: { type: Boolean, default: false },
    selectionDisabled: { type: Boolean, default: false },
    selectionLabel: { type: String, default: '' },
    clickable: { type: Boolean, default: false },
    cellSlots: { type: Object as PropType<Slots>, required: true },
    /** Called in this row's render: only rows whose classes change re-render. */
    rowClass: { type: Function as PropType<(row: any, index: number) => unknown>, default: undefined }
  },
  emits: {
    toggle: (_row: any, _index: number, _checked: boolean) => true,
    rowClick: (_row: any) => true
  },
  setup(props, { emit }) {
    /**
     * A cell's slot rendered as a template's <slot> is (renderSlot): one block, so a row that takes new values (a live
     * update, a refresh of its record; round 19: rows are keyed by record, never reused by place) patches only the
     * slot's dynamic nodes, not every element of the cell (round 11, G4). A slot that renders only comments or empty
     * fragments falls back to the value (or its formatter).
     */
    const renderCell = (column: Column) => {
      const value = props.row[column.key]
      return [
        renderSlot(props.cellSlots, `cell-${column.key}`, { row: props.row, value }, () => [
          toDisplayString(column.formatter ? column.formatter(value, props.row) : value)
        ])
      ]
    }

    /** The row's part of the blank before the actions: no content, the row's background and line. */
    const filler = () => h('td', { key: '\u0000filler', class: 'dt-filler', 'aria-hidden': 'true' })

    // Round 19: an index change can move a highlight. Equal normalized classes keep the row's render effect asleep.
    const rowClass = computed(() => normalizeClass(props.rowClass?.(props.row, props.place.index)))

    /*
     * Round 20 (xb, cross-engine): a row the window unmounts while the pointer is on it (a wheel scroll carries it out of
     * the window) is told the pointer left, as a row scrolled away in the full render is. A removed element gets no
     * mouseleave, and WebKit unmounted the row before its post-scroll hit test: a cell's hover tip (the usage Token tip,
     * hidden on mouseleave) stayed on screen without its row. The hovered elements, deepest first, get mouseout (it
     * bubbles: delegated handlers) and mouseleave each.
     */
    const instance = getCurrentInstance()
    onBeforeUnmount(() => {
      const tr = instance?.subTree.el as HTMLElement | null
      if (!tr || !tr.isConnected || !tr.matches(':hover')) return
      const hovered = [tr, ...Array.from(tr.querySelectorAll<HTMLElement>(':hover'))]
      const init = { bubbles: false, cancelable: false, view: window }
      hovered[hovered.length - 1].dispatchEvent(new MouseEvent('mouseout', { ...init, bubbles: true }))
      for (let i = hovered.length - 1; i >= 0; i--) hovered[i].dispatchEvent(new MouseEvent('mouseleave', init))
    })

    return () => {
      const cells: VNode[] = []
      if (props.selectable) {
        cells.push(
          h('td', { class: ['dt-select w-11 min-w-11 px-3 py-3 text-center', props.selectClass] }, [
            h('label', { class: 'dt-check', onClick: (event: Event) => event.stopPropagation() }, [h('input', {
              type: 'checkbox',
              class:
                'h-4 w-4 rounded border-line-control bg-surface-control text-primary-600 focus:ring-primary-500',
              checked: props.selected,
              disabled: props.selectionDisabled,
              'aria-label': props.selectionLabel,
              'data-test': 'select-row',
              onClick: (event: Event) => event.stopPropagation(),
              onChange: (event: Event) =>
                emit('toggle', props.row, props.place.index, (event.target as HTMLInputElement).checked)
            })])
          ])
        )
      }
      props.columns.forEach((column, colIndex) => {
        if (colIndex === props.fillerAt) cells.push(filler())
        const box = props.wrapBoxes[colIndex]
        cells.push(
          h(
            'td',
            {
              key: column.key,
              class: props.cellClasses[colIndex]
            },
            box ? [h('div', { class: box.class, style: box.style, 'data-wcol': box.col }, renderCell(column))] : renderCell(column)
          )
        )
      })
      if (props.fillerAt === props.columns.length) cells.push(filler())
      return h(
        'tr',
        {
          class: [
            'table-row-border hover:bg-surface-hover',
            {
              'cursor-pointer': props.clickable,
              'is-selected': props.selectable && props.selected
            },
            rowClass.value
          ],
          onClick: () => {
            if (props.clickable) emit('rowClick', props.row)
          }
        },
        cells
      )
    }
  }
})

/** What the window of rows shows: the rows in it, and the spacers' heights above and below them. */
export interface DataTableWindowState {
  /** The rows (and, round 20, the spacer of a gap: { gap: true, key, height }); the sizing rows and sandbox reuse it. */
  rows: Array<any>
  top: number
  bottom: number
}

/**
 * The window of rows of a desktop table (round 10, T9). It reads the window in its own render and hands it to its slot,
 * which the table's template fills with the spacer rows and the rows: a scroll that changes the window re-renders this
 * component alone, never the table around it (the header and its slots). The slot is the table's own template, so the
 * rows keep the table's scope id, refs and handlers.
 */
export const DataTableWindow = defineComponent({
  name: 'DataTableWindow',
  props: {
    /** A stable function: a new one on each render of the table would re-render the window with it. */
    source: { type: Function as PropType<() => DataTableWindowState>, required: true }
  },
  setup(props, { slots }) {
    return () => slots.default?.(props.source())
  }
})

/**
 * Round 20: one of the window's sizing rows. A windowed table mounts only the rows near the viewport, so the
 * browser's auto layout would size its columns from those rows alone. Each column of a sizing row holds the cell of the
 * record that is widest in that column on the whole page (by min-content in one row, by max-content in the other), drawn
 * by the same cell slot as a real row. Each cell's content sits in a zero-height carrier (.dt-sz-carrier, see the
 * table's styles) and the rows are `visibility: hidden`: no height, no paint, no overflow, but still part of the column
 * width computation, so the columns are the ones the fully rendered page would have. (Round 20, xb: not `visibility:
 * collapse`, which WebKit and Gecko count in the scroll box's overflow, and under which Gecko collapses flex items.)
 */
export const DataTableSizerRow = defineComponent({
  name: 'DataTableSizerRow',
  props: {
    /** The record whose cell sizes each column, by column index (null: an empty cell). */
    rows: { type: Array as PropType<any[]>, required: true },
    columns: { type: Array as PropType<Column[]>, required: true },
    cellClasses: { type: Array as PropType<string[]>, required: true },
    wrapBoxes: { type: Array as PropType<Array<{ col?: number; cap?: number; class: string; style: Record<string, string> } | null>>, default: () => [] },
    fillerAt: { type: Number, default: -1 },
    selectClass: { type: String, default: '' },
    selectable: { type: Boolean, default: false },
    cellSlots: { type: Object as PropType<Slots>, required: true }
  },
  setup(props) {
    return () => {
      const cells: VNode[] = []
      if (props.selectable) cells.push(h('td', { class: ['dt-select w-11 min-w-11 px-3 py-3 text-center', props.selectClass] }))
      props.columns.forEach((column, colIndex) => {
        if (colIndex === props.fillerAt) cells.push(h('td', { key: '\u0000filler', class: 'dt-filler' }))
        const row = props.rows[colIndex]
        const box = props.wrapBoxes[colIndex]
        const content = row == null
          ? []
          : [renderSlot(props.cellSlots, `cell-${column.key}`, { row, value: row[column.key] }, () => [
              toDisplayString(column.formatter ? column.formatter(row[column.key], row) : row[column.key])
            ])]
        // Round 20 (xb, cross-engine): the cell's content sits in a zero-height carrier (.dt-sz-carrier: height 0, its
        // overflow clipped), so the row is 0 tall without visibility: collapse. WebKit and Gecko counted a collapsed
        // row's content in the scroll box's overflow (the box scrolled vertically; WebKit's classic scrollbar then
        // narrowed every column), and Gecko collapses flex items under an inherited `collapse` (their width
        // contribution went to 0). The carrier is the content's only box, so the cell's widths are the content's.
        const inner = box && row != null ? [h('div', { class: box.class, style: box.style, 'data-wcol': box.col }, content)] : content
        cells.push(h('td', { key: column.key, class: props.cellClasses[colIndex] }, row == null ? [] : [h('div', { class: 'dt-sz-carrier' }, inner)]))
      })
      if (props.fillerAt === props.columns.length) cells.push(h('td', { key: '\u0000filler', class: 'dt-filler' }))
      return h('tr', { class: 'dt-sizer-row' }, cells)
    }
  }
})

/*
 * Round 20 phase 2 (Gd, desktop accounts at 60 frames a second): a drawn row that is out of view, or any drawn row while
 * the page scrolls, is paused. The row and every component inside it keep what they show: a record that changes
 * meanwhile marks them out of date, and they render the change once resumed (Vue's EffectScope pause: the effects that
 * would have run are queued and run on resume). A new prop from the table (the columns, the selection) still renders at
 * once: Vue runs a component's update for its props whatever the pause.
 *
 * Each component's own scope is `instance.scope`, which Vue 3.5 keeps on the internal instance but leaves out of its
 * public types (EffectScope's pause and resume are public). A Vue that renames or reshapes it must not break a table:
 * pausable() tells whether this Vue has it, and a table whose rows cannot be paused draws as it did before Gd (its
 * window only, rows coming and going with the scroll). A row with any component without such a scope is not paused.
 */
const scopeOf = (instance: ComponentInternalInstance | null | undefined): EffectScope | null => {
  const scope = (instance as { scope?: unknown } | null | undefined)?.scope
  return scope instanceof EffectScope && typeof scope.pause === 'function' && typeof scope.resume === 'function' ? scope : null
}

/** Whether this Vue keeps a pausable effect scope on a component instance (the given one: any of the app's will do). */
export function rowsPausable(instance: ComponentInternalInstance | null | undefined): boolean {
  return scopeOf(instance) !== null
}

/**
 * Pauses (or resumes) a drawn row and every component inside it. Review 4 (#12): all or nothing. The row's components
 * are gathered first; if any has no pausable scope, nothing in the row is paused (its text and a control in it never
 * update on different schedules) and the answer is false. Resuming resumes every scope there is.
 */
/** Each component of a row, the row first; a component's own subtree is read after `visit` has run for it. */
function eachRowComponent(root: ComponentInternalInstance, visit: (instance: ComponentInternalInstance) => void) {
  const enter = (instance: ComponentInternalInstance) => {
    visit(instance)
    walk(instance.subTree)
  }
  const walk = (vnode: VNode | null | undefined) => {
    if (!vnode) return
    if (vnode.component) return enter(vnode.component)
    const children = vnode.children
    if (Array.isArray(children)) for (const child of children) if (child && typeof child === 'object') walk(child as VNode)
  }
  enter(root)
}

export function setRowPaused(row: { $: ComponentInternalInstance } | null | undefined, paused: boolean): boolean {
  const root = row?.$
  if (!root) return false
  const scopes: Array<EffectScope | null> = []
  eachRowComponent(root, (instance) => scopes.push(scopeOf(instance)))
  if (paused && scopes.some((scope) => !scope)) return false
  for (const scope of scopes) {
    if (!scope) continue
    if (paused) scope.pause()
    else scope.resume()
  }
  return true
}

/**
 * Review 4 (#1): a paused row brought up to date in this task (a press, a key or focus inside it, about to act on what
 * it shows): resumed, then each of its components a change has marked out of date renders now, the row first, its
 * children with the props it gave them (Vue's internal `instance.job`, the update it queues, run only when out of date;
 * a Vue without it renders them in the next flush, as any resume does).
 */
export function catchUpRow(row: { $: ComponentInternalInstance } | null | undefined) {
  const root = row?.$
  if (!root) return
  setRowPaused(row, false)
  eachRowComponent(root, (instance) => {
    const job = (instance as { job?: unknown }).job
    if (typeof job === 'function') job()
  })
}
