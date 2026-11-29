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
    <ul class="ux-exp__list">
      <li v-for="task in tasks" :key="task.id" class="ux-exp__row">
        <div class="ux-exp__main">
          <p class="ux-exp__name num">{{ task.format.toUpperCase() }} · {{ date(task.created_at) }}</p>
          <p class="ux-exp__s">
            {{ t(`usageExports.states.${task.status === 'running' ? task.phase : task.status}`) }}
            · {{ t('usageExports.rows', { count: (task.total_rows ?? task.processed_rows).toLocaleString() }) }}
          </p>
          <p v-if="task.snapshot_at" class="ux-exp__s">{{ t('usageExports.snapshot', { time: date(task.snapshot_at) }) }}</p>
          <p v-if="task.error_code" class="ux-exp__s ux-exp__note--err">{{ errorText(task.error_code) }}</p>
        </div>
        <div class="ux-exp__acts">
          <button v-if="task.status === 'queued' || task.status === 'running'" type="button" class="btn btn--secondary btn--sm" :disabled="!!pendingAction" @click="action(task, 'cancel')">{{ t('common.cancel') }}</button>
          <template v-else>
            <button v-if="task.status === 'succeeded'" type="button" class="btn btn--secondary btn--sm" :disabled="!!pendingAction" @click="action(task, 'download-ticket')">{{ t('usageExports.download') }}</button>
            <button type="button" class="btn btn--ghost btn--sm" :disabled="!!pendingAction" @click="action(task, 'delete')">{{ t('common.delete') }}</button>
          </template>
        </div>
      </li>
    </ul>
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
.ux-exp__list {
  margin-top: 6px;
}
.ux-exp__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 10px 0;
}
.ux-exp__row + .ux-exp__row {
  border-top: 1px solid var(--line);
}
.ux-exp__main {
  min-width: 0;
}
.ux-exp__name {
  color: var(--ink-1);
  font-size: var(--fs-ui);
  font-weight: var(--fw-medium);
}
.ux-exp__acts {
  display: flex;
  flex-wrap: wrap;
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
