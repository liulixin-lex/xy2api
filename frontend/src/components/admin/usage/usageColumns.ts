/*
 * Round 18 (G1 一列一字段, decisions 8 and D4): the usage lists' columns, one field each, their defaults and the
 * migration of a saved column choice to the new keys.
 *
 * Every identity or attribute field has a column of its own; the rarely needed ones are optional (hidden until chosen in
 * the column settings), never dropped. The composites the owner allowed stay one column read in parts (Token, 费用, 延迟,
 * 时间), at most two lines. The group stays one capsule (GroupBadge: platform mark, name, rate).
 *
 * A saved choice (the hidden set in localStorage) is moved to the new keys once, by a version kept next to it: a column
 * the user had visible stays visible as its primary part (用户 → 邮箱, 端点 → 入站端点 …), the secondary parts split out of
 * it start hidden, and nothing the user chose is reset.
 */
import type { Column } from '@/components/common/types'
import { h, render } from 'vue'
import BreakText from '@/components/common/BreakText.vue'

type Translate = (key: string) => string

/** One old column and what it became: its primary part (same key when omitted) and the parts split out of it. */
export interface ColumnSplit {
  from: string
  primary?: string
  secondary?: readonly string[]
}

/**
 * Moves a hidden set to the new keys: an old column the user had hidden hides its primary part; every secondary part
 * starts hidden. Returns the same set (changed in place).
 */
export function applyColumnSplits(hidden: Set<string>, splits: readonly ColumnSplit[]): Set<string> {
  for (const split of splits) {
    const primary = split.primary ?? split.from
    if (primary !== split.from && hidden.delete(split.from)) hidden.add(primary)
    for (const key of split.secondary ?? []) hidden.add(key)
  }
  return hidden
}

/** localStorage, or nothing where it is unavailable (the defaults then apply). */
const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* storage unavailable */
  }
}

/**
 * A saved column memory's migration, for useColumnVisibility's `migrate`: runs `migrate` once on a set saved before
 * version `current` (handing it the version it was saved under), then marks it current. While nothing is saved yet the
 * version is marked current at once, so a set saved later is never run through the migration.
 */
export function versionedColumnMigration(
  storageKey: string,
  versionKey: string,
  current: string,
  migrate: (hidden: Set<string>, from: string | null) => void
): (hidden: Set<string>) => boolean {
  if (read(storageKey) === null) write(versionKey, current)
  return (hidden) => {
    const from = read(versionKey)
    if (from === current) return false
    migrate(hidden, from)
    write(versionKey, current)
    return true
  }
}

/* ------------------------------------------------------------------ the admin usage list (/admin/usage) */

/** Shown at every width: the identity (frozen first) and the time. */
export const ADMIN_USAGE_ALWAYS_VISIBLE = ['email', 'created_at'] as const
/** Decision 8: 邮箱 | 账号 | 模型 | 分组 | Token | 费用 | 延迟 | 时间 (≈1156px, no sideways scroll at 1536). */
export const ADMIN_USAGE_DEFAULT_VISIBLE = ['account', 'model', 'group', 'tokens', 'cost', 'latency'] as const
/** Below 768px (mobile list plan): the e-mail (frozen), account, model, tokens, cost, latency and time. */
export const ADMIN_USAGE_NARROW_DEFAULT_VISIBLE = ['account', 'model', 'tokens', 'cost', 'latency'] as const

