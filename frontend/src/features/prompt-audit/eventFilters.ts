import type { PromptEventFilters } from './types'
import { SCANNER_CATALOG } from './viewModel'

type Translate = (key: string, params?: Record<string, unknown>) => string

/** The event list's filters the "Filters" popover holds (the search is the keyword; decision and risk are in the row). */
export const MORE_TEXT_FILTERS = ['endpoint', 'group_id', 'user_id', 'api_key_id', 'request_id', 'prompt_hash'] as const
export type MoreTextFilter = (typeof MORE_TEXT_FILTERS)[number]
/** Ids are whole numbers: the popover's fields for them take digits only. */
export const NUMERIC_FILTERS: ReadonlySet<string> = new Set(['group_id', 'user_id', 'api_key_id'])

const DECISIONS = new Set(['pass', 'flag', 'critical'])
const RISK_LEVELS = new Set(['low', 'medium', 'high', 'critical'])
const ACTIONS = new Set(['Allow', 'Warn', 'Block'])

export const decisionLabel = (t: Translate, value: string) => (DECISIONS.has(value) ? t(`admin.promptAudit.decisions.${value}`) : value)
export const riskLabel = (t: Translate, value: string) => (RISK_LEVELS.has(value) ? t(`admin.promptAudit.riskLevels.${value}`) : value)
export const actionLabel = (t: Translate, value: string) => (ACTIONS.has(value) ? t(`admin.promptAudit.actions.${value}`) : value)
export const categoryLabel = (t: Translate, value: string) =>
  SCANNER_CATALOG.some((scanner) => scanner.id === value) ? t(`admin.promptAudit.scanners.${value}`) : value
export const categoriesText = (t: Translate, values: string[]) => (values.length ? values.map((value) => categoryLabel(t, value)).join(', ') : '')

/** A decision's state dot: critical is the error ink, flagged the amber back-row ink, a pass reads quiet. */
export const decisionTone = (value: string): 'error' | 'back' | 'ok' => (value === 'critical' ? 'error' : value === 'flag' ? 'back' : 'ok')

/** A datetime-local value written short for a chip: "07-16 09:30". */
export function shortWhen(value: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value)
  return m ? `${m[1]}-${m[2]} ${m[3]}:${m[4]}` : value
}

export interface EventFilterChip {
  key: keyof PromptEventFilters | 'range'
  label: string
  value: string
}

/** The chosen filters as chips (the bar from 768px, the phone's tags): every filter but the search's keyword. */
export function eventFilterChips(filters: PromptEventFilters, t: Translate): EventFilterChip[] {
  const chips: EventFilterChip[] = []
  if (filters.decision) chips.push({ key: 'decision', label: t('admin.promptAudit.events.decision'), value: decisionLabel(t, filters.decision) })
  if (filters.risk_level) chips.push({ key: 'risk_level', label: t('admin.promptAudit.events.risk'), value: riskLabel(t, filters.risk_level) })
  const labels: Record<MoreTextFilter, string> = {
    endpoint: t('admin.promptAudit.events.endpoint'),
    group_id: t('admin.promptAudit.events.groupId'),
    user_id: t('admin.promptAudit.events.userId'),
    api_key_id: t('admin.promptAudit.events.apiKeyId'),
    request_id: t('admin.promptAudit.events.requestId'),
    prompt_hash: t('admin.promptAudit.events.promptHash'),
  }
  for (const key of MORE_TEXT_FILTERS) if (filters[key].trim()) chips.push({ key, label: labels[key], value: filters[key].trim() })
  if (filters.start_at || filters.end_at) {
    chips.push({ key: 'range', label: t('admin.promptDesk.range'), value: `${filters.start_at ? shortWhen(filters.start_at) : '…'} – ${filters.end_at ? shortWhen(filters.end_at) : '…'}` })
  }
  return chips
}

/** How many of the popover's filters are set (the "Filters" button's count). */
export const moreFilterCount = (filters: PromptEventFilters) =>
  MORE_TEXT_FILTERS.filter((key) => filters[key].trim()).length + (filters.start_at || filters.end_at ? 1 : 0)

/** The filters with one chip's condition removed. */
export function withoutChip(filters: PromptEventFilters, key: EventFilterChip['key']): PromptEventFilters {
  const next = { ...filters }
  if (key === 'range') {
    next.start_at = ''
    next.end_at = ''
  } else {
    next[key] = ''
  }
  return next
}
