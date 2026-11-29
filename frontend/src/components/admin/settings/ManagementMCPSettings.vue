<template>
  <SettingsSection
    :title="t('managementMcp.adminTitle')"
    :hint="[t('managementMcp.adminDescription'), t('managementMcp.adminAnalysis')].join('\n')"
    heading-id="management-mcp-title"
    :aria-busy="loading || saving"
  >
    <template #actions>
      <RouterLink class="set-link" to="/settings/mcp">{{ t('managementMcp.backToConnections') }}</RouterLink>
    </template>
    <p v-if="error" role="alert" class="set-note set-note--err">{{ error }}</p>
    <p v-if="loading" role="status" class="set-loading-row"><span class="set-spin"></span>{{ t('common.loading') }}</p>
    <fieldset v-else :disabled="!loaded || saving" class="set-fieldset">
      <SettingsRow :label="t('managementMcp.adminEnabled')" :hint="t('managementMcp.adminDisableHint')" control="switch">
        <UiSwitch v-model="draft.enabled" :aria-label="t('managementMcp.adminEnabled')" data-test="enabled" />
      </SettingsRow>
      <SettingsRow :label="t('managementMcp.endpoint')" label-for="management-mcp-url" :hint="t('managementMcp.adminURLHint')">
        <input
          id="management-mcp-url"
          v-model="draft.public_url"
          data-test="public-url"
          class="input font-mono"
          type="url"
          placeholder="https://api.example.com/api/v1/mcp"
        />
      </SettingsRow>
      <div class="set-sub">
        <h3 class="set-sub__title">{{ t('managementMcp.roleAccessTitle') }}<SettingsHint :text="t('managementMcp.roleAccessHint')" /></h3>
      </div>
      <SettingsRow :label="t('managementMcp.operators')" :hint="t('managementMcp.operatorAccessHint')">
        <div class="set-switches">
          <UiSwitch v-model="draft.allow_operators" :label="t('managementMcp.allowAccess')" data-test="allow-operators" />
          <UiSwitch v-model="draft.show_operator_menu" :label="t('managementMcp.showMenu')" data-test="operator-menu" />
        </div>
      </SettingsRow>
      <SettingsRow :label="t('managementMcp.users')">
        <div class="set-switches">
          <UiSwitch v-model="draft.allow_users" :label="t('managementMcp.allowAccess')" data-test="allow-users" />
          <UiSwitch v-model="draft.show_user_menu" :label="t('managementMcp.showMenu')" data-test="user-menu" />
        </div>
      </SettingsRow>
    </fieldset>
    <template #foot>
      <button v-if="!loaded && !loading" type="button" class="btn btn-ghost btn-sm" data-test="reload" @click="load">{{ t('common.refresh') }}</button>
      <button
        data-test="save"
        type="button"
        class="btn btn-secondary btn-sm"
        :disabled="!loaded || saving || (draft.enabled && !draft.public_url.trim())"
        @click="save"
      >
        {{ saving ? t('common.processing') : t('common.save') }}
      </button>
    </template>
    <TotpStepUpDialog :controller="stepUp" />
  </SettingsSection>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { getManagementMCPSettings, updateManagementMCPSettings, type ManagementMCPSettings } from '@/api/admin/managementMcp'
import TotpStepUpDialog from '@/components/auth/TotpStepUpDialog.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import SettingsSection from '@/views/admin/settings/desk/SettingsSection.vue'
import SettingsRow from '@/views/admin/settings/desk/SettingsRow.vue'
import SettingsHint from '@/views/admin/settings/desk/SettingsHint.vue'
import { isStepUpCancelled, useStepUp } from '@/composables/useStepUp'
import { useAppStore } from '@/stores/app'

const { t } = useI18n()
const app = useAppStore()
const stepUp = useStepUp()
const draft = ref<ManagementMCPSettings>({ enabled: false, public_url: '', allow_operators: false, allow_users: false, show_operator_menu: false, show_user_menu: false })
const loading = ref(false)
const loaded = ref(false)
const saving = ref(false)
const error = ref('')

function message(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : (err as { message?: string } | null)?.message || fallback
}

async function load() {
  if (loading.value) return
  loading.value = true
  error.value = ''
  try {
    const result = await getManagementMCPSettings()
    draft.value = { ...result }
    loaded.value = true
  } catch (err) {
    error.value = message(err, t('managementMcp.adminLoadFailed'))
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!loaded.value || saving.value) return
  saving.value = true
  error.value = ''
  const input = { ...draft.value, public_url: draft.value.public_url.trim() }
  try {
    const result = await stepUp.run(() => updateManagementMCPSettings(input))
    draft.value = { ...result }
    app.showSuccess(t('managementMcp.adminSaved'))
    await app.fetchPublicSettings(true)
  } catch (err) {
    if (!isStepUpCancelled(err)) error.value = message(err, t('managementMcp.adminSaveFailed'))
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>
