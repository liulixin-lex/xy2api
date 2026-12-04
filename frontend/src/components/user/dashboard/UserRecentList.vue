<template>
  <section class="dash-cell ud-rec" :aria-label="t('dashboard.recentUsage')" data-testid="ud-recent">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('dashboard.recentUsage') }}</h2>
      <span v-if="rangeText" class="dash-days num">{{ rangeText }}</span>
      <span class="cell-head__spacer"></span>
      <button type="button" class="dash-ulist__rank ud-rec__all" data-testid="ud-recent-all" @click="emit('all')">
        {{ t('dashboard.viewAllUsage') }}<Icon name="chevronRight" size="xs" />
      </button>
    </header>
    <div v-if="rows && rows.length" class="ud-rec__rows" role="list">
      <div v-for="r in rows" :key="r.id" class="ud-rec__row" role="listitem" data-testid="ud-recent-row">
        <span class="ud-rec__t num">{{ formatShortTime(r.created_at) }}</span>
        <!-- Round 18 (G1): the model and the key it used are two fields, each its own column; each breaks only at its
             natural points (a model id after '-', '.' or '/'; a key name at a space or a '-'). -->
        <span class="ud-rec__model" data-testid="ud-recent-model"><BreakText :text="r.model" kind="slug" /></span>
        <span class="ud-rec__key" data-testid="ud-recent-key"><BreakText v-if="r.api_key?.name" :text="r.api_key.name" kind="name" /></span>
        <span class="ud-rec__tok num">{{ compact(r.input_tokens + r.output_tokens, 'tokens') }}</span>
        <span class="ud-rec__cost num">
          <b>{{ money4(r.actual_cost) }}</b>
          <span>{{ t('admin.insight.read.standard') }} {{ money4(r.total_cost) }}</span>
        </span>
      </div>
    </div>
    <div v-else-if="rows" class="empty"><p class="empty__t">{{ t('dashboard.noUsageRecords') }}</p></div>
    <!-- Not loaded yet: the rows' room, laid out as rows (time, model, key, figures) with nothing shown, so the
         cells under the list stay where they are when the records arrive. No skeleton flashes. -->
    <div v-else class="ud-rec__rows ud-rec__rows--hold" aria-hidden="true" data-testid="ud-recent-hold">
      <div v-for="i in RECENT_ROWS" :key="i" class="ud-rec__row">
        <span class="ud-rec__t num">&nbsp;</span>
        <span class="ud-rec__model">&nbsp;</span>
        <span class="ud-rec__key">&nbsp;</span>
        <span class="ud-rec__tok num">&nbsp;</span>
        <span class="ud-rec__cost num"><b>&nbsp;</b><span>&nbsp;</span></span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
/*
 * The newest records of the dashboard's range: time, model, the key it used, input + output Token, the charge and the
 * standard cost under it. "View all" opens the usage page on the same dates.
 * Round 18 (G1, G2): one field per column on one grid shared by every row (subgrid from 821px), each column as wide as
 * its widest value; the model takes what the card has left. The key no longer sits under the model.
 */
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import BreakText from '@/components/common/BreakText.vue'
import type { UsageLog } from '@/types'
import { compact } from '@/components/admin/insight/insightFormat'
import { formatShortTime } from '@/components/admin/account/table/accountTime'
import { RECENT_ROWS } from './useUserDashboard'

defineProps<{
  rows: UsageLog[] | null
  rangeText?: string
}>()
const emit = defineEmits<{ (e: 'all'): void }>()
const { t } = useI18n()
const money4 = (n: number | null | undefined) => `$${(Number.isFinite(n) ? (n as number) : 0).toFixed(4)}`
</script>
