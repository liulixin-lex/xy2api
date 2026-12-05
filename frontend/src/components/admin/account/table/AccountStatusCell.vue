<template>
  <div ref="rootRef" class="account-status" data-test="account-status" :data-state="view.state" :data-stop="stopsTap ? '' : undefined" v-tip="tip" @pointerdown="onPress" @click="onTap">
    <span class="status-dot" :class="`status-dot--${view.tone}`" aria-hidden="true"></span>
    <component
      :is="view.state === 'temp' ? 'button' : 'span'"
      :type="view.state === 'temp' ? 'button' : undefined"
      class="account-status__label"
      :class="{
        'status-text-normal': view.state === 'paused',
        'account-status__label--ok': view.state === 'ok',
        'account-status__label--error': view.state === 'error',
        'account-status__label--back': BACK_STATES.has(view.state),
        'account-status__label--button': view.state === 'temp'
      }"
      :aria-label="view.state === 'temp' ? t('admin.accounts.status.viewTempUnschedDetails') : undefined"
      @click="view.state === 'temp' && emit('show-temp-unsched', account)"
    >
      {{ view.label }}<span v-if="view.code" class="account-status__code">{{ view.code }}</span>
    </component>
    <span v-if="detail" ref="detailRef" class="account-status__detail" :class="{ 'is-folded': detailFolded, 'is-countdown': !!remaining }">{{ detail }}<span v-if="countdownPad" ref="padRef" class="account-status__pad" aria-hidden="true">{{ countdownPad }}</span></span>
  </div>
</template>

<script setup lang="ts">
/**
 * Status column (prototype): a dot and a word. Normal reads in the green status text (round 9), paused (scheduling
 * off, the shared hollow ring) in the shared secondary status text; rate limited, overloaded, temporarily unschedulable and over quota read in the amber
 * status text at 500 (12.1-4), the first three with a small code and a countdown on the page's shared clock; an error
 * is red with its reason. Model-level limits are counted and listed in
 * the tip. Only a row with an end time still ahead reads the clock, so the others do not redraw every second (7d-5,
 * 7g-1: the backend keeps an end time after it passes). The detail line shows whole or folds away whole (T1, no "…"):
 * the tip always has it.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { StatusDotTone } from '@/components/common/StatusDot.vue'
import { currentTime, useLiveClock } from '@/composables/useLiveClock'
import { usePointerCoarse } from '@/composables/usePointerCoarse'
import { IQ_GATE_KEY_PREFIX } from '@/components/admin/account/iqCheckPresentation'
import type { Account } from '@/types'
import { showTipNow, vTip } from '@/utils/tip'
import { activeStreamOnly, streamOnlyRemaining, type AccountCapabilityLearned } from '@/utils/accountCapability'
import { formatRemaining, formatShortTime, msLeft } from './accountTime'
import { unwatchWidth, watchWidth } from './sharedResize'

const props = defineProps<{ account: Account }>()
const emit = defineEmits<{ 'show-temp-unsched': [account: Account] }>()
const { t } = useI18n()
const now = useLiveClock()

type State = 'error' | 'inactive' | 'limited' | 'overloaded' | 'temp' | 'quota' | 'paused' | 'ok'
/** Abnormal but not an error: the words in the amber status text (12.1-4). */
const BACK_STATES = new Set<State>(['limited', 'overloaded', 'temp', 'quota'])
interface View { state: State; tone: StatusDotTone; label: string; code?: string; until?: string | null }

const exceeded = (used?: number | null, limit?: number | null) => typeof limit === 'number' && limit > 0 && typeof used === 'number' && used >= limit

/** Time left until `until` on the page's shared clock; the clock is read only for an end time still ahead. */
const left = (until: string | null | undefined) => (msLeft(until, currentTime()) === null ? null : msLeft(until, now.value))

const view = computed<View>(() => {
  const a = props.account
  if (a.status === 'error') return { state: 'error', tone: 'error', label: t('admin.accounts.status.error') }
  if (a.status !== 'active') return { state: 'inactive', tone: 'off', label: t('admin.accounts.status.inactive') }
  if (left(a.rate_limit_reset_at) !== null) return { state: 'limited', tone: 'back', label: t('admin.accounts.status.rateLimited'), code: '429', until: a.rate_limit_reset_at }
  if (left(a.overload_until) !== null) return { state: 'overloaded', tone: 'back', label: t('admin.accounts.status.overloaded'), code: '529', until: a.overload_until }
  if (left(a.temp_unschedulable_until) !== null) return { state: 'temp', tone: 'back', label: t('admin.accounts.status.tempUnschedulable'), until: a.temp_unschedulable_until }
  if (exceeded(a.quota_used, a.quota_limit) || exceeded(a.quota_daily_used, a.quota_daily_limit) || exceeded(a.quota_weekly_used, a.quota_weekly_limit)) {
    return { state: 'quota', tone: 'back', label: t('admin.accounts.status.quotaExceeded') }
  }
  if (!a.schedulable) return { state: 'paused', tone: 'off', label: t('admin.accounts.status.paused') }
  return { state: 'ok', tone: 'ok', label: t('admin.accounts.status.active') }
})

