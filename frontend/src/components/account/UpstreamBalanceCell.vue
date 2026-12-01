<template>
  <!-- Round 10: the details are the shared tip card (v-tip: hover, keyboard focus, a tap or click), one element for the
       whole page. The former HelpTooltip put a tooltip of its own into <body> for every row, so each row the list
       windowed in or out of view changed <body> and laid the whole page out again while it scrolled. -->
  <div class="ubal-cell" :data-testid="item ? 'upstream-balance-details' : undefined">
    <span
      v-if="item"
      :class="valueClass"
      tabindex="0"
      v-tip="tipCard"
      data-stop
      data-testid="upstream-balance-value"
      @click="showTipNow($event.currentTarget)"
    >{{ displayValue }}</span>
    <span v-else class="ubal ubal--none ubal--plain" data-testid="upstream-balance-value">—</span>
  </div>
</template>

<script setup lang="ts">
// 上游余额列单元格（xy-upstream-balance）：只展示父组件传入的缓存值，不发请求、不带定时器。
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { showTipNow, vTip, type TipCard } from '@/utils/tip'
import type { UpstreamBalanceItem } from '@/api/admin/accounts'

const props = defineProps<{
  item?: UpstreamBalanceItem
  /** 已按 server_time 校正过时钟偏差的当前时间（毫秒） */
  now: number
}>()

const { t } = useI18n()

// 后端最近一次尝试失败且已超过 3 分钟没有成功，或无论如何超过 10 分钟没有成功：变灰。
const STALE_AFTER_FAILED_ATTEMPT_MS = 3 * 60 * 1000
const STALE_AFTER_MS = 10 * 60 * 1000

const usdFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})

// 先四舍五入到分再格式化，-0.004 之类显示 $0.00 而不是 -$0.00；真实的负数（上游欠费）原样显示。
function formatUsd(value: number): string {
  const cents = Math.round(value * 100) / 100
  return usdFormatter.format(cents === 0 ? 0 : cents)
}

function parseTime(value: string | null | undefined): number {
  return typeof value === 'string' ? Date.parse(value) : Number.NaN
}

const hasValue = computed(() => {
  const item = props.item
  if (!item || item.state !== 'ok') return false
  return item.unlimited || (typeof item.amount_usd === 'number' && Number.isFinite(item.amount_usd))
})

const observedMs = computed(() => parseTime(props.item?.observed_at))

const stale = computed(() => {
  if (!hasValue.value) return false
  const observed = observedMs.value
  if (!Number.isFinite(observed)) return true
  const age = props.now - observed
  if (age > STALE_AFTER_MS) return true
  const lastAttempt = parseTime(props.item?.last_attempt_at)
  return age > STALE_AFTER_FAILED_ATTEMPT_MS && Number.isFinite(lastAttempt) && lastAttempt > observed
})

const displayValue = computed(() => {
  const item = props.item
  if (!item || !hasValue.value) return '—'
  if (item.unlimited) return '∞'
  return formatUsd(item.amount_usd as number)
})

// Round 10: the console's inks, and a balance below zero (the upstream owed) in the error ink, stale or not.
const negative = computed(() => hasValue.value && !props.item?.unlimited && Math.round((props.item?.amount_usd ?? 0) * 100) < 0)
const valueClass = computed(() => {
  if (!hasValue.value) return 'ubal ubal--none'
  if (negative.value) return 'ubal ubal--neg'
  return stale.value ? 'ubal ubal--stale' : 'ubal'
})

const basisLabel = computed(() => {
  switch (props.item?.basis) {
    case 'wallet':
      return t('admin.accounts.upstreamBalance.basis.wallet')
    case 'key':
      return t('admin.accounts.upstreamBalance.basis.key')
    case 'subscription':
      return t('admin.accounts.upstreamBalance.basis.subscription')
    default:
      return t('admin.accounts.upstreamBalance.basis.unknown')
  }
})

