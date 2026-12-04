import type { StatusDotTone } from '@/components/common/StatusDot.vue'

/**
 * How an audit record reads: below 400 a quiet success (green dot), 4xx a refusal (amber), 5xx a failure (red). The
 * backend's own "success" filter is the same line at 400.
 */
export function auditStatusTone(code: number): StatusDotTone {
  if (code >= 500) return 'error'
  if (code >= 400) return 'back'
  return 'ok'
}

export function auditResultText(code: number, t: (key: string) => string): string {
  return code < 400 ? t('admin.audit.filters.resultSuccess') : t('admin.audit.filters.resultFailure')
}

const AUTH_LABELS: Record<string, string> = { jwt: 'JWT', admin_api_key: 'Admin API Key' }

/** The sign-in method's name (the filter's labels); an unknown one as the backend wrote it. */
export function auditAuthLabel(method: string | null | undefined): string {
  if (!method) return ''
  return AUTH_LABELS[method] ?? method
}

/**
 * An identifier cut into pieces after its dots, underscores, slashes, colons and hyphens, so a long one wraps between
 * its words (with <wbr> after each piece) instead of inside one. Round 18 (G4): the colon too — a Gemini path
 * ("/v1beta/models:streamGenerateContent") had no break after "models:" and spilled over the next column. The lists
 * render their values with BreakText (kind "path" / "slug"), which breaks at the same points; this stays for text that
 * is not in a table cell.
 */
export function breakPoints(text: string | null | undefined): string[] {
  return (text ?? '').split(/(?<=[._/:-])/)
}
