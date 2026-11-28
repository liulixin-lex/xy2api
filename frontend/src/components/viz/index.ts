/**
 * Viz — the redesign's chart components (pure SVG, no chart library). Ported from the round-8 prototype
 * (kit/charts.js, kit/curve.js, kit/crosshair.js, visual/fx-curve.*, visual/fx-geometry.*). Colours come only from
 * theme tokens; pass a metric (`metric="token"`) or a CSS colour (`color: 'var(--m-request)'`).
 *
 * Every time chart emits `read(i, how)` (the bucket to write into the page's read-out row; how = 'pointer' | 'pin')
 * and `cursor(i | null)`, and shares its cursor by time with the other charts of the same `group`.
 */
export { default as AreaChart } from './AreaChart.vue'
export { default as FocusLines } from './FocusLines.vue'
export { default as Spark } from './Spark.vue'
export { default as FlowRibbons } from './FlowRibbons.vue'
export { default as FlowList } from './FlowList.vue'
export type { FlowRow, FlowAct } from './FlowList.vue'
export { default as Histogram } from './Histogram.vue'
export { default as ArcDial } from './ArcDial.vue'
export { default as HBar } from './HBar.vue'
export { default as RankBars } from './RankBars.vue'
export type { RankItem } from './RankBars.vue'
export { crosshairGroup } from './core/crosshair'
export { locate } from './core/scale'
export type { RibbonItem } from './core/ribbon'
export * from './types'
