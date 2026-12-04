<template>
  <!-- Round 18 (owner decision 2, G3, G5): right-aligned, at most two lines — the concurrency in a tinted capsule whose
       colour follows its bar (its name read out to screen readers only, the header is just "容量"), the 64px bar under
       it, then one line for the other limits: the most used one, and "+N" for the rest, listed in its tip. -->
  <div class="cap" data-test="account-capacity">
    <span class="cap__lead">
      <span class="sr-only">{{ lead.label }}</span>
      <span class="cap__v cap__pill num" :data-cap="lead.key" :data-tone="lead.tone" v-tip="() => tipOf(lead)">
        <span>{{ lead.current }}</span><span class="cap__s">/</span><span>{{ lead.max }}</span><template v-if="lead.group != null"><span class="cap__s">/</span><span data-test="capacity-group-current">{{ lead.group }}</span></template>
      </span>
    </span>
    <HBar :value="lead.ratio" :tone="BAR_TONES[lead.tone]" class="cap__bar" />
    <!-- The name, a space, the value; then "+N" when there are more. -->
    <span v-if="second" class="cap__line">
      <span class="cap__l">{{ second.label }}</span> <span class="cap__v num" :class="`cap__v--${second.tone}`" :data-cap="second.key" :data-tone="second.tone" v-tip="() => second?.tip ?? ''">{{ second.text }}</span><button
        v-if="folded.length"
        type="button"
        class="cap__more num"
        :aria-label="t('admin.accounts.capacity.moreLimits', { n: folded.length })"
        v-tip="foldedTip"
        data-stop
        data-test="capacity-more"
        @click="showTipNow($event.currentTarget)"
      >+{{ folded.length }}</button>
    </span>
  </div>
</template>

<script setup lang="ts">
/**
 * Capacity column (spec 4.1, prototype): what is in use against each limit the account has. The lines and their tips
 * are the old badges' ones: concurrency always (with this group's share when the list is filtered to a group); for
 * Anthropic OAuth / setup-token the 5h window cost, sessions and RPM when limited; for API key and Bedrock the
 * daily, weekly and total quota when set. Each limit has a tone by how much of it is in use, on the thresholds of the
 * badges before the redesign (12.4): neutral while nothing is in use, then green, yellow from 80%, orange at a soft
 * limit and red at the hard one; concurrency green while low, amber from 70%, red when full (round 10).
 *
 * Round 18 (owner decision 2): the concurrency's figure is a capsule — monospace digits, the slashes in a quiet grey, a
 * tinted wash whose colour follows the bar under it: grey while nothing runs, green in use, yellow from 70%, red when
 * full; a list filtered to a group keeps the group's share as a third number in the same capsule. The cell is
 * right-aligned (G3: the header's label ends where the figures do; round 17 centred both) and at most two lines (G5):
 * under the bar one line for the other limits — the one most used (its share of its limit; the first on a tie), its
 * short name in the third ink and its value in the second (amber or red only near or at the limit), then "+N" for the
 * others, each listed in its tip (until round 18 a line each, four or five lines for an Anthropic OAuth account). Money
 * drops whole ".00", and from $1,000 takes the three-digit abbreviation ($1.23K); the tips have the exact amounts.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import HBar from '@/components/viz/HBar.vue'
import type { Account, AccountUsageInfo } from '@/types'
import { formatCompactMoney } from '@/utils/compactNumber'
import { showTipNow, vTip } from '@/utils/tip'

const props = defineProps<{
  account: Account
  /** The account's usage windows when loaded (the usage source): 5h and 7d are added as lines. */
  usage?: AccountUsageInfo | null
}>()

const { t } = useI18n()

type Tone = 'neutral' | 'green' | 'yellow' | 'orange' | 'red'

