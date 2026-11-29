<template>
  <SettingsSection
    :title="t('admin.settings.claudeCacheFallback.title')"
    heading-id="claude-cache-title"
    data-testid="claude-cache-settings"
  >
    <div v-if="loading" class="set-loading-row" role="status" :aria-label="t('common.loading')"><span class="set-spin"></span></div>
    <div v-if="loadFailed || groupsFailed" class="set-note set-note--err set-inline-acts" role="alert">
      <span>{{ t('admin.settings.claudeCacheFallback.loadFailed') }}</span>
      <button type="button" class="btn btn-secondary btn-sm" :disabled="loading || saving" @click="load">{{ t('admin.settings.claudeCacheFallback.reload') }}</button>
    </div>
    <template v-if="loaded">
      <SettingsRow :label="t('admin.settings.claudeCacheFallback.enabled')" control="switch">
        <Toggle v-model="draft.enabled" :disabled="saving" :aria-label="t('admin.settings.claudeCacheFallback.enabled')" />
      </SettingsRow>
      <SettingsRow :label="t('admin.settings.claudeCacheFallback.groups')" label-for="claude-cache-groups">
        <Select
          id="claude-cache-groups"
          class="set-select"
          :model-value="null"
          :options="groupOptions"
          :disabled="saving || loading || groupsFailed"
          :aria-label="t('admin.settings.claudeCacheFallback.groups')"
          :placeholder="t('admin.settings.claudeCacheFallback.selectGroups')"
          :empty-text="t('admin.settings.claudeCacheFallback.noGroups')"
          searchable
          @update:model-value="addGroup"
        />
        <ul v-if="draft.group_ids.length" class="set-tags" :aria-label="t('admin.settings.claudeCacheFallback.groups')">
          <li v-for="id in draft.group_ids" :key="id" class="set-tag">
            <span>{{ groupName(id) }}</span>
            <button type="button" :disabled="saving" :aria-label="t('admin.settings.claudeCacheFallback.removeGroup', { name: groupName(id) })" @click="removeGroup(id)">
              <Icon name="x" size="xs" />
            </button>
          </li>
        </ul>
      </SettingsRow>
      <SettingsRow :label="t('admin.settings.claudeCacheFallback.ttl')">
        <div class="set-seg" role="group" :aria-label="t('admin.settings.claudeCacheFallback.ttl')">
          <button
            v-for="ttl in ttlOptions"
            :key="ttl"
            type="button"
            :data-ttl="ttl"
            class="set-seg__opt"
            :aria-pressed="draftTTL === ttl"
            :disabled="saving"
            @click="selectTTL(ttl)"
          >{{ t(`admin.settings.claudeCacheFallback.ttl${ttl}`) }}</button>
        </div>
      </SettingsRow>
      <div class="set-actions">
        <p v-if="error" role="alert" class="set-actions__msg is-err">{{ error }}</p>
        <p v-else-if="saved && !dirty" role="status" class="set-actions__msg">{{ t('admin.settings.claudeCacheFallback.saved') }}</p>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="saving || loading || !dirty" @click="save">{{ saving ? t('common.saving') : t('admin.settings.claudeCacheFallback.save') }}</button>
      </div>
    </template>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import type { AdminGroup } from '@/types'
import type { ClaudeCacheFallbackPolicy } from '@/api/admin/settings'
import Toggle from '@/components/common/Toggle.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import Select from '@/components/common/Select.vue'
import Icon from '@/components/icons/Icon.vue'

// The duration row edits the administrator default that keys set to "follow global" use.
type CacheTTL = '5m' | '1h'
const ttlOptions: CacheTTL[] = ['5m', '1h']

const { t } = useI18n()
const draft = ref<ClaudeCacheFallbackPolicy>({ enabled: false, group_ids: [] })
const draftTTL = ref<CacheTTL>('5m')
const groups = ref<AdminGroup[]>([])
const loading = ref(false), saving = ref(false), loaded = ref(false)
const loadFailed = ref(false), groupsFailed = ref(false), saved = ref(false), error = ref('')
const baseline = ref(''), baselineTTL = ref<CacheTTL>('5m')
let disposed = false
const policyDirty = computed(() => JSON.stringify(draft.value) !== baseline.value)
const ttlDirty = computed(() => draftTTL.value !== baselineTTL.value)
const dirty = computed(() => policyDirty.value || ttlDirty.value)
const groupOptions = computed(() => groups.value.filter(g => !draft.value.group_ids.includes(g.id)).map(g => ({ value: g.id, label: g.name })))
const groupName = (id: number) => groups.value.find(g => g.id === id)?.name ?? t('admin.settings.claudeCacheFallback.groupID', { id })

