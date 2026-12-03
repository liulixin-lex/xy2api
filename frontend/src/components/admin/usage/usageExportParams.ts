/**
 * The parameters POST /admin/usage/exports accepts (backend usage_export_handler.go Create: its allow-list for the
 * admin scope; page, page_size and exact_total are dropped there). The admin page's filter object is shared with the
 * errors tab, so it can carry status_code / error_phase / error_category (and the list's result), which the export
 * refuses with 400 even when null: only these keys are sent, and only with a value.
 */
export const ADMIN_EXPORT_KEYS = [
  'start_date', 'end_date', 'start_time', 'end_time', 'api_key_id', 'model', 'group_id', 'request_type', 'stream',
  'billing_type', 'billing_mode', 'sort_by', 'sort_order', 'timezone', 'language', 'native_compaction_v2',
  'user_id', 'account_id', 'request_id', 'upstream_model_mismatch',
] as const

export function adminExportParams(params: object): Record<string, unknown> {
  const source = params as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of ADMIN_EXPORT_KEYS) {
    const value = source[key]
    if (value !== undefined && value !== null && value !== '') out[key] = value
  }
  return out
}