export const ADMIN_USAGE_STORAGE_KEY = 'usage-hidden-columns'
export const ADMIN_USAGE_NARROW_STORAGE_KEY = 'usage-hidden-columns-narrow'
export const ADMIN_USAGE_VERSION_KEY = 'usage-hidden-columns-version'
export const ADMIN_USAGE_NARROW_VERSION_KEY = 'usage-hidden-columns-narrow-version'
/** Round 18: the columns split one field each. */
export const ADMIN_USAGE_VERSION = 'r18-one-field-columns'
// The chain before round 18 (wide memory only): each step hid the columns it added.
const ADMIN_PREV_VERSION = 'request-id-hidden-by-default'
const ADMIN_R17_VERSION = 'upstream-request-id-hidden-by-default'
// The redesign's preview (never released): it hid these six columns by default and had a result column.
const ADMIN_PREVIEW_VERSION = 'two-line-cells'
const ADMIN_PREVIEW_FOLDED = ['api_key', 'account', 'stream', 'endpoint', 'billing_mode', 'ip_address']

/** The admin list's round-18 split: 用户 → 邮箱 (+ 用户 ID), 端点 → 入站端点 (+ 上游端点), and the parts split out of a cell. */
export const ADMIN_USAGE_SPLITS: readonly ColumnSplit[] = [
  { from: 'user', primary: 'email', secondary: ['user_id'] },
  { from: 'account', secondary: ['result', 'switches'] },
  { from: 'model', secondary: ['upstream_model'] },
  { from: 'reasoning_effort', secondary: ['upstream_reasoning_effort'] },
  { from: 'endpoint', primary: 'inbound_endpoint', secondary: ['upstream_endpoint'] },
  { from: 'group', secondary: ['served_group'] },
  { from: 'stream', secondary: ['native_compaction'] },
  { from: 'latency', secondary: ['token_speed'] },
  { from: 'ip_address', secondary: ['ip_geo'] },
]

/** The wide memory: the pre-round-18 chain first (as before), then the split. */
export function migrateAdminUsageHidden(hidden: Set<string>, from: string | null): void {
  if (from !== ADMIN_R17_VERSION && from !== ADMIN_USAGE_VERSION) {
    if (from === ADMIN_PREVIEW_VERSION) {
      for (const key of ADMIN_PREVIEW_FOLDED) hidden.delete(key)
      hidden.delete('result')
    } else {
      if (from !== ADMIN_PREV_VERSION) hidden.add('request_id')
      hidden.add('upstream_request_id')
    }
  }
  applyColumnSplits(hidden, ADMIN_USAGE_SPLITS)
}
/** The narrow memory had no version before round 18: only the split. */
export function migrateAdminUsageNarrowHidden(hidden: Set<string>): void {
  applyColumnSplits(hidden, ADMIN_USAGE_SPLITS)
}

/**
 * Every column of the admin list, in order. The token speed is a column only where the site shows it
 * (usageTokenSpeedEnabled). Numbers right (G3); a column that may wrap says how wide (G4, BreakText in the cell).
 */
export function adminUsageColumns(t: Translate, opts: { tokenSpeed: boolean }): Column[] {
  return [
    { key: 'email', label: t('admin.usage.cols.email'), wrap: 180 },
    { key: 'user_id', label: t('admin.usage.cols.userId') },
    { key: 'api_key', label: t('usage.apiKeyFilter'), wrap: 150 },
    { key: 'account', label: t('admin.usage.account'), wrap: 130 },
    { key: 'result', label: t('admin.usage.result') },
    { key: 'switches', label: t('admin.usage.cols.switches'), align: 'right' },
    { key: 'model', label: t('usage.model'), sortable: true, wrap: 150 },
    { key: 'upstream_model', label: t('admin.usage.cols.upstreamModel'), wrap: 150 },
    { key: 'reasoning_effort', label: t('usage.reasoningEffort') },
    { key: 'upstream_reasoning_effort', label: t('admin.usage.cols.upstreamReasoningEffort') },
    { key: 'inbound_endpoint', label: t('usage.inboundEndpoint'), wrap: 130 },
    { key: 'upstream_endpoint', label: t('usage.upstreamEndpoint'), wrap: 130 },
    { key: 'group', label: t('admin.usage.group'), wrap: 170 },
    { key: 'served_group', label: t('admin.usage.cols.servedGroup') },
    { key: 'stream', label: t('usage.type') },
    { key: 'native_compaction', label: t('admin.usage.cols.nativeCompaction') },
    { key: 'billing_mode', label: t('admin.usage.billingMode') },
    { key: 'tokens', label: t('usage.tokens'), align: 'right' },
    { key: 'cost', label: t('usage.cost'), align: 'right' },
    { key: 'latency', label: t('usage.latency'), align: 'right' },
    ...(opts.tokenSpeed ? [{ key: 'token_speed', label: t('admin.usage.cols.tokenSpeed'), align: 'right' as const }] : []),
    { key: 'created_at', label: t('usage.time'), sortable: true },
    { key: 'ip_address', label: t('admin.usage.ipAddress') },
    { key: 'ip_geo', label: t('admin.usage.cols.ipGeo') },
    { key: 'request_id', label: t('admin.usage.requestId'), wrap: 200 },
    { key: 'upstream_request_id', label: t('admin.usage.upstreamRequestId'), wrap: 200 },
    { key: 'user_agent', label: t('usage.userAgent'), wrap: 320 },
  ]
}

