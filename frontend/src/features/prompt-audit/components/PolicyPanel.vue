<template>
  <SettingsSection :title="t('admin.promptAudit.policy.title')" :hint="t('admin.promptAudit.policy.description')" data-test="prompt-policy">
    <p v-if="groupsError" role="alert" class="set-note set-note--warn pa-pol__err">{{ groupsError }}</p>
    <SettingsRow :label="t('admin.promptAudit.policy.scope')">
      <UiSegmented
        size="sm"
        class="pa-pol__seg"
        :model-value="draft.all_groups ? 'all' : 'selected'"
        :options="scopeOptions"
        :aria-label="t('admin.promptAudit.policy.scope')"
        data-test="policy-scope"
        @update:model-value="$event === 'all' ? patch({ all_groups: true, group_ids: [] }) : patch({ all_groups: false })"
      />
    </SettingsRow>

    <SettingsRow v-if="!draft.all_groups" :label="t('admin.promptAudit.policy.selectedGroups')" label-for="pa-pol-search" data-test="policy-groups">
      <label class="pa-pol__search">
        <Icon name="search" size="sm" class="pa-pol__search-i" />
        <input id="pa-pol-search" v-model="groupSearch" type="search" class="input pa-pol__search-in" :placeholder="t('admin.promptAudit.policy.searchGroups')" :aria-label="t('admin.promptAudit.policy.searchGroups')" />
      </label>
      <ul class="pa-pol__groups" role="list">
        <li v-for="group in filteredGroups" :key="group.id">
          <label class="pa-pol__group">
            <input type="checkbox" class="pa-pol__check" :checked="draft.group_ids.includes(group.id)" @change="toggleGroup(group.id)" />
            <BreakText class="pa-pol__group-name" :text="group.name" kind="name" />
            <span class="pa-pol__group-meta">{{ group.platform }}</span>
            <span class="ld-state" :class="{ 'is-quiet': group.status === 'active' }"><StatusDot :tone="group.status === 'active' ? 'ok' : 'off'" />{{ group.status }}</span>
          </label>
        </li>
        <li v-if="filteredGroups.length === 0" class="pa-pol__none">{{ t('admin.promptAudit.policy.noGroups') }}</li>
      </ul>
      <p v-if="missingGroupIds.length" class="set-note set-note--warn" role="status">{{ t('admin.promptAudit.policy.missingGroups') }}: <span class="ld-num">{{ missingGroupIds.join(', ') }}</span></p>
      <p class="pa-pol__count ld-num">{{ t('admin.promptAudit.policy.selectedCount', { count: draft.group_ids.length }) }}</p>
    </SettingsRow>

    <SettingsRow :label="t('admin.promptAudit.policy.scanners')" data-test="policy-scanners">
      <div class="pa-pol__scanners">
        <label v-for="scanner in SCANNER_CATALOG" :key="scanner.id" class="set-check pa-pol__scanner">
          <input type="checkbox" class="pa-pol__check" :checked="draft.scanners.includes(scanner.id)" :aria-label="scannerLabel(scanner.id)" @change="toggleScanner(scanner.id)" />
          <span>{{ scannerLabel(scanner.id) }}</span>
        </label>
      </div>
    </SettingsRow>

    <SettingsRow :label="t('admin.promptAudit.policy.workerCount')" label-for="pa-pol-workers">
      <input id="pa-pol-workers" :value="draft.worker_count" type="number" min="1" max="32" class="input input--num pa-pol__num" :aria-label="t('admin.promptAudit.policy.workerCount')" @input="patch({ worker_count: Number(($event.target as HTMLInputElement).value) })" />
    </SettingsRow>
    <SettingsRow :label="t('admin.promptAudit.policy.queueCapacity')" label-for="pa-pol-queue">
      <input id="pa-pol-queue" :value="draft.queue_capacity" type="number" min="1" max="100000" class="input input--num pa-pol__num" :aria-label="t('admin.promptAudit.policy.queueCapacity')" @input="patch({ queue_capacity: Number(($event.target as HTMLInputElement).value) })" />
    </SettingsRow>
    <SettingsRow :label="t('admin.promptAudit.policy.strategy')" :hint="t('admin.promptAudit.policy.strategyHint')">
      <span class="pa-pol__code">priority</span>
    </SettingsRow>
  </SettingsSection>
