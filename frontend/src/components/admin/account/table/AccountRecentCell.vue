<template>
  <span v-if="empty" class="recent-empty" data-test="cell-empty">—</span>
  <div v-else class="recent sq-focus" :tabindex="quality ? 0 : undefined" :data-stop="quality ? '' : undefined" data-test="account-recent" v-tip="tipCard" @click="showTipNow($event.currentTarget)">
    <template v-for="line in lines" :key="line.dim">
      <span class="recent__k">{{ line.label }}</span>
      <span class="recent__v num" :class="line.tone ? `recent__v--${line.tone}` : 'recent__v--na'" :data-dim="line.dim">
        <template v-if="line.spoken"><span aria-hidden="true">{{ line.text }}</span><span class="sr-only">{{ line.spoken }}</span></template>
        <template v-else>{{ line.text }}</template>
      </span>
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * Recent status: first token, errors and cache on three lines, each its short name and its value (v0.7.0's layout, back
 * in round 12 at the owner's word: round 10 had put the names into the header over one line of values), from the
 * account's quality summary: the whole account's values over the last hour. First token is the median first output with
 * timeouts counted last ("超时" when more than half timed out), cache the continuation turns. Each value takes the
 * latency colours on the owner's bands (recentTone, judged on the value as shown); "—" without data reads muted. Which
 * group and model fall short is still the group dots' to tell. The whole cell has one tip card (12.7): the window, then
 * four rows with their samples (too few samples say so there), the same as the quality panel's recent section. With a
 * tip the cell takes keyboard focus, which shows the card and points aria-describedby at it (v-tip); a tap shows it too
 * (touch has no hover). Without quality data there is nothing to focus. The shared ring sits outside the content; in the
 * table, whose cell clips outside the content, AccountsView draws it on the column's cell instead.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { showTipNow, vTip, type TipCard } from '@/utils/tip'
import { RECENT_DIMS, type RecentQuality, firstOutputMedian, recentRows, recentText, recentTitle, recentTone } from './accountRecent'
import { useSharedTexts } from './sharedTexts'

const props = defineProps<{ quality: RecentQuality | null }>()
const { t } = useI18n()
// The narrow cell takes the short labels (English "Errors"/"Cache" do not fit); the tip has the full ones. Written once
// for every row (round 10, T9).
const shortLabels = useSharedTexts(RECENT_DIMS.map((dim) => `admin.accounts.table.dimsShort.${dim}`))

/** The values only (round 10, T9): the tip's labels and samples are written when it shows. */
const lines = computed(() => {
  const q = props.quality
  const labels = shortLabels()
  return RECENT_DIMS.map((dim, index) => {
    const label = labels[index]
    const text = recentText(q, dim, t)
    const tone = recentTone(q, dim)
    // English "Timeout" does not fit the value's 38px: it shows "T/O", and a screen reader reads the word (Chinese "超时"
    // is the same either way, nothing to add).
    if (q && dim === 'ttfo' && firstOutputMedian(q) === 'timeout') {
      const short = t('admin.accounts.table.recent.timeoutShort')
      return { dim, label, text: short, spoken: short === text ? '' : text, tone }
    }
    return { dim, label, text, spoken: '', tone }
  })
})

/**
 * No first token, error rate or cache at all (no summary, or one without samples): the cell is one faint "—", the
 * empty cell's (CellEmpty's look, written in place: a component more in every row was the row budget's, round 10 T9;
 * round 12: three labelled dashes a row were most of a screen's "—"); a value or two keep the three lines, the missing
 * one a faint "—".
 */
const empty = computed(() => lines.value.every((line) => !line.tone && line.text === '—'))

/** The window and the four rows; no tip without quality data. */
function tipCard(): TipCard | '' {
  const quality = props.quality
  if (!quality) return ''
  return {
    title: recentTitle(quality, t),
    // A narrow screen wraps the samples rather than cut a label or a value.
    wrapEnd: true,
    rows: recentRows(quality, t).map((row) => [row.label, row.muted ? { text: row.text, tone: 'muted' as const } : row.text, row.note])
  }
}
</script>

<style scoped>
/* Three lines, each a short name and its value (v0.7.0), 18px apiece (centred: baselines of the 12px name and the 13px
   value would add a pixel a line, half a pixel apart in an 18px line): the names in the third ink, the values
   right-aligned at one edge (each at least 38px, the widest value: "59.9s", "100%", "超时"), each in its band's colour
   on the owner's bands (accountRecent.ts), good green, warn amber, critical red; "—" faint (round 10). The column is
   sized for the widest line (accountColumns.ts). */
.recent {
  display: grid;
  grid-template-columns: auto auto;
  justify-content: start;
  align-items: center;
  column-gap: 10px;
  margin: -3px -6px;
  padding: 3px 6px;
  border-radius: var(--r-ctl);
  cursor: default;
  transition: background-color var(--motion-fast) var(--ease-out);
}
.recent[tabindex] {
  cursor: pointer;
}
/* As CellEmpty: one "—" in the faintest ink. */
.recent-empty {
  color: var(--ink-4);
  font-size: var(--font-size-body);
  line-height: var(--line-height-body);
}
@media (hover: hover) {
  .recent[tabindex]:hover {
    background: var(--surface-hover);
  }
}
.recent__k {
  color: var(--ink-3);
  font-size: var(--fs-micro);
  line-height: 18px;
  white-space: nowrap;
}
.recent__v {
  min-width: 38px;
  color: var(--ink-1);
  font-size: var(--fs-small);
  line-height: 18px;
  text-align: right;
  white-space: nowrap;
}
.recent__v--good {
  color: var(--ok-ink);
}
.recent__v--warn {
  color: var(--warn-ink);
  font-weight: var(--fw-medium);
}
.recent__v--critical {
  color: var(--err-ink);
  font-weight: var(--fw-medium);
}
.recent__v--na {
  color: var(--ink-4);
}
</style>
