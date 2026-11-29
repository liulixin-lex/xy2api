import type { StatusDotTone } from '@/components/common/StatusDot.vue'
import type { AdminGroup, Announcement, AnnouncementCondition, AnnouncementTargeting } from '@/types'
import { formatDateTimeLocalInput, parseDateTimeLocalInput } from '@/utils/format'

type T = (key: string, params?: Record<string, unknown>) => string

/** Shown now: a green dot; a draft: the hollow ring (not taking part); archived: the grey dot. */
export function announcementTone(status: string): StatusDotTone {
  if (status === 'active') return 'ok'
  if (status === 'draft') return 'off'
  return 'observe'
}

export function announcementStatusLabel(status: string, t: T): string {
  return ['draft', 'active', 'archived'].includes(status) ? t(`admin.announcements.statusLabels.${status}`) : status
}

/** One AND condition in words: "订阅套餐 GPT 标准、Claude 高速" or "余额 ≥ 10". */
export function conditionText(cond: AnnouncementCondition, groups: AdminGroup[], t: T): string {
  if (cond.type === 'subscription') {
    const names = (cond.group_ids ?? []).map((id) => groups.find((g) => g.id === id)?.name ?? `#${id}`)
    return `${t('admin.announcements.form.conditionSubscription')} ${names.join('、') || '—'}`
  }
  const op = cond.operator ? t(`admin.announcements.operators.${cond.operator}`) : ''
  return `${t('admin.announcements.form.conditionBalance')} ${op} ${cond.value ?? '—'}`.replace(/\s+/g, ' ').trim()
}

/** Each OR group as the text of its AND conditions; empty when the announcement is for every user. */
export function targetingLines(targeting: AnnouncementTargeting | null | undefined, groups: AdminGroup[], t: T): string[][] {
  return (targeting?.any_of ?? []).map((group) => (group?.all_of ?? []).map((cond) => conditionText(cond, groups, t)))
}

/** The fields the editors change, the times as datetime-local values. */
export interface AnnouncementDraft {
  title: string
  content: string
  status: string
  notify_mode: string
  starts_at_str: string
  ends_at_str: string
  targeting: AnnouncementTargeting
}

export function draftOf(a: Announcement): AnnouncementDraft {
  const local = (iso?: string) => (iso ? formatDateTimeLocalInput(Math.floor(new Date(iso).getTime() / 1000)) : '')
  return {
    title: a.title,
    content: a.content,
    status: a.status,
    notify_mode: a.notify_mode || 'silent',
    starts_at_str: local(a.starts_at),
    ends_at_str: local(a.ends_at),
    targeting: a.targeting ?? { any_of: [] }
  }
}

/**
 * The update request for what changed, as the page always sent it: only the changed fields; a time unchanged is left
 * out, a time cleared is 0, a time set is its unix seconds; the targeting compared whole.
 */
export function announcementPatch(original: Announcement, draft: AnnouncementDraft): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if (draft.title !== original.title) payload.title = draft.title
  if (draft.content !== original.content) payload.content = draft.content
  if (draft.status !== original.status) payload.status = draft.status
  if (draft.notify_mode !== (original.notify_mode || 'silent')) payload.notify_mode = draft.notify_mode
  const seconds = (iso?: string) => (iso ? Math.floor(new Date(iso).getTime() / 1000) : null)
  const starts = parseDateTimeLocalInput(draft.starts_at_str)
  const ends = parseDateTimeLocalInput(draft.ends_at_str)
  if (starts !== seconds(original.starts_at)) payload.starts_at = starts === null ? 0 : starts
  if (ends !== seconds(original.ends_at)) payload.ends_at = ends === null ? 0 : ends
  if (JSON.stringify(draft.targeting ?? {}) !== JSON.stringify(original.targeting ?? {})) payload.targeting = draft.targeting
  return payload
}