/* ------------------------------------------------------------------ the user usage list (/usage) */

/** From 768px only the time is pinned; below it the API key is the frozen identity too. */
export const USER_USAGE_ALWAYS_VISIBLE_WIDE = ['created_at'] as const
/** D4: API 密钥 | 模型 | 入站端点 | 分组 | 类型 | Token | 费用 | 延迟 | 时间 (≈1207px). */
export const USER_USAGE_DEFAULT_VISIBLE = ['api_key', 'model', 'inbound_endpoint', 'group', 'stream', 'tokens', 'cost', 'latency'] as const
/** Below 768px: the API key (frozen), model, tokens, cost, latency and time. */
export const USER_USAGE_NARROW_DEFAULT_VISIBLE = ['model', 'tokens', 'cost', 'latency'] as const

export const USER_USAGE_STORAGE_KEY = 'user-usage-hidden-columns'
export const USER_USAGE_NARROW_STORAGE_KEY = 'user-usage-hidden-columns-narrow'
export const USER_USAGE_VERSION_KEY = 'user-usage-hidden-columns-version'
export const USER_USAGE_NARROW_VERSION_KEY = 'user-usage-hidden-columns-narrow-version'
export const USER_USAGE_VERSION = 'r18-one-field-columns'

/** The user list's split: 端点 → 入站端点; 类型, 延迟 and IP lose what they carried beside them. */
export const USER_USAGE_SPLITS: readonly ColumnSplit[] = [
  { from: 'endpoint', primary: 'inbound_endpoint' },
  { from: 'stream', secondary: ['native_compaction'] },
  { from: 'latency', secondary: ['token_speed'] },
  { from: 'ip_address', secondary: ['ip_geo'] },
]
export function migrateUserUsageHidden(hidden: Set<string>): void {
  applyColumnSplits(hidden, USER_USAGE_SPLITS)
}

/**
 * The admin list's columns a user's table must never show (UsageTable drops them for viewer='user', whatever keys a
 * caller passes): another user's identity, the account, the upstream side (model, effort, endpoint, request id) and the
 * request ledger's internals.
 */
export const USER_FORBIDDEN_USAGE_KEYS: ReadonlySet<string> = new Set([
  'email',
  'user_id',
  'account',
  'result',
  'switches',
  'upstream_model',
  'upstream_reasoning_effort',
  'upstream_endpoint',
  'served_group',
  'request_id',
  'upstream_request_id',
])

