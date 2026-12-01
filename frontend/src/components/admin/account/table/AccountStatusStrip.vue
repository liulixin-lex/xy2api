<template>
  <div class="acct-strip kpi-band" :class="{ 'has-disabled': showDisabled }" role="group" :aria-label="t('admin.accountsDesk.strip.ariaLabel')" data-test="status-strip">
    <button
      type="button"
      class="aseg aseg--total kpi-band__cell"
      :class="{ 'is-selected': !status }"
      :aria-pressed="!status ? 'true' : 'false'"
      :aria-label="t('admin.accountsDesk.strip.allStatuses', { n: formatInt(total) })"
      data-status=""
      @click="emit('select', '')"
    >
      <span class="aseg__lab">
        <span>{{ t('admin.accountsDesk.strip.total') }}</span>
        <span v-if="scope" class="aseg__scope">· {{ scope }}</span>
      </span>
      <span class="aseg__v t-hero"><NumberRoll class="aseg__n" :value="total" kind="int" :roll="roll" /></span>
    </button>
    <button
      v-for="seg in segments"
      :key="seg.id"
      type="button"
      class="aseg kpi-band__cell"
      :class="{ 'is-selected': status === seg.id }"
      :data-status="seg.id"
      :data-tone="seg.tone"
      :data-zero="seg.value === 0 ? '' : undefined"
      :aria-pressed="status === seg.id ? 'true' : 'false'"
      :aria-label="`${seg.label} ${seg.value == null ? '—' : formatInt(seg.value)}`"
      @click="emit('select', status === seg.id ? '' : seg.id)"
    >
      <span class="aseg__lab aseg__lab--dot"><i class="aseg__dot" aria-hidden="true"></i><span>{{ seg.label }}</span></span>
      <span class="aseg__v t-num2 num">{{ seg.value == null ? '—' : formatInt(seg.value) }}</span>
    </button>
    <div class="aseg aseg--over kpi-band__cell" :data-zero="!overload ? '' : undefined" :aria-label="`${t('admin.accountsDesk.strip.overload')} ${t('admin.accountsDesk.strip.siteWide')} ${overload == null ? '—' : formatInt(overload)}`" data-test="strip-overload">
      <span class="aseg__lab aseg__lab--dot aseg__lab--tagged">
        <span class="aseg__name"><i class="aseg__dot" aria-hidden="true"></i><span>{{ t('admin.accountsDesk.strip.overload') }}</span></span>
        <span class="scope-tag">{{ t('admin.accountsDesk.strip.siteWide') }}</span>
      </span>
      <span class="aseg__v t-num2 num">{{ overload == null ? '—' : formatInt(overload) }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The accounts page's status strip (prototype accounts §状态条): the first block of the page's paper, in the KPI band's
 * grammar. "All" carries the list's total under the current filters, then one segment per list status with its own
 * total, then the site-wide overload count, read only (it has no list filter, and the site-wide counts overlap, so it
 * is not one of the segments). A segment is a toggle: clicking the chosen one goes back to all. The disabled segment
 * shows only while it has accounts or is chosen. Counts are written whole; a missing one reads "—".
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import NumberRoll from '@/components/ui/NumberRoll.vue'
import { STRIP_STATUSES, type StatusCounts, type StripStatus } from './useAccountStatusCounts'

const props = withDefaults(
  defineProps<{
    /** The chosen status filter ('' for all) */
    status: string
    /** The list's total under every current filter */
    total: number | null
    counts: StatusCounts
    overload: number | null
    /** The filters other than the status, written after "All" ("OpenAI · 团队") */
    scope?: string
    /** Roll the total's digits (an automatic refresh) */
    roll?: boolean
  }>(),
  { scope: '', roll: false }
)
const emit = defineEmits<{ select: [status: string] }>()
const { t } = useI18n()

const TONES: Record<StripStatus, 'ok' | 'err' | 'warn' | 'neutral'> = {
  active: 'ok',
  error: 'err',
  rate_limited: 'warn',
  temp_unschedulable: 'warn',
  unschedulable: 'neutral',
  inactive: 'neutral',
  disabled: 'neutral'
}

const showDisabled = computed(() => (props.counts.disabled ?? 0) > 0 || props.status === 'disabled')
const segments = computed(() =>
  STRIP_STATUSES.filter((id) => id !== 'disabled' || showDisabled.value).map((id) => ({
    id,
    label: t(`admin.accountsDesk.strip.statuses.${id}`),
    tone: TONES[id],
    value: props.counts[id]
  }))
)

const formatInt = (value: number | null | undefined) => (value == null ? '—' : value.toLocaleString('en-US'))
</script>

<style scoped>
/* The strip's grid: "All" wider, the segments equal, the overload cell narrower (prototype). */
.acct-strip {
  display: grid;
  grid-template-columns: minmax(168px, 1.35fr) repeat(6, minmax(0, 1fr)) minmax(128px, 0.9fr);
}
.acct-strip.has-disabled {
  grid-template-columns: minmax(152px, 1.25fr) repeat(7, minmax(0, 1fr)) minmax(128px, 0.95fr);
}
.aseg {
  all: unset;
  box-sizing: border-box;
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 72px;
  flex-direction: column;
  padding: 11px 12px 10px;
  border-right: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  /* Round 12 (A): the unchosen segments recede (darker than the paper in dark, a half step off white in light) */
  background: var(--surface-sunk, var(--surface-raised));
  transition: background-color var(--motion-base) var(--ease-out), border-color var(--motion-base) var(--ease-out);
}
button.aseg {
  cursor: pointer;
}
.aseg--total {
  padding-left: var(--cell-pad-x);
}
.aseg--over {
  border-right: 0;
  cursor: default;
}
button.aseg:hover:not(.is-selected) {
  background: color-mix(in oklab, var(--surface-sunk, var(--surface-raised)) 50%, var(--surface-base));
}
button.aseg:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
.aseg.is-selected {
  border-bottom-color: transparent;
  background: var(--surface-base);
}
/* The chosen segment's top edge: 2px of the accent (::before belongs to the visual layer). */
.aseg::after {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  height: 2px;
  background: transparent;
  pointer-events: none;
  transition: background-color var(--motion-base) var(--ease-out);
}
.aseg.is-selected::after {
  background: var(--accent);
}
/* Round 12 (A): a chosen status segment's edge takes its own status colour (normal mint, error rose, limited coral), so
   the band says which state the list below is filtered to; "All" and the neutral states keep the accent. */
.aseg.is-selected[data-tone='ok']::after {
  background: var(--ok);
}
.aseg.is-selected[data-tone='warn']::after {
  background: var(--warn);
}
.aseg.is-selected[data-tone='err']::after {
  background: var(--err);
}
/* A label is written whole, as one run of text: in a narrow segment its words wrap under the dot, the dot staying
   on the first line (round 10: never alone on a line, never a column of single characters). A Chinese label is one
   word too ("不可调度" broke as "不可调/度"): it wraps only between words, and its segment is at least that wide (the
   grid's min-content tracks below). */
.aseg__lab {
  display: block;
  min-width: 0;
  min-height: 18px;
  color: var(--ink-2);
  font-size: var(--fs-small);
  line-height: 18px;
  word-break: keep-all;
}
.aseg__dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  margin: 0 6px 2px 0;
  vertical-align: middle;
  border-radius: var(--r-round);
  background: var(--ink-4);
}
/* Chinese: the label is one word, so the dot hangs in the label's left padding, level with its first line, and is
   never left alone on a line above the word. (English labels wrap between their words with the dot on the first
   line; hanging it there too would make the band 75px wider than the paper at 1024.) */
