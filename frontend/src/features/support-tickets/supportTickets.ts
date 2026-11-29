import type { SupportTicketStatus } from '@/api/supportTickets'
import { extractI18nErrorMessage } from '@/utils/apiError'

/** A ticket's state as a dot (batch 3): waiting for staff amber, in hand blue, answered green, closed the ring. */
export function ticketTone(status: SupportTicketStatus): 'back' | 'info' | 'ok' | 'off' {
  return status === 'pending' ? 'back' : status === 'processing' ? 'info' : status === 'replied' ? 'ok' : 'off'
}

export type SupportTicketTextPart = { kind: 'text'; text: string } | { kind: 'link'; text: string; href: string }

// Stops at whitespace, quotes, angle brackets and full-width punctuation so a
// link followed by Chinese text does not swallow it.
const URL_PATTERN = /https?:\/\/[^\s<>"'（）【】「」『』《》，。；：！？、]+/gi
const TRAILING_PUNCTUATION = /[.,;:!?)\]}'"]+$/

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Splits plain ticket text into text and http(s) link parts. Messages are never
 * rendered as HTML; links become <a> nodes built by the template.
 */
export function splitSupportTicketText(text: string): SupportTicketTextPart[] {
  const parts: SupportTicketTextPart[] = []
  let last = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0
    const trailing = match[0].match(TRAILING_PUNCTUATION)?.[0] ?? ''
    const url = match[0].slice(0, match[0].length - trailing.length)
    if (start > last) parts.push({ kind: 'text', text: text.slice(last, start) })
    parts.push(isHttpUrl(url) ? { kind: 'link', text: url, href: url } : { kind: 'text', text: url })
    last = start + url.length
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) })
  return parts
}

type Translate = (key: string, params?: Record<string, unknown>) => string

/** Localized message for a failed ticket request, using the reason code when known. */
export function supportTicketErrorMessage(err: unknown, t: Translate, fallbackKey = 'supportTickets.actionFailed'): string {
  return extractI18nErrorMessage(err, t, 'supportTickets.errors', t(fallbackKey))
}
