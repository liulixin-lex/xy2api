<template>
  <div
    class="today sq-focus"
    :tabindex="known ? 0 : undefined"
    :data-stop="known ? '' : undefined"
    v-tip="tipCard"
    data-test="account-today"
    @click="known && showTipNow($event.currentTarget)"
  >
    <span v-for="(pair, row) in pairs" :key="row" class="today__row" :data-row="row ? 'amounts' : 'counts'">
      <template v-for="line in pair" :key="line.key">
        <span class="sr-only" :data-label="line.key">{{ line.label }}</span>
        <span class="today__v num" :class="{ 'today__v--na': line.text === NO_VALUE, 'today__v--zero': line.zero }" :data-key="line.key">{{ line.text }}</span>
      </template>
    </span>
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
import { useSharedTexts } from './sharedTexts'

const props = defineProps<{ stats: WindowStats | null | undefined }>()
const NO_VALUE = formatExactCount(null)
/** An amount that reads $0.00. */
const isZeroMoney = (value: number | null | undefined) => value != null && Math.round(value * 100) === 0
/** A value the formatters write as a number (not "—"). */
const isKnown = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value)
const { t } = useI18n()
/** The four names, written once for every row (round 10, T9). */
const labels = useSharedTexts(['admin.accounts.table.todayRequests', 'admin.accounts.table.todayTokens', 'admin.accounts.table.todayCost', 'admin.accounts.table.todayUserCost'])

/** What the cell shows (round 10, T9: the exact counts are the tip's, written when it shows). */
const lines = computed(() => {
  const s = props.stats
  const [requests, tokens, cost, userCost] = labels()
  return [
    { key: 'requests', label: requests, text: formatCompactRequests(s?.requests), zero: s?.requests === 0 },
    { key: 'tokens', label: tokens, text: formatCompactTokens(s?.tokens), zero: s?.tokens === 0 },
    { key: 'cost', label: cost, text: formatExactMoney(s?.cost), zero: isZeroMoney(s?.cost) },
    { key: 'user_cost', label: userCost, text: formatExactMoney(s?.user_cost), zero: isZeroMoney(s?.user_cost) }
  ]
})
/** The two lines: requests and tokens, then the account cost and the user charge. */
const pairs = computed(() => [lines.value.slice(0, 2), lines.value.slice(2)])
/** Stats are in: there is something to show whole. */
const known = computed(() => {
  const s = props.stats
  return isKnown(s?.requests) || isKnown(s?.tokens) || isKnown(s?.cost) || isKnown(s?.user_cost)
})
/** Every label whole, every value exact (the amounts are exact in the cell already); nothing before the stats are in. */
function tipCard(): TipCard | '' {
  if (!known.value) return ''
  const s = props.stats
  const exact = [formatExactCount(s?.requests), formatExactCount(s?.tokens), lines.value[2].text, lines.value[3].text]
  return { title: t('admin.accounts.columns.todayStats'), rows: lines.value.map((line, index) => [line.label, exact[index]]) }
}
</script>

<style scoped>
/* Two lines of two values, each half right-aligned (the header's names sit over them in the same two halves, 10px
   apart). A pair too wide for its halves (Astra round-10 review #5: "$1,234,567.89" and "$2,345,678.99" are 88px each in
   a 69px half at 1920) goes onto two lines instead of running into each other: the first value at the left, the second
   at the right, under their names' sides and in their own inks; the type keeps its size. Each value is at least as wide
   as its text, so a pair that does not fit the halves wraps (flex-wrap), and the second one's auto margin takes it to
   the right edge on its own line; side by side there is no room left over for the margin to take. */
.today {
  display: flex;
  flex-direction: column;
  row-gap: 2px;
  font-size: var(--font-size-small);
  line-height: 18px;
}
.today__row {
  display: flex;
  flex-wrap: wrap;
  column-gap: 10px;
  row-gap: 2px;
}
.today__v {
  flex: 0 1 calc(50% - 5px);
  min-width: max-content;
  color: var(--ink-1);
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}
.today__v[data-key='tokens'],
.today__v[data-key='user_cost'] {
  margin-left: auto;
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
