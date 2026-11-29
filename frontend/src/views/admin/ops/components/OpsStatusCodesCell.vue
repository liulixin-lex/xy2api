<template>
  <section class="ops-cell ops-codes" :aria-label="t('admin.ops.board.codes')" data-od-id="ops-status-codes">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('admin.ops.board.codes') }}</h2>
      <div v-if="data" class="cell-head__read ops-read ops-codes__read">
        <span>{{ t('admin.ops.board.total') }} <b class="num">{{ fmtInt(data.total) }}</b></span>
        <span>SLA <b class="num">{{ fmtInt(slaSum) }}</b></span>
        <span>{{ t('admin.ops.board.businessLimited') }} <b class="num">{{ fmtInt(bizSum) }}</b></span>
      </div>
      <span class="cell-head__spacer"></span>
      <span class="scope-tag">{{ t('admin.ops.board.upstreamFirst') }}</span>
    </header>
    <div class="ops-rank">
      <RankBars
        v-if="items.length"
        compact
        :items="items"
        :active="active"
        :aria-label="t('admin.ops.board.codes')"
        @pick="(id: string | number) => emit('pick', Number(id))"
      />
      <p v-else-if="data" class="ops-empty">{{ t('admin.ops.board.noErrors') }}</p>
      <p v-else-if="!loading && !miss" class="ops-empty">{{ t('admin.ops.board.missing') }}</p>
    </div>
    <div v-if="miss" class="ops-miss"><div class="empty"><p class="empty__t">{{ miss }}</p></div></div>
  </section>
</template>

<script setup lang="ts">
/*
 * Status codes (prototype pages/ops.js §codes): the error distribution ranked by total, two lines a row — "code name ·
 * share · counts in SLA or business-limited · total", then a 2px bar (error colour when SLA errors are in it, warn when
 * only business-limited). Picking a row opens that code's error requests in the drawer (all / SLA / business-limited).
 * Shares are of the distribution's own total; the drawer's list counts are its own queries.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RankBars, type RankItem } from '@/components/viz'
import type { OpsErrorDistributionResponse } from '@/api/admin/ops'
import { fmtInt, fmtShare } from '../utils/opsBoard'
import { NAMED_CODES } from '../utils/opsNames'

const props = defineProps<{
  data: OpsErrorDistributionResponse | null
  loading: boolean
  /** The code whose drawer is open */
  active: number | null
  miss?: string | null
}>()

const emit = defineEmits<{ (e: 'pick', code: number): void }>()
const { t } = useI18n()

const slaSum = computed(() => (props.data?.items ?? []).reduce((s, x) => s + (x.sla || 0), 0))
const bizSum = computed(() => (props.data?.items ?? []).reduce((s, x) => s + (x.business_limited || 0), 0))

const codeName = (code: number) => ((NAMED_CODES as readonly number[]).includes(code) ? t(`admin.ops.board.code.${code}`) : '')

const items = computed<RankItem[]>(() => {
  const d = props.data
  if (!d) return []
  return (d.items ?? []).map((x) => {
    const kind =
      x.sla > 0 && x.business_limited > 0
        ? `SLA ${fmtInt(x.sla)} · ${t('admin.ops.board.bizShort')} ${fmtInt(x.business_limited)}`
        : x.sla > 0
          ? t('admin.ops.board.inSla')
          : t('admin.ops.board.businessLimited')
    return {
      id: x.status_code,
      label: `${x.status_code}  ${codeName(x.status_code)}`.trim(),
      value: x.total,
      display: fmtInt(x.total),
      sub: `${fmtShare(d.total ? x.total / d.total : null)} · ${kind}`,
      color: x.sla > 0 ? 'var(--err)' : 'var(--warn)'
    }
  })
})
</script>
