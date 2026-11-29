<template>
  <div
    class="today sq-focus"
    :tabindex="known ? 0 : undefined"
    v-tip="tipCard"
    data-test="account-today"
    @click="known && showTipNow($event.currentTarget)"
  >
    <template v-for="line in lines" :key="line.key">
      <span class="sr-only" :data-label="line.key">{{ line.label }}</span>
      <span class="today__v num" :class="{ 'today__v--na': line.text === NO_VALUE, 'today__v--zero': line.zero }" :data-key="line.key">{{ line.text }}</span>
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * Today's stats (spec 7a, 7b; round 10): two lines of two values, requests and tokens over the account cost and the
 * user charge, each right-aligned at a fixed place under its name in the column's two-line header (the names are read
 * out to screen readers here). Each value takes its metric's or amount's ink: requests sky, tokens green, the account
 * cost orange, the charge the paid green; a zero reads faint, so the accounts at work stand out. Counts are compact
 * (three significant digits); amounts are exact, two decimals with thousands separators (mobile list plan:
 * "$1,234.56", not "$1.23K").
 *
 * The whole cell has one tip card (12.7), on hover, on a tap or click (touch has no hover) and on keyboard focus: every
 * label whole and every value exact. It never depends on measuring what is cut (Astra second re-review #3). Before the
 * stats are in, every line reads a light "—", not 0 (7d-6), and there is nothing to show.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { WindowStats } from '@/types'
import {
  formatCompactRequests,
  formatCompactTokens,
  formatExactCount,
  formatExactMoney
} from '@/utils/compactNumber'
import { showTipNow, vTip, type TipCard } from '@/utils/tip'

const props = defineProps<{ stats: WindowStats | null | undefined }>()
const NO_VALUE = formatExactCount(null)
/** An amount that reads $0.00. */
const isZeroMoney = (value: number | null | undefined) => value != null && Math.round(value * 100) === 0
const { t } = useI18n()

const lines = computed(() => {
  const s = props.stats
  return [
    { key: 'requests', label: t('admin.accounts.table.todayRequests'), text: formatCompactRequests(s?.requests), exact: formatExactCount(s?.requests), zero: s?.requests === 0 },
    { key: 'tokens', label: t('admin.accounts.table.todayTokens'), text: formatCompactTokens(s?.tokens), exact: formatExactCount(s?.tokens), zero: s?.tokens === 0 },
    { key: 'cost', label: t('admin.accounts.table.todayCost'), text: formatExactMoney(s?.cost), exact: formatExactMoney(s?.cost), zero: isZeroMoney(s?.cost) },
    { key: 'user_cost', label: t('admin.accounts.table.todayUserCost'), text: formatExactMoney(s?.user_cost), exact: formatExactMoney(s?.user_cost), zero: isZeroMoney(s?.user_cost) }
  ]
})
/** Stats are in: there is something to show whole. */
const known = computed(() => lines.value.some((line) => line.exact !== NO_VALUE))
/** Every label whole, every value exact; nothing before the stats are in. */
function tipCard(): TipCard | '' {
  if (!known.value) return ''
  return { title: t('admin.accounts.columns.todayStats'), rows: lines.value.map((line) => [line.label, line.exact]) }
}
</script>

<style scoped>
/* Two lines of two values, each half right-aligned (the header's names sit over them in the same grid). */
.today {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 10px;
  row-gap: 2px;
  font-size: var(--font-size-small);
  line-height: 18px;
}
.today__v {
  color: var(--ink-1);
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}
.today__v[data-key='requests'] {
  color: var(--m-request-ink);
}
.today__v[data-key='tokens'] {
  color: var(--m-token-ink);
}
.today__v[data-key='cost'] {
  color: var(--amt-account);
}
.today__v[data-key='user_cost'] {
  color: var(--amt-paid);
}
.today__v.today__v--zero {
  color: var(--ink-3);
}
.today__v.today__v--na {
  color: var(--ink-4);
}
.today[tabindex] {
  cursor: pointer;
}
/* The table cell clips what lies outside it: the shared ring is drawn inside. */
.today.sq-focus:focus-visible {
  outline-offset: -2px;
}
</style>