type ModelLimit = { model: string; reset_at: string }
const modelLimits = computed<ModelLimit[]>(() => {
  const limits = (props.account.extra as Record<string, unknown> | undefined)?.model_rate_limits as Record<string, { rate_limit_reset_at: string }> | undefined
  return Object.entries(limits ?? {})
    .filter(([model, info]) => !model.startsWith(IQ_GATE_KEY_PREFIX) && left(info?.rate_limit_reset_at) !== null)
    .map(([model, info]) => ({ model, reset_at: info.rate_limit_reset_at }))
})

/** The countdown's time left ("1h 9m"), while the state has an end time still ahead. */
const remaining = computed(() => {
  if (view.value.state === 'error' || !view.value.until) return ''
  const ms = left(view.value.until)
  return ms === null ? '' : formatRemaining(t, ms)
})
const detail = computed(() => {
  const state = view.value.state
  if (state === 'error') return props.account.error_message?.trim() ?? ''
  if (view.value.until) return remaining.value ? t('admin.accounts.table.statusUntil', { time: remaining.value }) : ''
  if (modelLimits.value.length) return t('admin.accounts.table.modelLimits', { n: modelLimits.value.length })
  return ''
})
/**
 * Round 20: the countdown keeps its width while it runs, so its column stays still (it ticks on the page's clock, also
 * while the list scrolls). Its figures are tabular, and each number of the time takes two figures' room: an unseen "0"
 * at the line's end for each number written with one ("1h 9m" as wide as "1h 10m"). Nothing seen moves; only a change
 * of unit (an hour or a day left) changes the width.
 */
const countdownPad = computed(() => '0'.repeat((remaining.value.match(/\d+/g) ?? []).reduce((n, run) => n + Math.max(0, 2 - run.length), 0)))

const rootRef = ref<HTMLElement | null>(null)
const detailRef = ref<HTMLElement | null>(null)
const padRef = ref<HTMLElement | null>(null)
const detailFolded = ref(false)
/**
 * Whether the detail line is wider than its column (measured the same folded or not: it keeps its box). The countdown's
 * unseen pad does not count: the line folds exactly when its words do not fit.
 */
const measureDetail = () => {
  const el = detailRef.value
  detailFolded.value = !!el && el.scrollWidth - (padRef.value?.offsetWidth ?? 0) > el.clientWidth
}
/**
 * Measured in the observer's first report, right after layout: a whole page of these cells mounting at once must not
 * each force a layout while the list is being applied. Only a cell with a detail line is watched (round 10): most rows
 * have none, and a row the list windows into view while it scrolls then creates no observer. All the cells share one
 * observer (round 10, T9): a row brought in by the scroll adds its root to it, a row leaving takes it off.
 */
let watching = false
const watchDetail = () => {
  const root = rootRef.value
  if (!detail.value) {
    if (watching && root) unwatchWidth(root)
    watching = false
    detailFolded.value = false
    return
  }
  if (watching || !root) return void nextTick(measureDetail)
  if (!watchWidth(root, measureDetail)) return void nextTick(measureDetail)
  watching = true
}
onMounted(watchDetail)
watch(detail, watchDetail)
onBeforeUnmount(() => {
  if (watching && rootRef.value) unwatchWidth(rootRef.value)
  watching = false
})

/**
 * The learned stream-only entries still ahead (review 3, #12): on the page's shared clock while one is, so the status
 * stops having a tip (and taking taps) once the last expires; the tip and hasTip read this one answer.
 */
