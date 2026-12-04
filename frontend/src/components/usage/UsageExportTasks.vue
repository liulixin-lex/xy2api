<template>
  <!-- Export tasks (batch 4E): a band on the list paper, ruled off by a hairline, in the page's inks -->
  <section v-if="tasks.length || error || busy" class="ux-exp" :aria-label="t('usageExports.title')">
    <div class="ux-exp__head">
      <div class="ux-exp__titles">
        <h3 class="ux-exp__t">{{ t('usageExports.title') }}</h3>
        <p class="ux-exp__s">{{ t('usageExports.retention') }}</p>
      </div>
      <button type="button" class="btn btn--secondary btn--sm" :disabled="loading" @click="refresh">{{ t('common.refresh') }}</button>
    </div>
    <p v-if="waiting" class="ux-exp__note" role="status">{{ t('usageExports.waiting') }}</p>
    <p v-if="error" class="ux-exp__note ux-exp__note--err" role="alert">{{ errorText(error) }}</p>
    <!-- Round 18 (G1/G3): a column each — format, created, state, rows (right-aligned), snapshot — and the actions at
         the right; a failed task's reason on its own line under it. -->
    <div class="ux-exp__scroll">
      <table class="ux-exp__table" data-testid="export-tasks">
        <thead>
          <tr>
            <th>{{ t('usageExports.cols.format') }}</th>
            <th>{{ t('usageExports.cols.created') }}</th>
            <th>{{ t('usageExports.cols.status') }}</th>
            <th class="is-num">{{ t('usageExports.cols.rows') }}</th>
            <th>{{ t('usageExports.cols.snapshot') }}</th>
            <th class="ux-exp__fill" aria-hidden="true"></th>
            <th class="is-end"><span class="sr-only">{{ t('common.actions') }}</span></th>
          </tr>
        </thead>
        <tbody>
          <template v-for="task in tasks" :key="task.id">
            <tr class="ux-exp__row" :class="{ 'has-err': task.error_code }">
              <td class="ux-exp__name num">{{ task.format.toUpperCase() }}</td>
              <td class="num">{{ date(task.created_at) }}</td>
              <td>{{ t(`usageExports.states.${task.status === 'running' ? task.phase : task.status}`) }}</td>
              <td class="is-num num" data-testid="export-rows">{{ (task.total_rows ?? task.processed_rows).toLocaleString() }}</td>
              <td class="num">{{ task.snapshot_at ? date(task.snapshot_at) : '—' }}</td>
              <td class="ux-exp__fill" aria-hidden="true"></td>
              <td class="is-end">
                <span class="ux-exp__acts">
                  <button v-if="task.status === 'queued' || task.status === 'running'" type="button" class="btn btn--secondary btn--sm" :disabled="!!pendingAction" @click="action(task, 'cancel')">{{ t('common.cancel') }}</button>
                  <template v-else>
                    <button v-if="task.status === 'succeeded'" type="button" class="btn btn--secondary btn--sm" :disabled="!!pendingAction" @click="action(task, 'download-ticket')">{{ t('usageExports.download') }}</button>
                    <button type="button" class="btn btn--ghost btn--sm" :disabled="!!pendingAction" @click="action(task, 'delete')">{{ t('common.delete') }}</button>
                  </template>
                </span>
              </td>
            </tr>
            <tr v-if="task.error_code" class="ux-exp__err">
              <td colspan="7">{{ errorText(task.error_code) }}</td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
    <div v-if="total > 20" class="ux-exp__pager">
      <button class="btn btn--secondary btn--sm" type="button" :disabled="page <= 1 || loading" @click="page--">{{ t('usageExports.previous') }}</button>
      <span class="num">{{ page }} / {{ Math.ceil(total / 20) }}</span>
      <button class="btn btn--secondary btn--sm" type="button" :disabled="page * 20 >= total || loading" @click="page++">{{ t('usageExports.next') }}</button>
    </div>
  </section>
</template>
<script setup lang="ts">
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ExportScope } from '@/api/usageExport'
import { useUsageExports } from '@/composables/useUsageExports'
const props = defineProps<{ scope: ExportScope }>()
const emit = defineEmits<{ busy: [value: boolean] }>()
const { t, te, locale } = useI18n()
const { tasks, total, page, loading, busy, pendingAction, error, waiting, create, refresh, action } = useUsageExports(props.scope)
const date = (value: string) => new Date(value).toLocaleString(locale.value)
const errorText = (code: string) => te(`usageExports.errors.${code}`) ? t(`usageExports.errors.${code}`) : t('usageExports.errors.EXPORT_GENERATION_FAILED')
watch(busy, value => emit('busy', value), { immediate: true })
defineExpose({ create })
</script>

<style scoped>
.ux-exp {
  padding: 14px var(--cell-pad-x, 16px);
  border-bottom: 1px solid var(--line);
}
.ux-exp__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
}
.ux-exp__titles {
  min-width: 0;
}
.ux-exp__t {
  color: var(--ink-1);
  font-size: var(--fs-ui);
  font-weight: var(--fw-strong);
}
.ux-exp__s {
  margin-top: 2px;
  color: var(--ink-2);
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.ux-exp__note {
  margin-top: 10px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.ux-exp__note--err {
  color: var(--err-ink);
}
.ux-exp__scroll {
  margin-top: 6px;
  overflow-x: auto;
}
.ux-exp__table {
  width: 100%;
  border-collapse: collapse;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.ux-exp__table th {
  padding: 6px 12px 6px 0;
  text-align: left;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  white-space: nowrap;
}
.ux-exp__table td {
  padding: 8px 12px 8px 0;
  border-top: 1px solid var(--line);
  white-space: nowrap;
  vertical-align: middle;
}
/* Content-wide columns; the blank before the actions takes the rest (G2). */
.ux-exp__table :is(th, td):not(.ux-exp__fill) {
  width: 1px;
}
.ux-exp__table .ux-exp__fill {
  padding: 0;
}
.ux-exp__table .is-num,
.ux-exp__table .is-end {
  text-align: right;
}
.ux-exp__table :is(th, td).is-end {
  padding-right: 0;
}
.ux-exp__table tr.has-err td {
  padding-bottom: 2px;
}
.ux-exp__err td {
  border-top: 0;
  padding-top: 0;
  white-space: normal;
  color: var(--err-ink);
}
.ux-exp__name {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.ux-exp__acts {
  display: inline-flex;
  gap: 8px;
}
.ux-exp__pager {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 6px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
</style>
