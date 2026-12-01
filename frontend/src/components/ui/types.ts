/** Shared prop types of the redesign's controls (components/ui). */
import type Icon from '@/components/icons/Icon.vue'
import type { HeroParts } from './heroNumber'
import type { CategoryTone } from '@/utils/categoryTone'

/** A name Icon.vue draws */
export type IconName = InstanceType<typeof Icon>['$props']['name']

export interface SegmentedOption<V extends string | number = string> {
  value: V
  label: string
  disabled?: boolean
  /** Extra detail on hover and focus */
  title?: string
  /** The option's colour in a .seg--tone control (utils/categoryTone.ts); none keeps the plain ink */
  tone?: CategoryTone
}

export interface MenuItem {
  key: string
  label: string
  icon?: IconName
  /** Muted text at the end of the row */
  meta?: string
  danger?: boolean
  /** A choice among several (radio semantics); undefined for plain actions */
  checked?: boolean
  disabled?: boolean
  /** A rule above this item */
  separator?: boolean
}

export type KpiMetric = 'token' | 'request' | 'cost' | 'cache'

/** Each metric's mark in its key tile (round 12, A2, after upstream sub2api's stat-card icon tiles): a tinted square in
 *  the metric's colour with this glyph, the same on every KPI band and in the account drawer. */
export const KPI_METRIC_ICON: Record<KpiMetric, IconName> = { request: 'bolt', token: 'cube', cost: 'dollar', cache: 'database' }

export interface KpiCellDef {
  id: string
  label: string
  /** tab: selectable, keyed in its metric's colour; read: a reading, not selectable; static: counts, no colour key */
  role?: 'tab' | 'read' | 'static'
  /** The cell's colour: one of the four metrics, or any CSS colour in `color` */
  metric?: KpiMetric
  color?: string
  /** How the main figure is written (components/ui/heroNumber.ts) */
  numberKind?: 'requests' | 'int' | 'tokens' | 'money'
  /** A custom split of the main figure (percentages, rates); wins over numberKind */
  format?: (v: number | null | undefined) => HeroParts
  /** The main figure over its threshold: written in the status ink */
  tone?: 'err' | 'warn' | null
  /** Hide the colour key before the label */
  key?: boolean
}
