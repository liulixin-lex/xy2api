// Shared by the usage table's cells, hover tips and request detail, so a value reads the same everywhere.
import { reasoningEffortValuesEqual } from '@/utils/format'
import { resolveUsageRequestType } from '@/utils/usageRequestType'
import type { AdminUsageLog } from '@/types'

type Translate = (key: string, params?: Record<string, unknown>) => string

/**
 * The account-billed cost: the procurement estimate when the row has one (already at the account rate), else the
 * legacy (account_stats_cost ?? total_cost) × account rate.
 */
export function accountBilled(row: {
  total_cost?: number | null
  account_stats_cost?: number | null
  account_rate_multiplier?: number | null
  supplier_cost_estimate?: number | null
}): number {
  if (row.supplier_cost_estimate != null) return row.supplier_cost_estimate
  const base = row.account_stats_cost != null ? row.account_stats_cost : (row.total_cost ?? 0)
  const result = base * (row.account_rate_multiplier ?? 1)
  return Number.isNaN(result) ? 0 : result
}

/**
 * The row's voluntary cache-gap compensation: the amount taken off the bill, and the voucher awaiting settlement, if
 * any: its estimate, which is a price only when every pending item was priced (0 can be a price). Null where the row has
 * neither.
 */
export function voluntaryCompensation(row: Pick<AdminUsageLog, 'metering_adjustment'>):
  { credited: number; pending: { amount: number; priced: boolean } | null } | null {
  let credited = 0
  let pending: { amount: number; priced: boolean } | null = null
  for (const item of row.metering_adjustment?.adjustments ?? []) {
    if (item.kind === 'openai_voluntary_compensation') credited += item.amount ?? 0
    else if (item.kind === 'openai_voluntary_compensation_pending') {
      pending ??= { amount: 0, priced: true }
      pending.amount += item.estimated_amount ?? 0
      if (item.reason === 'pricing_unavailable') pending.priced = false
    }
  }
  return credited > 0 || pending !== null ? { credited, pending } : null
}

/** A latency: "800ms", "51.00s", past a minute "1m 10s", past an hour "1h 2m"; no value is "—". */
export function formatLatency(ms: number | null | undefined): string {
  if (ms == null) return '—'
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)}s`
  const totalSec = Math.round(ms / 1000)
  if (totalSec < 3600) return `${Math.floor(totalSec / 60)}m ${totalSec % 60}s`
  return `${Math.floor(totalSec / 3600)}h ${Math.floor((totalSec % 3600) / 60)}m`
}

/** A request without a bill (admin list only, mostly failed or canceled): no cost, often no token counts. */
export const isUnbilled = (row: AdminUsageLog) => row.source === 'unbilled'

/** The result word of a request without a bill: failed, canceled or ended locally, else none. */
export function unbilledWord(row: AdminUsageLog, t: Translate): string {
  if (row.result === 3) return t('admin.usage.resultFailed')
  if (row.result === 4) return t('admin.usage.resultCanceled')
  if (row.result === 5) return t('admin.usage.resultLocalEnded')
  if (row.result === 6) return t('admin.usage.resultLocalUndeliverable')
  return ''
}

/** The requested model and where it was sent: the mapping chain's steps, or requested then upstream when they differ. */
export function modelSteps(row: AdminUsageLog): string[] {
  if (row.model_mapping_chain && row.model_mapping_chain.includes('→')) return row.model_mapping_chain.split('→')
  if (row.upstream_model && row.upstream_model !== row.model) return [row.model, row.upstream_model]
  return [row.model]
}

const sentUpstreamModel = (row: AdminUsageLog): string => row.upstream_model?.trim() || row.model?.trim() || ''

const normalizeModelVariant = (model: string): string => model
  .trim()
  .toLowerCase()
  .replace(/-latest$/, '')
  .replace(/-\d{4}-\d{2}-\d{2}$/, '')
  .replace(/-\d{8}$/, '')

/** The upstream answered with another model than the one sent: shown with what kind of difference it is. */
export const hasModelAudit = (row: AdminUsageLog) => row.upstream_model_mismatch === true && !!row.upstream_response_model

/** The upstream's answer differs from the model sent only by a date or "-latest" suffix. */
export function isLikelyModelVariant(row: AdminUsageLog): boolean {
  const sent = sentUpstreamModel(row)
  const response = row.upstream_response_model?.trim() || ''
  return sent !== '' && response !== '' && normalizeModelVariant(sent) === normalizeModelVariant(response)
}

export function modelAuditTitle(row: AdminUsageLog, t: Translate): string {
  return [
    `${t('usage.requestedModel')}: ${row.model || '—'}`,
    `${t('usage.sentUpstreamModel')}: ${sentUpstreamModel(row) || '—'}`,
    `${t('usage.upstreamResponseModel')}: ${row.upstream_response_model || '—'}`,
  ].join('\n')
}

/** Requested and forwarded reasoning effort both known and different. */
export function hasReasoningEffortMapping(row: AdminUsageLog): boolean {
  const requested = row.reasoning_effort?.trim() || ''
  const forwarded = row.upstream_reasoning_effort?.trim() || ''
  return requested !== '' && forwarded !== '' && !reasoningEffortValuesEqual(requested, forwarded)
}

/** The group a request is listed under: on the admin page the group it asked for (before a fallback), else its group. */
export function groupLabel(row: AdminUsageLog, showFallbackOrigin: boolean): string {
  if (!showFallbackOrigin || !row.origin_group_id) return row.group?.name || ''
  const origin = row.origin_group_name || `#${row.origin_group_id}`
  // Served by the group it asked for: that group's own name (round 15: a row without the origin's name read "#3")
  return servedGroupShown(row, showFallbackOrigin) ? row.group?.name || origin : origin
}