function isPolicy(value: unknown): value is ClaudeCacheFallbackPolicy {
  if (!value || typeof value !== 'object') return false
  const p = value as Partial<ClaudeCacheFallbackPolicy>
  return typeof p.enabled === 'boolean' && Array.isArray(p.group_ids) && p.group_ids.every(id => Number.isSafeInteger(id) && id > 0)
}
const isTTL = (value: unknown): value is CacheTTL => value === '5m' || value === '1h'

async function load() {
  if (loading.value || saving.value) return
  loading.value = true; loadFailed.value = false; groupsFailed.value = false
  const [settings, directory] = await Promise.allSettled([adminAPI.settings.getSettings(), adminAPI.groups.getAllIncludingInactive()])
  if (disposed) return
  if (directory.status === 'fulfilled') groups.value = directory.value
  else groupsFailed.value = true
  if (settings.status === 'fulfilled' && isPolicy(settings.value.claude_cache_fallback_policy) && isTTL(settings.value.anthropic_cache_ttl_default)) {
    // Retrying the group directory must not discard an edited draft.
    if (!loaded.value) {
      draft.value = structuredClone(settings.value.claude_cache_fallback_policy)
      baseline.value = JSON.stringify(draft.value)
      draftTTL.value = baselineTTL.value = settings.value.anthropic_cache_ttl_default
      loaded.value = true
    }
  } else loadFailed.value = true
  loading.value = false
}

function addGroup(value: string | number | boolean | null) {
  if (typeof value !== 'number' || draft.value.group_ids.includes(value)) return
  draft.value.group_ids = [...draft.value.group_ids, value].sort((a, b) => a - b)
  error.value = ''
}
function removeGroup(id: number) { draft.value.group_ids = draft.value.group_ids.filter(value => value !== id); error.value = '' }
function selectTTL(ttl: CacheTTL) { draftTTL.value = ttl; error.value = '' }

// Only changed settings are sent, so a duration change never re-validates the group scope.
async function save() {
  if (saving.value || loading.value || !dirty.value) return
  error.value = ''; saved.value = false
  const payload: { claude_cache_fallback_policy?: ClaudeCacheFallbackPolicy; anthropic_cache_ttl_default?: CacheTTL } = {}
  const policy = policyDirty.value ? { enabled: draft.value.enabled, group_ids: [...draft.value.group_ids] } : undefined
  if (policy) {
    if (policy.enabled && !policy.group_ids.length) { error.value = t('admin.settings.claudeCacheFallback.invalid'); return }
    payload.claude_cache_fallback_policy = policy
  }
  const ttl = ttlDirty.value ? draftTTL.value : undefined
  if (ttl) payload.anthropic_cache_ttl_default = ttl
  saving.value = true
  try {
    const result = await adminAPI.settings.updateSettings(payload)
    if (disposed) return
    const returned = result.claude_cache_fallback_policy
    if (policy && (!isPolicy(returned) || returned.enabled !== policy.enabled || JSON.stringify([...returned.group_ids].sort((a,b) => a-b)) !== JSON.stringify(policy.group_ids))) throw new Error('Cache settings were not saved')
    if (ttl && result.anthropic_cache_ttl_default !== ttl) throw new Error('Cache TTL was not saved')
    if (policy && isPolicy(returned)) { draft.value = returned; baseline.value = JSON.stringify(draft.value) }
    if (ttl) baselineTTL.value = ttl
    saved.value = true
  } catch { if (!disposed) error.value = t('admin.settings.claudeCacheFallback.saveFailed') }
  finally { if (!disposed) saving.value = false }
}
onMounted(load)
onBeforeUnmount(() => { disposed = true })
</script>