const reasonLabel = computed(() => {
  const item = props.item
  if (!item) return ''
  const reason = item.reason as string | null
  if (reason == null) {
    if (item.state === 'not_applicable') return t('admin.accounts.upstreamBalance.reason.notApplicable')
    if (item.state === 'ok') {
      return stale.value ? t('admin.accounts.upstreamBalance.reason.stale') : t('admin.accounts.upstreamBalance.reason.none')
    }
    return t('admin.accounts.upstreamBalance.reason.pending')
  }
  switch (reason) {
    case 'unidentified':
      return t('admin.accounts.upstreamBalance.reason.unidentified')
    case 'rate_limited':
      return t('admin.accounts.upstreamBalance.reason.rateLimited')
    case 'auth_failed':
      return t('admin.accounts.upstreamBalance.reason.authFailed')
    case 'token_invalid':
      return t('admin.accounts.upstreamBalance.reason.tokenInvalid')
    case 'key_ungrouped':
      return t('admin.accounts.upstreamBalance.reason.keyUngrouped')
    case 'key_exhausted':
      return t('admin.accounts.upstreamBalance.reason.keyExhausted')
    case 'upstream_error':
      return t('admin.accounts.upstreamBalance.reason.upstreamError')
    case 'no_data':
      return t('admin.accounts.upstreamBalance.reason.noData')
    case 'redis_unavailable':
      return t('admin.accounts.upstreamBalance.reason.redisUnavailable')
    default:
      return t('admin.accounts.upstreamBalance.reason.unknown')
  }
})

/** The tip card: the balance's basis, why it is what it is, and when it was last read, a line each. */
function tipCard(): TipCard {
  return {
    rows: [
      [t('admin.accounts.upstreamBalance.basisLine', { value: basisLabel.value })],
      [t('admin.accounts.upstreamBalance.reasonLine', { value: reasonLabel.value })],
      [updatedLabel.value]
    ]
  }
}

const updatedLabel = computed(() => {
  const observed = observedMs.value
  if (!Number.isFinite(observed)) return t('admin.accounts.upstreamBalance.neverUpdated')
  const seconds = Math.max(0, Math.floor((props.now - observed) / 1000))
  if (seconds < 60) return t('admin.accounts.upstreamBalance.updatedSecondsAgo', { count: seconds })
  if (seconds < 3600) return t('admin.accounts.upstreamBalance.updatedMinutesAgo', { count: Math.floor(seconds / 60) })
  if (seconds < 86400) return t('admin.accounts.upstreamBalance.updatedHoursAgo', { count: Math.floor(seconds / 3600) })
  return t('admin.accounts.upstreamBalance.updatedDaysAgo', { count: Math.floor(seconds / 86400) })
})
</script>

<style scoped>
/* Round 10: the balance in the body's tabular digits, the console's inks; below zero in the error ink. */
.ubal-cell {
  display: flex;
  min-width: 0;
  min-height: 24px;
  align-items: center;
}
.ubal {
  border-bottom: 1px dotted var(--line-strong);
  color: var(--ink-1);
  font-size: var(--fs-small);
  font-variant-numeric: tabular-nums;
  font-weight: var(--fw-medium);
  cursor: help;
}
.ubal--stale,
.ubal--none {
  color: var(--ink-3);
}
/* Round 11 D1: a dash under a dotted line in every row of a column that has no balance yet was a hundred underlines
   saying "nothing here". The dash keeps its tip (why there is none) on hover, focus and a tap; only a figure keeps the
   underline that says there is more to it. */
.ubal--none {
  border-bottom-color: transparent;
}
/* Round 12 (lane A): no balance is the faintest ink, as every empty "—". */
.ubal.ubal--none {
  color: var(--ink-4);
}
.ubal--neg {
  color: var(--err-ink);
}
.ubal--plain {
  border-bottom: 0;
  cursor: default;
}
.ubal:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
  border-radius: 2px;
}
</style>
