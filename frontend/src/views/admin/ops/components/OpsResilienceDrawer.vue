<template>
  <UiDrawer :swap-key="tab" :open="open" :title="title" :sub="windowText" :width="640" @update:open="(v: boolean) => emit('update:open', v)">
    <template #tabs>
      <UiSegmented :model-value="tab" :options="tabs" size="sm" :aria-label="title" @update:model-value="(v) => emit('update:tab', v)" />
    </template>

    <div v-if="tab === 'counts'" class="dsec" data-od-id="ops-resilience-counts">
      <div class="dsec__head">
        <span class="dsec__title">{{ t('admin.ops.board.res.rows', { n: shown.length }) }}</span>
        <span class="dsec__read">{{ t('admin.resilience.panel.count') }} <b class="num">{{ fmtInt(total) }}</b></span>
      </div>
      <p v-if="!shown.length" class="ops-empty">{{ t('admin.resilience.panel.empty') }}</p>
      <table v-else class="ops-dtable">
        <thead>
          <tr>
            <th scope="col">{{ t('admin.resilience.panel.metric') }}</th>
            <th v-if="groupId == null" scope="col">{{ t('admin.resilience.panel.group') }}</th>
            <th scope="col">{{ t('admin.resilience.panel.account') }}</th>
            <th scope="col">{{ t('admin.resilience.panel.label') }}</th>
            <th scope="col" class="is-num">{{ t('admin.resilience.panel.count') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in shown" :key="`${r.name}|${r.group_id ?? 0}|${r.account_id ?? 0}|${r.label ?? ''}`">
            <td>
              <span v-tip="metricHint(r.name) || null" :tabindex="metricHint(r.name) ? 0 : undefined" :class="{ 'has-tip': !!metricHint(r.name) }">{{ metricLabel(r.name) }}</span>
            </td>
            <td v-if="groupId == null">{{ groupLabel(r.group_id) }}</td>
            <td class="num">{{ r.account_id ? `#${r.account_id}` : NO }}</td>
            <td class="ops-mono">{{ r.label || NO }}</td>
            <td class="num is-num">{{ fmtInt(r.count) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else class="dsec">
      <OpsResilienceExplain :groups="groups" :initial-group-id="groupId" />
    </div>
  </UiDrawer>
</template>

<script setup lang="ts">
/*
 * A group's resilience counters in full — counter, account, breakdown label, count — or every group's when opened from
 * the head; and the selection explain (the old panel's form), on the group the drawer was opened for.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import OpsResilienceExplain from './OpsResilienceExplain.vue'
import type { ResilienceMetricRow } from '@/api/admin/resilience'
import { vTip } from '@/utils/tip'
import { NO, fmtInt } from '../utils/opsBoard'
import type { OpsGroupOption } from './OpsFilterPopover.vue'

export type ResilienceTab = 'counts' | 'explain'

const props = defineProps<{
  open: boolean
  tab: ResilienceTab
  groupId: number | null
  counters: ResilienceMetricRow[]
  groups: OpsGroupOption[]
  windowText: string
  metricLabel: (name: string) => string
  metricHint: (name: string) => string | undefined
}>()

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'update:tab', v: ResilienceTab): void
}>()

const { t } = useI18n()
const groupLabel = (id: number | null | undefined) => (id ? props.groups.find((g) => g.id === id)?.name ?? `#${id}` : NO)
const title = computed(() => (props.groupId != null ? groupLabel(props.groupId) : t('admin.resilience.panel.title')))
const tabs = computed(() => [
  { value: 'counts' as const, label: t('admin.ops.board.res.counts') },
  { value: 'explain' as const, label: t('admin.resilience.explain.title') }
])
const shown = computed(() =>
  props.counters
    .filter((r) => props.groupId == null || (r.group_id ?? 0) === props.groupId)
    .slice()
    .sort((a, b) => b.count - a.count)
)
const total = computed(() => shown.value.reduce((s, r) => s + r.count, 0))
</script>
