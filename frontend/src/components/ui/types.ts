/** Shared prop types of the redesign's controls (components/ui). */
import type Icon from '@/components/icons/Icon.vue'

/** A name Icon.vue draws */
export type IconName = InstanceType<typeof Icon>['$props']['name']

export interface SegmentedOption<V extends string | number = string> {
  value: V
  label: string
  disabled?: boolean
  /** Extra detail on hover and focus */
  title?: string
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
  /** Hide the colour key before the label */
  key?: boolean
}