/** Every column of the user list, in order; the token speed only where the site shows it to users. */
export function userUsageColumns(t: Translate, opts: { tokenSpeed: boolean }): Column[] {
  return [
    { key: 'api_key', label: t('usage.apiKeyFilter'), wrap: 150 },
    { key: 'model', label: t('usage.model'), sortable: true, wrap: 150 },
    { key: 'reasoning_effort', label: t('usage.reasoningEffort') },
    { key: 'inbound_endpoint', label: t('usage.inboundEndpoint'), wrap: 130 },
    { key: 'group', label: t('admin.usage.group'), wrap: 170 },
    { key: 'stream', label: t('usage.type') },
    { key: 'native_compaction', label: t('admin.usage.cols.nativeCompaction') },
    { key: 'billing_mode', label: t('admin.usage.billingMode') },
    { key: 'tokens', label: t('usage.tokens'), align: 'right' },
    { key: 'cost', label: t('usage.cost'), align: 'right' },
    { key: 'latency', label: t('usage.latency'), align: 'right' },
    ...(opts.tokenSpeed ? [{ key: 'token_speed', label: t('admin.usage.cols.tokenSpeed'), align: 'right' as const }] : []),
    { key: 'created_at', label: t('usage.time'), sortable: true },
    { key: 'ip_address', label: 'IP' },
    { key: 'ip_geo', label: t('admin.usage.cols.ipGeo') },
    { key: 'user_agent', label: t('usage.userAgent'), wrap: 320 },
  ]
}

/* ------------------------------------------------------------------ the admin error list (/admin/usage errors tab) */

/** Pinned: the identity, the HTTP code, the time and the details button. */
export const ADMIN_ERROR_ALWAYS_VISIBLE = ['email', 'status', 'created_at', 'actions'] as const
/**
 * Hidden until chosen: the parts that are rarely read in the list (the detail dialog has them all). The group too, so
 * the default row (邮箱 | 账号 | 模型 | 类型 | 分类 | 级别 | 状态码 | 响应内容 | 时间 | 详情) fits 1536px without a sideways scroll.
 */
export const ADMIN_ERROR_DEFAULT_HIDDEN = [
  'user_id', 'api_key', 'platform', 'upstream_model', 'inbound_endpoint', 'upstream_endpoint', 'group', 'request_type',
  'user_agent', 'client_ip', 'ip_geo',
] as const
/** The message column's cap: a message that needs more than two lines in it is read in the detail (G5). */
export const ADMIN_ERROR_MESSAGE_WRAP = 280
/** Below 768px: the e-mail (frozen), category, status and time, then the details button. */
export const ADMIN_ERROR_NARROW_DEFAULT_HIDDEN = [
  'user_id', 'api_key', 'account', 'platform', 'model', 'upstream_model', 'inbound_endpoint', 'upstream_endpoint',
  'group', 'type', 'severity', 'request_type', 'message', 'user_agent', 'client_ip', 'ip_geo',
] as const
export const ADMIN_ERROR_STORAGE_KEY = 'usage-error-hidden-columns'
export const ADMIN_ERROR_NARROW_STORAGE_KEY = 'usage-error-hidden-columns-narrow'
export const ADMIN_ERROR_VERSION_KEY = 'usage-error-hidden-columns-version'
export const ADMIN_ERROR_NARROW_VERSION_KEY = 'usage-error-hidden-columns-narrow-version'
export const ADMIN_ERROR_VERSION = 'r18-one-field-columns'
/**
 * 用户 → 邮箱 (+ 用户 ID); 端点 → 入站端点 (+ 上游端点); 模型 (+ 上游模型); 状态码 kept its HTTP code (its level is a default
 * column, shown; its request type an optional one, hidden); IP (+ 归属地).
 */
export const ADMIN_ERROR_SPLITS: readonly ColumnSplit[] = [
  { from: 'user', primary: 'email', secondary: ['user_id'] },
  { from: 'model', secondary: ['upstream_model'] },
  { from: 'endpoint', primary: 'inbound_endpoint', secondary: ['upstream_endpoint'] },
  { from: 'status', secondary: ['request_type'] },
  { from: 'client_ip', secondary: ['ip_geo'] },
]
export function migrateAdminErrorHidden(hidden: Set<string>): void {
  applyColumnSplits(hidden, ADMIN_ERROR_SPLITS)
}