</template>

<script setup lang="ts">
/**
 * The prompt audit's policy (batch 3 page guide §2, on the settings desk): which groups it covers (all, or a searched
 * selection that names ids no longer found), the nine input risk classes, the worker and queue bounds, and the node
 * strategy (fixed: priority). Every change goes to the page's draft.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BreakText from '@/components/common/BreakText.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import type { PromptAuditDraft, PromptAuditGroup } from '../types'
import { cloneData, SCANNER_CATALOG } from '../viewModel'

const props = defineProps<{ draft: PromptAuditDraft; groups: PromptAuditGroup[]; groupsError?: string }>()
const emit = defineEmits<{ (event: 'update:draft', value: PromptAuditDraft): void }>()
const { t } = useI18n()
const groupSearch = ref('')

const scopeOptions = computed(() => [
  { value: 'all', label: t('admin.promptAudit.policy.allGroups') },
  { value: 'selected', label: t('admin.promptAudit.policy.selectedGroups') },
])
const filteredGroups = computed(() => {
  const query = groupSearch.value.trim().toLowerCase()
  if (!query) return props.groups
  return props.groups.filter((group) => `${group.name} ${group.id} ${group.platform}`.toLowerCase().includes(query))
})
const knownGroupIds = computed(() => new Set(props.groups.map((group) => group.id)))
const missingGroupIds = computed(() => props.draft.group_ids.filter((id) => !knownGroupIds.value.has(id)))

function patch(value: Partial<PromptAuditDraft>) {
  emit('update:draft', { ...cloneData(props.draft), ...value })
}
function toggleGroup(id: number) {
  const selected = new Set(props.draft.group_ids)
  if (selected.has(id)) selected.delete(id)
  else selected.add(id)
  patch({ group_ids: [...selected].sort((a, b) => a - b) })
}
function toggleScanner(id: string) {
  const selected = new Set(props.draft.scanners)
  if (selected.has(id)) selected.delete(id)
  else selected.add(id)
  patch({ scanners: SCANNER_CATALOG.map((item) => item.id).filter((item) => selected.has(item)) })
}
function scannerLabel(id: string): string {
  return t(`admin.promptAudit.scanners.${id}`)
}
</script>

<style scoped>
.pa-pol__err {
  margin: 0 0 10px;
}
.pa-pol__seg {
  align-self: flex-start;
}
.pa-pol__search {
  position: relative;
  display: block;
  max-width: 360px;
}
.pa-pol__search-i {
  position: absolute;
  top: 50%;
  left: 10px;
  width: 15px;
  height: 15px;
  color: var(--ink-3);
  transform: translateY(-50%);
  pointer-events: none;
}
.pa-pol__search-in {
  padding-left: 32px;
}
/* The groups: a bounded list in the control column, one hairline per group. */
.pa-pol__groups {
  display: grid;
  grid-template-columns: auto minmax(min-content, 1fr) auto auto;
  max-width: 520px;
  max-height: 232px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  border: 1px solid var(--line);
  list-style: none;
}
.pa-pol__groups > li {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}
.pa-pol__groups > li + li {
  border-top: 1px solid var(--line);
}
.pa-pol__group {
  display: grid;
  min-height: 40px;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  cursor: pointer;
}
.pa-pol__group:hover {
  background: var(--surface-hover);
}
.pa-pol__group-name {
  color: var(--ink-1);
  font-size: var(--fs-ui);
}
.pa-pol__group-meta {
  display: inline-flex;
  align-items: center;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  white-space: nowrap;
}
.pa-pol__none {
  padding: 14px 12px;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.pa-pol__count {
  margin: 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.pa-pol__check {
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--accent);
}
.pa-pol__scanners {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 0 24px;
}
.pa-pol__scanner {
  min-width: 0;
}
.pa-pol__scanner > span {
  overflow-wrap: anywhere;
}
.pa-pol__num {
  width: 160px;
}
.pa-pol__code {
  align-self: flex-start;
  padding: 2px 8px;
  background: var(--surface-recessed);
  color: var(--ink-1);
  font-family: var(--tp-code, var(--font-mono));
  font-size: var(--fs-small);
}
</style>
