import { computed, defineComponent, h, normalizeClass, renderSlot, toDisplayString, type PropType, type Slots, type VNode } from 'vue'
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
  rows: Array<{ index: number; row: any; measure: boolean; place: { index: number } }>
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
