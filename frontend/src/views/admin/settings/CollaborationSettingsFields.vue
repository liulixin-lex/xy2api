<template>
  <div class="set-block" data-testid="resilience-card-collab">
    <div class="set-block__head">
      <h3 class="set-sub__title">{{ t('admin.resilience.settings.collab.title') }}<UiHint :text="t('admin.resilience.settings.collab.hint')" /></h3>
    </div>
    <p v-if="unsupported" role="status" class="set-note set-note--warn" data-testid="resilience-collab-unsupported">{{ t('admin.resilience.settings.collab.unsupported') }}</p>
    <SettingsRow
      v-for="key in COLLAB_BOOLEAN_FIELDS"
      :key="key"
      :label="t(`admin.resilience.settings.collab.${key}`)"
      :hint="t(`admin.resilience.settings.collab.${key}Hint`)"
      control="switch"
    >
      <Toggle
        :model-value="modelValue[key]"
        :disabled="disabled || ((key === 'record_routing' || key === 'lossless_first') && !modelValue.ladder)"
        :aria-label="t(`admin.resilience.settings.collab.${key}`)"
        :data-testid="`resilience-collab-${key}`"
        @update:model-value="update({ [key]: $event })"
      />
    </SettingsRow>
    <fieldset class="set-fieldset" :disabled="disabled || !modelValue.ladder">
      <SettingsRow :label="t('admin.resilience.settings.collab.local_ending')" :hint="t('admin.resilience.settings.collab.local_endingHint')">
        <div class="set-switches" role="radiogroup" :aria-label="t('admin.resilience.settings.collab.local_ending')">
          <label v-for="mode in COLLAB_LOCAL_ENDING_MODES" :key="mode" class="set-radio">
            <input
              type="radio"
              name="collab-local-ending"
              :value="mode"
              :checked="modelValue.local_ending.mode === mode"
              :data-testid="`resilience-collab-local-ending-${mode}`"
              @change="update({ local_ending: { ...modelValue.local_ending, mode } })"
            >
            {{ t(`admin.resilience.settings.collab.modes.${mode}`) }}
          </label>
        </div>
        <template v-if="modelValue.local_ending.mode === 'groups'">
          <p v-if="groupsLoading" role="status" class="set-loading-row"><span class="set-spin"></span>{{ t('common.loading') }}</p>
          <div v-else-if="groupsFailed" role="alert" class="set-note set-note--err set-inline-acts">
            <span>{{ t('admin.resilience.settings.collab.groupsFailed') }}</span>
            <button type="button" class="btn btn-secondary btn-sm" @click="loadGroups">{{ t('admin.resilience.settings.reload') }}</button>
          </div>
          <GroupSelector
            v-else-if="groupsLoaded"
            :model-value="modelValue.local_ending.groups"
            :groups="groups"
            preserve-unavailable
            data-testid="resilience-collab-groups"
            @update:model-value="update({ local_ending: { ...modelValue.local_ending, groups: $event } })"
          />
          <p v-if="!modelValue.local_ending.groups.length" class="set-meta">{{ t('admin.resilience.settings.collab.groupsEmpty') }}</p>
        </template>
      </SettingsRow>
    </fieldset>
    <p v-if="!modelValue.ladder" class="set-meta set-meta--row" data-testid="resilience-collab-dependency">{{ t('admin.resilience.settings.collab.ladderRequired') }}</p>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import type { CollaborationSettings } from '@/api/admin/resilience'
import type { AdminGroup } from '@/types'
import Toggle from '@/components/common/Toggle.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import UiHint from '@/components/ui/UiHint.vue'
import GroupSelector from '@/components/common/GroupSelector.vue'
import { COLLAB_BOOLEAN_FIELDS, COLLAB_LOCAL_ENDING_MODES } from '@/utils/collaborationSettings'

const props = defineProps<{ modelValue: CollaborationSettings; disabled: boolean; unsupported?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: CollaborationSettings] }>()
const { t } = useI18n()
const groups = ref<AdminGroup[]>([])
const groupsLoading = ref(false), groupsLoaded = ref(false), groupsFailed = ref(false)
let disposed = false

function update(patch: Partial<CollaborationSettings>) {
  emit('update:modelValue', { ...props.modelValue, ...patch })
}

async function loadGroups() {
  if (groupsLoading.value) return
  groupsLoading.value = true; groupsFailed.value = false
  try {
    const result = await adminAPI.groups.getAllIncludingInactive()
    if (disposed) return
    groups.value = result
    groupsLoaded.value = true
  } catch {
    if (!disposed) groupsFailed.value = true
  } finally {
    if (!disposed) groupsLoading.value = false
  }
}

watch(() => props.modelValue.local_ending.mode, (mode) => {
  if (mode === 'groups' && !groupsLoaded.value) void loadGroups()
}, { immediate: true })
onBeforeUnmount(() => { disposed = true })
</script>
