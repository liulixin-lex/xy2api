<template>
  <div class="recent sq-focus" :tabindex="quality ? 0 : undefined" data-test="account-recent" v-tip="tipCard" @click="showTipNow($event.currentTarget)">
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
 * Recent status: first token, errors and cache on three lines, from the account's quality summary: the whole
 * account's values over the last hour. First token is the median first output with timeouts counted last ("超时" when
 * more than half timed out), cache the continuation turns. Each value takes the latency colours on the owner's bands
 * (recentTone, judged on the value as shown); "—" without data reads muted. Which group and model fall short is still
 * the group dots' to tell. The whole cell has one tip card (12.7): the window, then four rows with their samples (too
 * few samples say so there), the same as the quality panel's recent section. With a tip the cell takes keyboard focus, which shows the card and points
 * aria-describedby at it (v-tip); a tap shows it too (touch has no hover). Without quality data there is nothing to
 * focus. The shared ring sits outside the content; in the table, whose cell clips outside 72px, AccountsView draws it
 * on the column's cell instead.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { showTipNow, vTip, type TipCard } from '@/utils/tip'
import { RECENT_DIMS, type RecentQuality, firstOutputMedian, recentRows, recentTitle, recentTone } from './accountRecent'

const props = defineProps<{ quality: RecentQuality | null }>()
const { t } = useI18n()

const lines = computed(() => {
  const q = props.quality
  const rows = recentRows(q, t)
  return RECENT_DIMS.map((dim) => {
    // The 72px table cell takes the short labels (English "Errors"/"Cache" do not fit); the tip has the full ones.
    const label = t(`admin.accounts.table.dimsShort.${dim}`)
    const row = rows.find((item) => item.key === dim)!
    const tone = recentTone(q, dim)
    // English "Timeout" does not fit the 72px table cell: it shows "T/O", and a screen reader reads the word (Chinese
    // "超时" is the same either way, nothing to add).
    if (q && dim === 'ttfo' && firstOutputMedian(q) === 'timeout') {
      const short = t('admin.accounts.table.recent.timeoutShort')
      return { dim, label, text: short, spoken: short === row.text ? '' : row.text, tone }
    }
    return { dim, label, text: row.text, spoken: '', tone }
  })
})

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
/* Three lines, label and value (prototype): values in ink, right-aligned; the warn and critical bands take their status
   ink (the lines are the owner's bands, accountRecent.ts), a fast first token the green, "—" the faint ink. */
.recent {
  display: grid;
  grid-template-columns: auto auto;
  justify-content: start;
  align-items: baseline;
  column-gap: 10px;
  row-gap: 1px;
  margin: -3px -6px;
  padding: 3px 6px;
  border-radius: var(--r-ctl);
  cursor: default;
  transition: background-color var(--motion-fast) var(--ease-out);
}
.recent[tabindex] {
  cursor: pointer;
}
@media (hover: hover) {
  .recent[tabindex]:hover {
    background: var(--surface-hover);
  }
}
.recent__k {
  color: var(--ink-2);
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
/* Round 9: speed reads in its tier, so a fast first token is green; good error and cache figures keep the ink. */
.recent__v--good[data-dim='ttfo'] {
  color: var(--tone-ok-ink);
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
