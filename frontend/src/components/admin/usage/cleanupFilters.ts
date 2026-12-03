import type { AdminUsageQueryParams, CreateUsageCleanupTaskRequest } from '@/api/admin/usage'
import { requestTypeToLegacyStream } from '@/utils/usageRequestType'

type Translate = (key: string, params?: Record<string, unknown>) => string

/** The filter part of a cleanup task: exactly what POST /admin/usage/cleanup-tasks applies besides the days. */
export type CleanupFilterPayload = Omit<CreateUsageCleanupTaskRequest, 'start_date' | 'end_date' | 'timezone'>

/** One filter as the dialog writes it out: its field's label and the chosen value. */
export interface CleanupFilterLine {
  key: string
  label: string
  text: string
}

/**
 * The usage page's filters the cleanup API does not take (it has no result, billing mode, native compaction or
 * upstream-model audit condition): the dialog hides their fields (UsageFilters' cleanup mode) and, when the page has
 * one set, says it will not be applied.
 */
export const CLEANUP_IGNORED_FILTERS = ['result', 'billing_mode', 'native_compaction_v2', 'upstream_model_mismatch'] as const

const REQUEST_TYPE_LABELS: Record<string, string> = {
  ws_v2: 'usage.ws',
  live: 'usage.live',
  stream: 'usage.stream',
  sync: 'usage.sync',
  cyber: 'usage.cyber'
}
const BILLING_TYPE_LABELS: Record<number, string> = { 0: 'admin.usage.billingTypeBalance', 1: 'admin.usage.billingTypeSubscription' }
const RESULT_LABELS: Record<number, string> = {
  1: 'admin.usage.resultSuccess',
  2: 'admin.usage.resultRescued',
  3: 'admin.usage.resultFailed',
  4: 'admin.usage.resultCanceled',
  5: 'admin.usage.resultLocalEnded',
  6: 'admin.usage.resultLocalUndeliverable'
}
const BILLING_MODE_LABELS: Record<string, string> = {
  token: 'admin.usage.billingModeToken',
  per_request: 'admin.usage.billingModePerRequest',
  image: 'admin.usage.billingModeImage',
  video: 'admin.usage.billingModeVideo'
}

const isSet = (value: unknown) => value !== null && value !== undefined && value !== ''
const labelled = (t: Translate, labels: Record<string | number, string>, value: unknown) => {
  const key = labels[value as string | number]
  return key ? t(key) : String(value)
}

/** The filters a cleanup task sends, from the dialog's form; anything else in the form is not sent. */
export function cleanupFilterPayload(f: AdminUsageQueryParams): CleanupFilterPayload {
  const payload: CleanupFilterPayload = {}
  if (f.user_id && f.user_id > 0) payload.user_id = f.user_id
  if (f.api_key_id && f.api_key_id > 0) payload.api_key_id = f.api_key_id
  if (f.account_id && f.account_id > 0) payload.account_id = f.account_id
  if (f.group_id && f.group_id > 0) payload.group_id = f.group_id
  if (f.model) payload.model = f.model
  if (f.request_type) {
    payload.request_type = f.request_type
    const legacyStream = requestTypeToLegacyStream(f.request_type)
    if (legacyStream !== null && legacyStream !== undefined) payload.stream = legacyStream
  } else if (f.stream !== null && f.stream !== undefined) {
    payload.stream = f.stream
  }
  if (f.billing_type !== null && f.billing_type !== undefined) payload.billing_type = f.billing_type
  return payload
}

/**
 * The filters a cleanup payload applies, in the filter form's order, for the confirmation. With a request type the
 * server ignores the legacy stream flag sent beside it, so only the type is listed. `names` gives the display text the
 * filter form knows for an id (a group's name); an id it does not know reads as #id.
 */
export function describeCleanupFilters(p: CleanupFilterPayload, t: Translate, names: Record<string, string | undefined> = {}): CleanupFilterLine[] {
  const out: CleanupFilterLine[] = []
  const add = (key: string, label: string, text: string) => out.push({ key, label: t(label), text })
  if (p.user_id) add('user', 'admin.usage.userFilter', names.user || `#${p.user_id}`)
  if (p.api_key_id) add('api_key', 'usage.apiKeyFilter', names.api_key || `#${p.api_key_id}`)
  if (p.model) add('model', 'usage.model', String(p.model))
  if (p.account_id) add('account', 'admin.usage.account', names.account || `#${p.account_id}`)
  if (p.request_type) add('request_type', 'usage.type', labelled(t, REQUEST_TYPE_LABELS, p.request_type))
  else if (isSet(p.stream)) add('request_type', 'usage.type', t(p.stream ? 'usage.stream' : 'usage.sync'))
  if (isSet(p.billing_type)) add('billing_type', 'admin.usage.billingType', labelled(t, BILLING_TYPE_LABELS, p.billing_type))
  if (p.group_id) add('group', 'admin.usage.group', names.group || `#${p.group_id}`)
  return out
}

/** The page filters set in f that a cleanup task cannot apply (CLEANUP_IGNORED_FILTERS), written out. */
export function ignoredCleanupFilters(f: AdminUsageQueryParams, t: Translate): CleanupFilterLine[] {
  const out: CleanupFilterLine[] = []
  if (isSet(f.result)) out.push({ key: 'result', label: t('admin.usage.result'), text: labelled(t, RESULT_LABELS, f.result) })
  if (isSet(f.billing_mode)) out.push({ key: 'billing_mode', label: t('admin.usage.billingMode'), text: labelled(t, BILLING_MODE_LABELS, f.billing_mode) })
  if (isSet(f.native_compaction_v2)) {
    out.push({ key: 'native_compaction_v2', label: t('usage.compactionFilter'), text: f.native_compaction_v2 === true ? t('usage.compactionOnly') : String(f.native_compaction_v2) })
  }
  if (isSet(f.upstream_model_mismatch)) {
    out.push({
      key: 'upstream_model_mismatch',
      label: t('admin.usage.upstreamModelAudit'),
      text: t(f.upstream_model_mismatch ? 'admin.usage.upstreamModelMismatchOnly' : 'admin.usage.upstreamModelMatchedOnly')
    })
  }
  return out
}
