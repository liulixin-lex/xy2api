<template>
  <div
    class="today sq-focus"
    :tabindex="known ? 0 : undefined"
    :data-stop="known ? '' : undefined"
    v-tip="tipCard"
    data-test="account-today"
    @click="known && showTipNow($event.currentTarget)"
  >
    <span v-for="(pair, row) in pairs" :key="row" class="today__row" :data-row="row ? 'tokens' : 'requests'">
      <template v-for="(line, index) in pair" :key="line.key">
        <i v-if="index" class="today__sep" aria-hidden="true">·</i>
        <span class="today__pair" :data-key="line.key"><span class="today__k">{{ line.short }}</span> <span class="today__v num" :class="{ 'today__v--na': line.text === NO_VALUE, 'today__v--zero': line.zero }" :data-key="line.key">{{ line.text }}</span></span>
      </template>
    </span>
  </div>
</template>

<script setup lang="ts">
/**
 * Today's stats (spec 7a, 7b; round 17, #6): one column, two left-aligned lines, each two named values with a "·"
 * between them — requests and the account cost, then tokens and the user charge:
 *
 *   请求 8,276  ·  计费 $0.53
 *   Token 951M  ·  扣费 $74.63
 *
 * No colour (round 10 had one ink per metric and amount): the short names in the third ink, the values in the first
 * ink on both lines, the "·" in the faint ink; a zero value reads in the third ink, so the accounts at work stand out,
 * and a value not yet in is a faint "—" (7d-6), not 0. Counts are compact (three significant digits); amounts are exact,
 * two decimals with thousands separators (mobile list plan: "$1,234.56", not "$1.23K").
 *
 * The whole cell has one tip card (12.7), on hover, on a tap or click (touch has no hover) and on keyboard focus: every
 * name whole and every value exact. It never depends on measuring what is cut (Astra second re-review #3). Before the
 * stats are in there is nothing to show.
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
/** The four names in the tip, whole, and their short forms in the cell, written once for every row (round 10, T9). */
const labels = useSharedTexts([
  'admin.accounts.table.todayRequests', 'admin.accounts.table.todayTokens', 'admin.accounts.table.todayCost', 'admin.accounts.table.todayUserCost',
  'admin.accounts.table.todayShort.requests', 'admin.accounts.table.todayShort.tokens', 'admin.accounts.table.todayShort.cost', 'admin.accounts.table.todayShort.userCost'
])

/** What the cell shows, in the tip's order (round 10, T9: the exact counts are the tip's, written when it shows). */
const lines = computed(() => {
  const s = props.stats
  const [requests, tokens, cost, userCost, requestsShort, tokensShort, costShort, userCostShort] = labels()
  return [
    { key: 'requests', label: requests, short: requestsShort, text: formatCompactRequests(s?.requests), zero: s?.requests === 0 },
    { key: 'tokens', label: tokens, short: tokensShort, text: formatCompactTokens(s?.tokens), zero: s?.tokens === 0 },
    { key: 'cost', label: cost, short: costShort, text: formatExactMoney(s?.cost), zero: isZeroMoney(s?.cost) },
    { key: 'user_cost', label: userCost, short: userCostShort, text: formatExactMoney(s?.user_cost), zero: isZeroMoney(s?.user_cost) }
  ]
})
/** The two lines (round 17): requests · account cost, then tokens · user charge. */
const pairs = computed(() => {
  const [requests, tokens, cost, userCost] = lines.value
  return [[requests, cost], [tokens, userCost]]
})
/** Stats are in: there is something to show whole. */
const known = computed(() => {
  const s = props.stats
  return isKnown(s?.requests) || isKnown(s?.tokens) || isKnown(s?.cost) || isKnown(s?.user_cost)
})
/** Every name whole, every value exact (the amounts are exact in the cell already); nothing before the stats are in. */
function tipCard(): TipCard | '' {
  if (!known.value) return ''
  const s = props.stats
  const exact = [formatExactCount(s?.requests), formatExactCount(s?.tokens), lines.value[2].text, lines.value[3].text]
  return { title: t('admin.accounts.columns.todayStats'), rows: lines.value.map((line, index) => [line.label, exact[index]]) }
}
</script>

<style scoped>
/* Round 17 (#6), variant 「乙」: a three-track grid — [requests / tokens] [·] [cost / charge] — so the second pair starts at
   the same place on both lines (计费 over 扣费), all left-aligned. Each line is a row whose box is dissolved into the
   grid (display: contents). Variant 「甲」 (the "·" right after the first value, nothing aligned) is one line:
   `.today__row { display: contents; }` → `display: flex;` (each line then flows on its own, the "·" keeps its 6px a
   side). A pair too wide for its track (a $100,000.00 day) breaks between its name and its value rather than leaving
   the column; the tip has everything whole. */
.today {
  display: grid;
  grid-template-columns: auto 22px auto;
  justify-content: start;
  align-items: baseline;
  row-gap: 2px;
  font-size: var(--font-size-small);
  line-height: 18px;
}
.today__row {
  display: contents;
  grid-column: 1 / -1;
  align-items: baseline;
}
.today__pair {
  min-width: 0;
  white-space: normal;
}
.today__k {
  color: var(--ink-3);
}
.today__sep {
  padding: 0 6px;
  color: var(--ink-4);
  font-style: normal;
  text-align: center;
}
.today__v {
  color: var(--ink-1);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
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