:lang(zh) .aseg__lab--dot {
  position: relative;
  padding-left: 12px;
}
:lang(zh) .aseg__lab--dot .aseg__dot {
  position: absolute;
  top: 6px;
  left: 0;
  margin: 0;
}
.aseg[data-tone='ok'] .aseg__dot {
  background: var(--ok);
}
.aseg[data-tone='warn'] .aseg__dot,
.aseg--over .aseg__dot {
  background: var(--warn);
}
.aseg[data-tone='err'] .aseg__dot {
  background: var(--err);
}
.aseg__scope {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.aseg__v {
  margin-top: auto;
  padding-top: 6px;
  color: var(--ink-1);
  line-height: 1.05;
  white-space: nowrap;
}
/* "All" keeps the main figure's weight, at a size the 72px band holds (round 10). */
.aseg--total .aseg__v {
  padding-top: 2px;
  font-size: 34px;
}
/* A count in its status ink (round 10: normal green, error red, limited amber); zero falls back to the faint ink. */
.aseg[data-tone='ok']:not([data-zero]) .aseg__v {
  color: var(--ok-ink);
}
.aseg[data-tone='err']:not([data-zero]) .aseg__v {
  color: var(--err-ink);
}
.aseg[data-tone='warn']:not([data-zero]) .aseg__v,
.aseg--over:not([data-zero]) .aseg__v {
  color: var(--warn-ink);
}
.aseg[data-zero] .aseg__v {
  color: var(--ink-4);
}
.aseg[data-zero] .aseg__dot {
  background: var(--ink-4);
}
.aseg--over .aseg__lab {
  color: var(--ink-3);
}
/* The overload's name and its "site" tag: side by side where they fit, the tag under the name where they do not
   (English at 1024), so the segment can be as narrow as its name. */
.aseg__lab--tagged {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: 6px;
}
.aseg__name {
  white-space: nowrap;
}
.aseg__scope {
  margin-left: 4px;
}

/* A narrower desktop: the segments stay on one row, with less padding. A segment is never narrower than its longest
   word (min-content): in English at 1024 beside the navigation "Unschedulable" and "Overloaded" are wider than an
   even share and ran into the next segment or past the paper's edge (found by the English sweep after Astra's
   round-10 review); the shorter Chinese labels keep their even shares. */
@media (max-width: 1365px) {
  .acct-strip {
    grid-template-columns: minmax(140px, 1.2fr) repeat(6, minmax(min-content, 1fr)) minmax(min-content, 0.8fr);
  }
  .acct-strip.has-disabled {
    grid-template-columns: minmax(132px, 1.15fr) repeat(7, minmax(min-content, 1fr)) minmax(min-content, 0.75fr);
  }
  .aseg {
    padding-right: 10px;
    padding-left: 10px;
  }
  .aseg--over {
    min-width: 88px;
  }
}
/* A tablet and a phone (phone prototype), where the table region fills the screen under the strip: three compact
   rows, always three, so the table keeps its room and nothing resizes when the counts arrive. "All" and the overload
   on the first row (with "Disabled" between them when some are), the six statuses three to a row. */
@media (max-width: 1023px) {
  .acct-strip,
  .acct-strip.has-disabled {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .aseg {
    min-height: 58px;
    gap: 4px;
    padding: 9px 12px 8px;
  }
  .aseg .aseg__v {
    padding-top: 0;
    font-size: 20px;
    line-height: 24px;
  }
  .aseg--total {
    grid-row: 1;
    grid-column: 1 / span 2;
    min-height: 66px;
  }
  .aseg--total .aseg__v {
    font-size: 28px;
    line-height: 30px;
  }
  .acct-strip.has-disabled .aseg--total {
    grid-column: 1;
  }
  .aseg[data-status='disabled'] {
    grid-row: 1;
    grid-column: 2;
  }
  .aseg--over {
    grid-row: 1;
    grid-column: 3;
    border-left: 1px solid var(--line);
  }
  .aseg:nth-child(3n + 1):not(.aseg--total) {
    border-right: 0;
  }
}
</style>