interface CapLine {
  key: string
  label: string
  current: string | number
  max: string | number
  tone: Tone
  tip: string
  /** What is in use as a share of the limit, in percent (the bar); null without a limit. */
  ratio: number | null
  group?: number | null
  suffix?: string
}
/** The bar's colour, the value's (round 10: by load, low green, high amber, full red); nothing in use, the faint ink. */
const BAR_TONES: Record<Tone, 'neutral' | 'ok' | 'warn' | 'err'> = { neutral: 'neutral', green: 'ok', yellow: 'warn', orange: 'warn', red: 'err' }
/** Concurrency in use from this share of the limit reads amber (round 10: low green, high amber, full red). */
const CONCURRENCY_HIGH = 0.7
const pctOf = (used: number, limit: number | null | undefined) => (limit != null && limit > 0 ? (used / limit) * 100 : null)

const exactMoney = (value: number | null | undefined) => `$${(value ?? 0).toFixed(2)}`
/** $4.20, $30 (a whole amount without ".00"); from $1,000 $1.23K, $12.3K … */
const shortMoney = (value: number | null | undefined) => {
  const cents = Math.round((value ?? 0) * 100)
  if (cents >= 100_000) return formatCompactMoney(value)
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`
}
const withAmounts = (tip: string, used: number, limit: number) => [tip, `${exactMoney(used)} / ${exactMoney(limit)}`].filter(Boolean).join('\n')

const isAnthropicOAuthOrSetupToken = computed(() =>
  props.account.platform === 'anthropic' && (props.account.type === 'oauth' || props.account.type === 'setup-token')
)
const isQuotaEligible = computed(() => props.account.type === 'apikey' || props.account.type === 'bedrock')
const limited = (value: number | null | undefined): value is number => value != null && value > 0
/** The first threshold reached gives the tone; below them all, green while something is in use, neutral at zero. */
const toneOf = (value: number, steps: [threshold: number, tone: Tone][]): Tone =>
  steps.find(([threshold]) => value >= threshold)?.[1] ?? (value > 0 ? 'green' : 'neutral')

function concurrencyLine(): CapLine {
  const current = props.account.current_concurrency || 0
  const max = props.account.concurrency
  // Only a list filtered to one group carries the group's share.
  const group = props.account.current_group_concurrency
  return {
    key: 'concurrency',
    label: t('admin.accounts.capacity.labels.concurrency'),
    current,
    max,
    tone: current <= 0 ? 'neutral' : current >= max ? 'red' : current >= max * CONCURRENCY_HIGH ? 'yellow' : 'green',
    ratio: pctOf(current, max),
    group: group ?? null,
    tip: group == null ? '' : t('admin.accounts.capacity.concurrencyGroup', { current, max, group })
  }
}

function windowCostLine(): CapLine | null {
  const limit = props.account.window_cost_limit
  if (!isAnthropicOAuthOrSetupToken.value || !limited(limit)) return null
  const current = props.account.current_window_cost ?? 0
  const reserve = props.account.window_cost_sticky_reserve || 10
  const tip = current >= limit + reserve
    ? t('admin.accounts.capacity.windowCost.blocked')
    : current >= limit ? t('admin.accounts.capacity.windowCost.stickyOnly') : t('admin.accounts.capacity.windowCost.normal')
  return {
    key: 'window_cost',
    label: t('admin.accounts.capacity.labels.windowCost'),
    current: shortMoney(current),
    max: shortMoney(limit),
    tone: toneOf(current, [[limit + reserve, 'red'], [limit, 'orange'], [limit * 0.8, 'yellow']]),
    ratio: pctOf(current, limit),
    tip: withAmounts(tip, current, limit)
  }
}

function sessionsLine(): CapLine | null {
  const max = props.account.max_sessions
  if (!isAnthropicOAuthOrSetupToken.value || !limited(max)) return null
  const current = props.account.active_sessions ?? 0
  const idle = props.account.session_idle_timeout_minutes || 5
  return {
    key: 'sessions',
    label: t('admin.accounts.capacity.labels.sessions'),
    current,
    max,
    tone: toneOf(current, [[max, 'red'], [max * 0.8, 'yellow']]),
    ratio: pctOf(current, max),
    tip: current >= max ? t('admin.accounts.capacity.sessions.full', { idle }) : t('admin.accounts.capacity.sessions.normal', { idle })
  }
}

function rpmLine(): CapLine | null {
  const base = props.account.base_rpm
  if (!isAnthropicOAuthOrSetupToken.value || !limited(base)) return null
  const current = props.account.current_rpm ?? 0
  const tiered = (props.account.rpm_strategy || 'tiered') !== 'sticky_exempt'
  const buffer = props.account.rpm_sticky_buffer ?? Math.max(1, Math.floor(base / 5))
  let tip: string
  if (tiered) {
    if (current >= base + buffer) tip = t('admin.accounts.capacity.rpm.tieredBlocked', { buffer })
    else if (current >= base) tip = t('admin.accounts.capacity.rpm.tieredStickyOnly', { buffer })
    else if (current >= base * 0.8) tip = t('admin.accounts.capacity.rpm.tieredWarning')
    else tip = t('admin.accounts.capacity.rpm.tieredNormal')
  } else if (current >= base) tip = t('admin.accounts.capacity.rpm.stickyExemptOver')
  else if (current >= base * 0.8) tip = t('admin.accounts.capacity.rpm.stickyExemptWarning')
  else tip = t('admin.accounts.capacity.rpm.stickyExemptNormal')
  return {
    key: 'rpm',
    label: t('admin.accounts.capacity.labels.rpm'),
    current,
    max: base,
    tone: toneOf(current, [...(tiered ? [[base + buffer, 'red'] as [number, Tone]] : []), [base, 'orange'], [base * 0.8, 'yellow']]),
    ratio: pctOf(current, base),
    suffix: tiered ? '[T]' : '[S]',
    tip
  }
}

function quotaLine(key: string, label: string, used: number | null | undefined, limit: number | null | undefined): CapLine | null {
  if (!isQuotaEligible.value || !limited(limit)) return null
  const value = used ?? 0
  const tip = value >= limit ? t('admin.accounts.capacity.quota.exceeded') : t('admin.accounts.capacity.quota.normal')
  return { key, label, current: shortMoney(value), max: shortMoney(limit), tone: toneOf(value, [[limit, 'red'], [limit * 0.8, 'yellow']]), ratio: pctOf(value, limit), tip: withAmounts(tip, value, limit) }
}

/** The line's tip: what the limit means now, with exact amounts for money. */
const tipOf = (line: CapLine) => line.tip

/** A limit under the bar: its short name, its value as written, its tone, its share of the limit and its tip. */
interface OtherLimit {
  key: string
  label: string
  text: string
  tone: Tone
  ratio: number | null
  tip: string
}

/** The concurrency, every account's first limit: the figure on top and the bar. */
const lead = computed(concurrencyLine)
/** The other limits, a line each under the bar. */
const rest = computed<CapLine[]>(() => {
  const a = props.account
  return [
    windowCostLine(),
    sessionsLine(),
    rpmLine(),
    quotaLine('quota_daily', 'D', a.quota_daily_used, a.quota_daily_limit),
    quotaLine('quota_weekly', 'W', a.quota_weekly_used, a.quota_weekly_limit),
    quotaLine('quota_total', t('admin.accounts.capacity.labels.total'), a.quota_used, a.quota_limit)
  ].filter((line): line is CapLine => line !== null)
})

/** The 5h and 7d windows of a loaded usage answer; utilization is already a percent and may pass 100. */
const windows = computed<OtherLimit[]>(() => {
  const usage = props.usage
  if (!usage) return []
  return ([['five_hour', '5h'], ['seven_day', '7d']] as const).flatMap(([key, label]) => {
    const value = usage[key]?.utilization
    if (value == null || !Number.isFinite(value)) return []
    const tone: Tone = value >= 100 ? 'red' : value >= 80 ? 'yellow' : value > 0 ? 'green' : 'neutral'
    return [{ key, label, text: `${Math.round(value)}%`, tone, ratio: value, tip: '' }]
  })
})

/** Every limit besides the concurrency, in their order: the other limits, then the usage windows. */
const others = computed<OtherLimit[]>(() => [
  ...rest.value.map((line) => ({
    key: line.key,
    label: line.label,
    text: `${line.current}/${line.max}${line.suffix ? ` ${line.suffix}` : ''}`,
    tone: line.tone,
    ratio: line.ratio,
    tip: line.tip
  })),
  ...windows.value
])
/** The line under the bar: the limit most used, the first of them on a tie. */
const second = computed<OtherLimit | null>(() =>
  others.value.reduce<OtherLimit | null>((top, line) => (!top || (line.ratio ?? -1) > (top.ratio ?? -1) ? line : top), null)
)
/** The rest, behind "+N". */
const folded = computed(() => others.value.filter((line) => line !== second.value))
const foldedTip = () => folded.value.map((line) => `${line.label} ${line.text}`).join('\n')
</script>

<style scoped>
/* Round 18: a right-aligned stack — the concurrency's capsule (20px), its 2px bar 64px wide, then at most one 15px line
   for the other limits: 42px, inside the 68px row. */
.cap {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: flex-end;
  text-align: right;
}
.cap__lead {
  color: var(--ink-1);
  font-size: var(--fs-small);
  line-height: 18px;
  white-space: nowrap;
}
/* The capsule (owner decision 2, the owner's sample): monospace digits, the slashes quiet, a 4px rounded wash in the
   bar's colour. */
.cap__pill {
  display: inline-flex;
  align-items: baseline;
  padding: 1px 7px;
  border-radius: 4px;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 12.5px;
  line-height: 18px;
  letter-spacing: 0;
}
.cap__s {
  padding: 0 3px;
  color: var(--ink-4);
}
.cap__pill[data-tone='neutral'] {
  background: color-mix(in oklab, var(--ink-3) 14%, transparent);
  color: var(--ink-3);
}
.cap__pill[data-tone='green'] {
  background: var(--ok-soft);
  color: var(--ok-ink);
}
.cap__pill[data-tone='yellow'],
.cap__pill[data-tone='orange'] {
  background: var(--warn-soft);
  color: var(--warn-ink);
}
.cap__pill[data-tone='red'] {
  background: var(--err-soft);
  color: var(--err-ink);
}
.cap__bar {
  display: block;
  width: 64px;
  min-width: 0;
  max-width: 100%;
  margin: 3px 0 2px;
}
/* The other limits' line: one line, the name and the value whole (the column is as wide as it). Its figures end where
   the capsule's digits do, inside the capsule's 7px trailing padding, so the header's label (inset the same) ends with
   every figure of the cell (R-render #16, |EDGE-R| ≤ 4px). */
.cap__line {
  padding-inline-end: 7px;
  font-size: var(--fs-micro);
  line-height: 15px;
  white-space: nowrap;
}
.cap__l {
  color: var(--ink-3);
}
.cap__line .cap__v {
  color: var(--ink-2);
}
.cap__line .cap__v--orange,
.cap__line .cap__v--yellow {
  color: var(--warn-ink);
}
.cap__line .cap__v--red {
  color: var(--err-ink);
}
/* "+N": the folded limits, listed in its tip (a tap or click shows it at once). */
.cap__more {
  margin-left: 4px;
  padding: 0 2px;
  border: 0;
  border-radius: var(--r-ctl, 4px);
  background: transparent;
  color: var(--ink-3);
  font: inherit;
  cursor: pointer;
}
@media (hover: hover) {
  .cap__more:hover {
    color: var(--ink-1);
  }
}
.cap__more:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
</style>
