/**
 * The query behind a distribution row's user contribution (user-breakdown), built so its numerator counts the same
 * set as the row's figure. The row's figure comes from the page's lists, which follow the page filters; the
 * contribution endpoint takes users, keys, accounts, a group, a requested model, the request type or stream, native
 * compaction and billing type, plus the row's own model / group / endpoint. What it cannot take is returned as
 * `unaligned`: the contribution then shows absolute figures and names what it leaves out instead of a share.
 *
 * - model rows and group rows: their lists ignore result, request ID and billing mode, so leaving those out keeps the
 *   two sides alike; an upstream or mapping model cannot also carry the requested-model filter.
 * - endpoint rows: their figures are usage/stats, which also follows result, request ID and billing mode.
 * - every row: the upstream-model-mismatch filter shapes the lists but not the contribution endpoint.
 */
import type { AdminUsageQueryParams } from '@/api/admin/usage'

export type ContribKind = 'model' | 'group' | 'endpoint'
export interface ContribTarget {
  kind: ContribKind
  /** Model name, endpoint, or the group id as text */
  id: string
  /** model_source for models, endpoint_type for endpoints */
  source: string
  groupId?: number
}
export type Unaligned = 'model' | 'result' | 'requestId' | 'billingMode' | 'mismatch'

export function contribQuery(c: ContribTarget, f: AdminUsageQueryParams): { params: Record<string, unknown>; unaligned: Unaligned[] } {
  const params: Record<string, unknown> = {}
  const unaligned: Unaligned[] = []
  if (f.user_id) params.user_id = f.user_id
  if (f.api_key_id) params.api_key_id = f.api_key_id
  if (f.account_id) params.account_id = f.account_id
  if (f.request_type != null) params.request_type = f.request_type
  else if (f.stream != null) params.stream = f.stream
  if (f.native_compaction_v2 != null) params.native_compaction_v2 = f.native_compaction_v2
  if (f.billing_type != null) params.billing_type = f.billing_type

  if (c.kind === 'group') params.group_id = c.groupId
  else if (f.group_id) params.group_id = f.group_id

  if (c.kind === 'model') {
    params.model = c.id
    params.model_source = c.source
    if (f.model && c.source !== 'requested') unaligned.push('model')
  } else {
    if (f.model) {
      params.model = f.model
      params.model_source = 'requested'
    }
    if (c.kind === 'endpoint') {
      params.endpoint = c.id
      params.endpoint_type = c.source
    }
  }

  if (c.kind === 'endpoint') {
    if (f.result != null) unaligned.push('result')
    if ((f as Record<string, unknown>).request_id) unaligned.push('requestId')
    if (f.billing_mode) unaligned.push('billingMode')
  }
  if (f.upstream_model_mismatch) unaligned.push('mismatch')
  return { params, unaligned }
}