const learnedLimits = computed(() => {
  const learned = (props.account as Account & { capability_learned?: AccountCapabilityLearned[] | null }).capability_learned
  return activeStreamOnly(learned, currentTime()).length ? activeStreamOnly(learned, now.value) : []
})
const tip = () => {
  const lines: string[] = []
  if (view.value.state === 'error' && props.account.error_message) lines.push(props.account.error_message)
  if (view.value.state === 'temp' && props.account.temp_unschedulable_reason) lines.push(props.account.temp_unschedulable_reason)
  // The countdown line may be cut at narrow widths: the tip has it whole, with the end time.
  if (view.value.until) {
    if (detail.value) lines.push(detail.value)
    lines.push(t('admin.accounts.status.tempUnschedulableUntil', { time: formatShortTime(view.value.until) }))
  }
  for (const limit of modelLimits.value) lines.push(t('admin.accounts.status.modelRateLimitedUntil', { model: limit.model, time: formatShortTime(limit.reset_at) }))
  // Round 18: a learned stream-only limit is a column of its own (optional, "能力"); the status's tip still says it.
  const learned = learnedLimits.value
  if (learned.length) {
    const { unit, n } = streamOnlyRemaining(learned, currentTime())
    lines.push(`${t('admin.resilience.capability.badge')} · ${t('admin.resilience.capability.left', { time: t(`admin.resilience.capability.${unit}`, { n }) })}`)
  }
  return lines.join('\n')
}
/**
 * Round 20: a tap on the status shows its tip (showTipNow): a touch screen has no hover, and a reason wider than the
 * cap is folded into the tip (a phone keeps the cap from round 20). While there is a tip, a touch screen's status
 * carries `data-stop`, so the tap does not open the drawer as well (AccountsView's ROW_CONTROLS). A mouse is as before:
 * hovering shows the tip and a click opens the drawer. The temp state's own button keeps its dialog.
 * Review 3 (#13): what counts is the pointer that pressed, not only the device's primary one: a mouse on a touch-first
 * device clicks as on a desktop (the drawer opens; its press takes `data-stop` off before the click), and only a
 * touch or pen activation that shows the tip is kept from the row.
 */
const coarse = usePointerCoarse()
/** Whether tip() writes anything, without writing it (a touch screen asks it of every row as the page draws them). */
const hasTip = computed(() => {
  const account = props.account
  const state = view.value.state
  return (
    (state === 'error' && !!account.error_message) ||
    (state === 'temp' && !!account.temp_unschedulable_reason) ||
    !!view.value.until ||
    modelLimits.value.length > 0 ||
    learnedLimits.value.length > 0
  )
})
/** The kind of the last press on the status ('' before any: the device's primary pointer then). */
const pressedBy = ref('')
const onPress = (event: PointerEvent) => {
  pressedBy.value = event.pointerType ?? ''
}
const stopsTap = computed(() => coarse.value && hasTip.value && pressedBy.value !== 'mouse')
const onTap = (event: MouseEvent) => {
  // The click's own pointer where the browser gives it (a click is a PointerEvent), else the press before it.
  const by = (event as PointerEvent).pointerType || pressedBy.value
  if (!coarse.value || by === 'mouse' || !hasTip.value || (event.target as Element | null)?.closest('button')) return
  showTipNow(event.currentTarget)
}
</script>

<style scoped>
/* The words take the cell's primary colour; .status-text-normal (shared) sets normal and paused apart (7e-4). */
.account-status {
  position: relative;
  color: var(--color-text-primary);
  display: grid;
  grid-template-columns: 12px auto;
  row-gap: 2px;
  align-items: center;
  justify-content: start;
  min-width: 0;
}
/* The dot stays on the word's first line when the word and its code take two (centred on it, as on one line). */
.account-status > .status-dot {
  align-self: start;
  margin-top: calc((var(--line-height-body) - var(--dot-size, 7px)) / 2);
}
/* The word and its code share a line when they fit the column's 80px; otherwise the code goes under the word
   ("Rate Limited" / "429" in English), and a two-word state goes onto two lines, never past the cell. */
.account-status__label {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 6px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  font-size: var(--font-size-body);
  line-height: var(--line-height-body);
  text-align: left;
  white-space: normal;
}
.account-status__label--ok {
  color: var(--color-status-ok-text);
}
.account-status__label--error {
  color: var(--color-status-error-text);
  font-weight: var(--font-weight-medium);
}
.account-status__label--back {
  color: var(--color-status-back-text);
  font-weight: var(--font-weight-medium);
}
.account-status__label--button {
  cursor: pointer;
  text-decoration: underline dotted 1px;
  text-underline-offset: 3px;
}
.account-status__code {
  display: inline-block;
  padding: 0 4px;
  border-radius: var(--radius-xs);
  background: var(--color-bg-pill);
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-small);
  white-space: nowrap;
}
.account-status__detail {
  grid-column: 2;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
  line-height: var(--line-height-small);
  white-space: nowrap;
}
/* Round 20: a countdown's figures are of one width; its pad holds the room of the figures a shorter time leaves out. */
.account-status__detail.is-countdown {
  font-variant-numeric: tabular-nums;
}
.account-status__pad {
  visibility: hidden;
  user-select: none;
}
/* Folded: out of the flow and unseen, still laid out in its column's width so it measures the same. */
.account-status__detail.is-folded {
  position: absolute;
  left: 12px;
  right: 0;
  visibility: hidden;
  pointer-events: none;
}
</style>