/**
 * The admin error list's columns (OpsErrorLogTable; the usage page's errors tab and the ops modal), one field each:
 * the e-mail and the user id, the key, the request and the upstream model, the two endpoints, the level, the HTTP code
 * and the request type apart. The message wraps inside 280px (two lines at most; a longer one is read in the detail); it no longer takes the
 * table's spare room.
 */
export function adminErrorColumns(t: Translate): Column[] {
  return [
    { key: 'email', label: t('admin.usage.cols.email'), wrap: 180 },
    { key: 'user_id', label: t('admin.usage.cols.userId') },
    { key: 'api_key', label: t('admin.ops.errorLog.apiKey'), wrap: 150 },
    { key: 'account', label: t('admin.ops.errorLog.account'), wrap: 130 },
    { key: 'platform', label: t('admin.ops.errorLog.platform') },
    { key: 'model', label: t('admin.ops.errorLog.model'), sortable: true, wrap: 150 },
    { key: 'upstream_model', label: t('admin.usage.cols.upstreamModel'), wrap: 150 },
    { key: 'inbound_endpoint', label: t('usage.inboundEndpoint'), wrap: 130 },
    { key: 'upstream_endpoint', label: t('usage.upstreamEndpoint'), wrap: 130 },
    { key: 'group', label: t('admin.ops.errorLog.group'), wrap: 170 },
    { key: 'type', label: t('admin.ops.errorLog.type') },
    { key: 'category', label: t('usage.errors.category') },
    { key: 'severity', label: t('admin.usage.cols.severity') },
    { key: 'status', label: t('admin.ops.errorLog.status'), sortable: true, align: 'right' },
    { key: 'request_type', label: t('admin.usage.cols.requestType') },
    { key: 'message', label: t('admin.ops.errorLog.message'), wrap: ADMIN_ERROR_MESSAGE_WRAP },
    { key: 'created_at', label: t('admin.ops.errorLog.time'), sortable: true },
    { key: 'user_agent', label: t('usage.userAgent'), wrap: 320 },
    { key: 'client_ip', label: t('admin.ops.errorLog.ip') },
    { key: 'ip_geo', label: t('admin.usage.cols.ipGeo') },
    { key: 'actions', label: t('admin.ops.errorLog.details'), class: 'w-11 min-w-11 !px-0 text-center' },
  ]
}

/* ------------------------------------------------------------------ the user error list (/usage errors tab) */

export const USER_ERROR_STORAGE_KEY = 'user-usage-error-hidden-columns'
export const USER_ERROR_NARROW_STORAGE_KEY = 'user-usage-error-hidden-columns-narrow'
export const USER_ERROR_VERSION_KEY = 'user-usage-error-hidden-columns-version'
export const USER_ERROR_NARROW_VERSION_KEY = 'user-usage-error-hidden-columns-narrow-version'
export const USER_ERROR_VERSION = 'r18-one-field-columns'
/** Round 14 hid the platform (the group capsule carries its mark); round 18 also the request type, the IP and its region
 * (optional), so the default row fits 1536px. */
export const USER_ERROR_DEFAULT_HIDDEN = ['type', 'user_agent', 'platform', 'client_ip', 'ip_geo'] as const
export const USER_ERROR_NARROW_DEFAULT_HIDDEN = ['model', 'endpoint', 'client_ip', 'ip_geo', 'group', 'type', 'platform', 'message', 'user_agent'] as const
/** The message column's cap (two lines at most in it; a longer message is read in the detail dialog). */
export const USER_ERROR_MESSAGE_WRAP = 260
export const USER_ERROR_SPLITS: readonly ColumnSplit[] = [{ from: 'client_ip', secondary: ['ip_geo'] }]
export function migrateUserErrorHidden(hidden: Set<string>): void {
  applyColumnSplits(hidden, USER_ERROR_SPLITS)
}

