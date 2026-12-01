<template>
  <!-- One line per limit (prototype): its name, what is in use against it, and a 2px bar; the 5h / 7d usage windows
       follow when the account's usage is loaded. The concurrency, every account's first line, is named in the column's
       header (round 10): its value starts the line, its name read out to screen readers only. -->
  <div class="cap" data-test="account-capacity">
    <template v-for="line in lines" :key="line.key">
      <span class="cap__l" :class="{ 'sr-only': line.key === 'concurrency' }">{{ line.label }}</span>
      <span class="cap__v num" :class="[`cap__v--${line.tone}`, { 'cap__v--lead': line.key === 'concurrency' }]" :data-cap="line.key" v-tip="() => tipOf(line)">
        {{ line.current }}/{{ line.max }}<template v-if="line.group != null"><span class="cap__g">/</span><span class="cap__g" data-test="capacity-group-current">{{ line.group }}</span></template><span v-if="line.suffix" class="cap__suffix">{{ line.suffix }}</span>
      </span>
      <HBar :value="line.ratio" :tone="BAR_TONES[line.tone]" class="cap__bar" />
    </template>
    <template v-for="win in windows" :key="win.key">
      <span class="cap__l">{{ win.label }}</span>
      <span class="cap__v num" :class="`cap__v--${win.tone}`" :data-cap="win.key">{{ win.text }}</span>
      <HBar :value="win.value" :tone="win.tone === 'red' ? 'err' : win.tone === 'yellow' ? 'warn' : 'ok'" class="cap__bar" />
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * Capacity column (spec 4.1, prototype): what is in use against each limit the account has. The lines and their tips
 * are the old badges' ones: concurrency always (with this group's share when the list is filtered to a group); for
 * Anthropic OAuth / setup-token the 5h window cost, sessions and RPM when limited; for API key and Bedrock the
 * daily, weekly and total quota when set. A chip with the UI font's tabular digits, no icons (a short label names each
 * line when there are several), filled by how much of the limit is in use, on the thresholds of the badges before the
 * redesign (12.4): neutral while nothing is in use, then green, yellow from 80%, orange at a soft limit and red at the
 * hard one; concurrency is yellow as soon as anything runs and red when full. Money drops whole ".00" so a line fits the column, and from $1,000 takes the three-digit
 * abbreviation ($1.23K); the tip has the exact amounts. Each line is name · value · bar on one grid row: the value is
 * written whole (the column is sized for it), never ended in an ellipsis.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import HBar from '@/components/viz/HBar.vue'
import type { Account, AccountUsageInfo } from '@/types'
import { formatCompactMoney } from '@/utils/compactNumber'
import { vTip } from '@/utils/tip'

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

const lines = computed<CapLine[]>(() => {
  const a = props.account
  return [
    concurrencyLine(),
    windowCostLine(),
    sessionsLine(),
    rpmLine(),
    quotaLine('quota_daily', 'D', a.quota_daily_used, a.quota_daily_limit),
    quotaLine('quota_weekly', 'W', a.quota_weekly_used, a.quota_weekly_limit),
    quotaLine('quota_total', t('admin.accounts.capacity.labels.total'), a.quota_used, a.quota_limit)
  ].filter((line): line is CapLine => line !== null)
})

/** The 5h and 7d windows of a loaded usage answer; utilization is already a percent and may pass 100. */
const windows = computed(() => {
  const usage = props.usage
  if (!usage) return []
  return ([['five_hour', '5h'], ['seven_day', '7d']] as const).flatMap(([key, label]) => {
    const value = usage[key]?.utilization
    if (value == null || !Number.isFinite(value)) return []
    const tone: Tone = value >= 100 ? 'red' : value >= 80 ? 'yellow' : value > 0 ? 'green' : 'neutral'
    return [{ key, label, value, text: `${Math.round(value)}%`, tone }]
  })
})
</script>

<style scoped>
/* A small grid (prototype): name · value · 2px bar. The value is written whole (tabular digits), the bar takes what is
   left (none when a long amount takes it all). The concurrency's value starts its line, its name in the header. Lines
   are 18px with nothing between them (round 12), as the recent status's: three lines are 54px, inside the 68px row. */
.cap {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr);
  align-items: center;
  column-gap: 6px;
  min-width: 0;
}
.cap__l {
  color: var(--ink-3);
  font-size: var(--fs-micro);
  line-height: 18px;
  white-space: nowrap;
}
.cap__v {
  color: var(--ink-1);
  font-size: var(--fs-small);
  line-height: 18px;
  text-align: right;
  white-space: nowrap;
}
.cap__v--lead {
  grid-column: 1 / span 2;
  text-align: left;
}
.cap__v--neutral {
  color: var(--ink-3);
}
.cap__v--green {
  color: var(--ok-ink);
}
.cap__v--orange,
.cap__v--yellow {
  color: var(--warn-ink);
  font-weight: var(--fw-medium);
}
.cap__v--red {
  color: var(--err-ink);
  font-weight: var(--fw-medium);
}
.cap__g,
.cap__suffix {
  color: var(--ink-3);
  font-weight: normal;
}
/* The smaller suffix ("[T]") keeps to its line: at the line's 18px it sat a pixel lower and made the line 19px. */
.cap__suffix {
  margin-left: 3px;
  font-size: var(--fs-micro);
  line-height: 1;
}
.cap__bar {
  display: block;
  min-width: 0;
}
</style>