/**
 * The group cell shows the serving group itself (so its platform and rate are known), not a fallback's original. Round
 * 15: the server records the requested group on every row, the serving one too; a row whose origin is its own group
 * now shows that group in full. Only a request served by another group shows its origin by name alone (the row carries
 * no more of it), beside the fallback marker.
 */
export function servedGroupShown(row: AdminUsageLog, showFallbackOrigin: boolean): boolean {
  return !!row.group && !crossGroup(row, showFallbackOrigin)
}

/**
 * Served by another group than the request's (admin page only): judged by the original and the serving group ids, both
 * known and different (the bill's fallback flag means a rear account took the request, not another group).
 */
export function crossGroup(row: AdminUsageLog, showFallbackOrigin: boolean): boolean {
  const served = row.group_id ?? row.group?.id
  return showFallbackOrigin && row.origin_group_id != null && served != null && row.origin_group_id !== served
}

export function requestTypeLabel(row: AdminUsageLog, t: Translate): string {
  const requestType = resolveUsageRequestType(row)
  if (requestType === 'cyber') return t('usage.cyber')
  if (requestType === 'live') return t('usage.live')
  if (requestType === 'ws_v2') return t('usage.ws')
  if (requestType === 'stream') return t('usage.stream')
  if (requestType === 'sync') return t('usage.sync')
  return t('usage.unknown')
}

/** The endpoint the request came in on, and the one it was sent to when the page shows it. */
export function endpointPair(row: AdminUsageLog, showUpstreamEndpoint: boolean): { inbound: string; upstream: string | null } {
  return {
    inbound: row.inbound_endpoint?.trim() || '',
    upstream: showUpstreamEndpoint ? row.upstream_endpoint?.trim() || '' : null,
  }
}

/** A request result's tone in the list: rescued amber, failed red, the rest (success, canceled, ended locally) quiet. */
export function resultTone(result: number | null | undefined): 'warn' | 'err' | 'neutral' {
  if (result === 2) return 'warn'
  if (result === 3) return 'err'
  return 'neutral'
}