/** The user error list's columns (UserErrorRequestsTable), one field each; the details button comes after them. */
export function userErrorColumns(t: Translate): Column[] {
  return [
    { key: 'key_name', label: t('usage.apiKeyFilter'), wrap: 150 },
    { key: 'model', label: t('usage.errors.model'), sortable: true, wrap: 150 },
    { key: 'endpoint', label: t('usage.inboundEndpoint'), wrap: 120 },
    { key: 'client_ip', label: 'IP' },
    { key: 'ip_geo', label: t('admin.usage.cols.ipGeo') },
    { key: 'group', label: t('admin.usage.group'), wrap: 150 },
    { key: 'type', label: t('usage.type') },
    { key: 'platform', label: t('usage.errors.platform') },
    { key: 'category', label: t('usage.errors.category') },
    { key: 'status', label: t('usage.errors.status'), sortable: true, align: 'right' },
    { key: 'message', label: t('usage.errors.message'), wrap: USER_ERROR_MESSAGE_WRAP },
    { key: 'created_at', label: t('usage.errors.time'), sortable: true },
    { key: 'user_agent', label: t('usage.userAgent'), wrap: 320 },
  ]
}

/* ------------------------------------------------------------------ two lines at most (G5) */

/**
 * Whether a message reads in at most `lines` lines of a `width`px column (R18 fix: measured, not estimated). In a browser
 * the message is laid out once, off screen, exactly as the cell shows it — the real BreakText (breaks at its spaces only,
 * CJK kept whole) in the cell's type (`textClass`, the page's font) inside `width`px — and its line boxes are counted;
 * a piece too long for the width (the cell would grow past its cap) does not fit either. A message that does not fit is
 * read in the detail dialog, whole, rather than making its row three or more lines tall (the cell offers the way there).
 * Without layout (tests) it falls back to an estimate: a CJK or full-width character counts twice a Latin one (~6.5px).
 */
export function fitsLines(text: string, width: number, lines = 2, textClass = 'text-sm'): boolean {
  const measured = measureLines(text, width, textClass)
  if (measured != null) return measured <= lines
  const perLine = width / 6.5
  let units = 0
  for (const ch of text) {
    if (ch === '\n') units = Math.ceil(units / perLine) * perLine
    else units += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1
  }
  return units <= perLine * lines * 0.9
}

const lineCache = new Map<string, number>()
let probe: HTMLDivElement | null = null
/** The message's line count as laid out in `width`px (Infinity when a piece overflows it), or null without layout. */
function measureLines(text: string, width: number, textClass: string): number | null {
  if (typeof document === 'undefined' || !document.body) return null
  const key = `${textClass}|${width}|${text}`
  const cached = lineCache.get(key)
  if (cached !== undefined) return cached
  if (!probe) {
    probe = document.createElement('div')
    probe.setAttribute('aria-hidden', 'true')
    probe.style.cssText = 'position:absolute;left:-10000px;top:0;visibility:hidden;pointer-events:none;white-space:normal;contain:layout style;'
  }
  if (!probe.isConnected) document.body.appendChild(probe)
  probe.style.width = `${width}px`
  render(h(BreakText, { text, kind: 'plain', class: textClass }), probe)
  const el = probe.firstElementChild as HTMLElement | null
  const rects = el ? Array.from(el.getClientRects()) : []
  let count: number | null = null
  if (el && rects.length && rects[0].height > 0) {
    const tops = new Set(rects.map((r) => Math.round(r.top)))
    count = probe.scrollWidth > width + 0.5 ? Infinity : tops.size
  }
  render(null, probe)
  if (count == null) return null
  // (measured before the page's own font has loaded, the answer is not kept: the next render asks again)
  if (typeof document.fonts === 'undefined' || document.fonts.status === 'loaded') {
    if (lineCache.size > 500) lineCache.clear()
    lineCache.set(key, count)
  }
  return count
}
