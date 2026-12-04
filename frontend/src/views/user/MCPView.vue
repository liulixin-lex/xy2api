<template>
  <AppLayout>
    <PageBar />

    <!-- The settings-type page (batch 3 page guide §2): the connection, then the clients allowed in. -->
    <SettingsDesk class="pf-desk" sheet :aria-label="t('profileDesk.mcpDirectory')">
      <SettingsSection
        :title="t('managementMcp.connectionTitle')"
        :hint="`${t('managementMcp.connectionDescription')}\n${t('managementMcp.capabilities')}`"
        heading-id="mcp-connection-title"
        :aria-busy="connectionLoading"
      >
        <SettingsRow :label="t('managementMcp.endpoint')" label-for="mcp-endpoint">
          <div class="pf-field pf-field--wide">
            <input id="mcp-endpoint" :value="endpoint" :placeholder="connectionLoading ? t('managementMcp.connectionLoading') : ''" class="input pf-code pf-endpoint" readonly />
            <button data-testid="copy-endpoint" class="btn btn-secondary" type="button" :disabled="!endpoint || connectionLoading" @click="copyToClipboard(endpoint)">{{ endpointCopied ? t('common.copied') : t('managementMcp.copyEndpoint') }}</button>
          </div>
          <div v-if="connectionError" class="pf-acts">
            <p role="alert" class="pf-err">{{ connectionError }}</p>
            <button data-testid="retry-connection" class="btn btn-secondary btn-sm" type="button" :disabled="connectionLoading" @click="loadConnection">{{ t('common.refresh') }}</button>
          </div>
        </SettingsRow>
        <SettingsRow :label="t('profileDesk.mcpSteps')" stack>
          <ol class="pf-steps">
            <li>{{ t('managementMcp.connectStep1') }}</li>
            <li>{{ t('managementMcp.connectStep2') }}</li>
            <li>{{ t('managementMcp.connectStep3') }}</li>
          </ol>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection :title="t('managementMcp.grantsTitle')" :hint="t('managementMcp.grantsDescription')" heading-id="mcp-grants-title" :aria-busy="loading">
        <template #actions>
          <UiButton data-testid="refresh-grants" variant="ghost" size="sm" icon="refresh" icon-only :label="t('common.refresh')" :loading="loading" :disabled="loading || revoking" @click="loadGrants" />
        </template>
        <p v-if="loadError" role="alert" class="pf-err pf-fail">{{ loadError }}</p>
        <div v-else-if="loading" role="status" class="set-loading-row"><span class="set-spin"></span>{{ t('managementMcp.loading') }}</div>
        <p v-else-if="grants.length === 0" class="set-empty pf-empty">{{ t('managementMcp.empty') }}</p>
        <ul v-else class="pf-list">
          <li v-for="grant in grants" :key="grant.id" class="pf-item pf-item--block" :data-grant-id="grant.id">
            <div class="pf-item__main">
              <!-- Round 18 (G1): the client's name alone; its scope, access, expiry and last use each under its own name in
                   the same place on every client; its ID and authorization time in its details. -->
              <span class="pf-item__p" data-testid="mcp-grant-name">{{ grant.client_name }}</span>
              <dl class="pf-fields" data-testid="mcp-grant-fields">
                <div class="pf-field-kv" data-field="scope"><dt>{{ t('managementMcp.scope') }}</dt><dd><span class="pf-tag">{{ grant.scope === 'admin' ? t('managementMcp.adminScope') : t('managementMcp.userScope') }}</span></dd></div>
                <div class="pf-field-kv" data-field="access"><dt>{{ t('managementMcp.permissions') }}</dt><dd><span class="pf-tag">{{ grant.read_only ? t('managementMcp.readOnly') : t('managementMcp.readWrite') }}</span></dd></div>
                <div class="pf-field-kv" data-field="expires"><dt>{{ t('managementMcp.expiresLabel') }}</dt><dd class="ld-num">{{ formatDate(grant.expires_at) }}</dd></div>
                <div class="pf-field-kv" data-field="last-used"><dt>{{ t('managementMcp.lastUsedLabel') }}</dt><dd :class="grant.last_used_at ? 'ld-num' : 'ld-muted'">{{ grant.last_used_at ? formatDate(grant.last_used_at) : t('managementMcp.neverUsed') }}</dd></div>
              </dl>
              <details class="pf-tools" data-testid="mcp-grant-details">
                <summary>{{ t('managementMcp.details') }}</summary>
                <dl class="pf-fields">
                  <div class="pf-field-kv pf-field-kv--wide" data-field="client-id"><dt>{{ t('managementMcp.clientIdLabel') }}</dt><dd class="pf-code">{{ grant.client_id }}</dd></div>
                  <div class="pf-field-kv" data-field="created"><dt>{{ t('managementMcp.createdLabel') }}</dt><dd class="ld-num">{{ formatDate(grant.created_at) }}</dd></div>
                </dl>
              </details>
            </div>
            <div class="pf-item__acts pf-item__acts--col">
              <span class="pf-state" :class="{ 'is-quiet': isActive(grant) }"><StatusDot :tone="isActive(grant) ? 'ok' : 'off'" />{{ grantStatus(grant) }}</span>
              <button v-if="!grant.revoked_at" type="button" class="pf-op pf-op--danger" :aria-label="`${t('managementMcp.revoke')} ${grant.client_name}`" @click="revokeTarget = grant">{{ t('managementMcp.revoke') }}</button>
            </div>
          </li>
        </ul>
      </SettingsSection>
    </SettingsDesk>

    <BaseDialog :show="!!revokeTarget" :title="t('managementMcp.revokeTitle')" width="narrow" :close-on-escape="!revoking" :show-close-button="!revoking" @close="closeRevoke">
      <p class="pf-text">{{ t('managementMcp.revokeConfirm', { name: revokeTarget?.client_name || '' }) }}</p>
      <p v-if="revokeError" role="alert" class="pf-err pf-dlg-err">{{ revokeError }}</p>
      <template #footer>
        <div class="flex justify-end gap-3">
          <button type="button" class="btn btn-secondary" :disabled="revoking" @click="closeRevoke">{{ t('common.cancel') }}</button>
          <button data-testid="confirm-revoke" type="button" class="btn btn-danger" :disabled="revoking || loading" @click="revokeGrant">{{ revoking ? t('common.processing') : t('managementMcp.revoke') }}</button>
        </div>
      </template>
    </BaseDialog>
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * MCP 设置 (batch 4 · 4D): the settings-type page. The connection (the endpoint to copy, the three steps; what the
 * connection can do in ⓘ) and the clients allowed in, each revocable after a confirmation.
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { mcpAPI, type MCPGrant } from '@/api/mcp'
import BaseDialog from '@/components/common/BaseDialog.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import UiButton from '@/components/ui/UiButton.vue'
import SettingsDesk from '@/components/desk/settings/SettingsDesk.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import '@/components/desk/list/listDesk.css'
import '@/components/user/profile/profileDesk.css'
import { useClipboard } from '@/composables/useClipboard'
import { useAppStore } from '@/stores/app'
import { formatDate } from '@/utils/format'

const { t } = useI18n()
const appStore = useAppStore()
const { copied: endpointCopied, copyToClipboard } = useClipboard()
const endpoint = ref('')
const connectionLoading = ref(false)
const connectionError = ref('')
const grants = ref<MCPGrant[]>([])
const loading = ref(false)
const loadError = ref('')
const revokeTarget = ref<MCPGrant | null>(null)
const revoking = ref(false)
const revokeError = ref('')
let unmounted = false

function errorMessage(error: unknown, fallback: string): string {
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' && message ? message : fallback
}

async function loadConnection(): Promise<void> {
  if (connectionLoading.value) return
  connectionLoading.value = true
  connectionError.value = ''
  endpoint.value = ''
  try {
    const result = await mcpAPI.getConnectionConfig()
    if (!unmounted) endpoint.value = result.resource
  } catch (error) {
    if (!unmounted) connectionError.value = errorMessage(error, t('managementMcp.connectionLoadFailed'))
  } finally {
    connectionLoading.value = false
  }
}

function isActive(grant: MCPGrant): boolean {
  return !grant.revoked_at && !grant.invalidated && new Date(grant.expires_at).getTime() > Date.now()
}

function grantStatus(grant: MCPGrant): string {
  if (grant.revoked_at) return t('managementMcp.revoked')
  if (grant.invalidated) return t('managementMcp.invalidated')
  return isActive(grant) ? t('managementMcp.active') : t('managementMcp.expired')
}

async function loadGrants(): Promise<void> {
  if (loading.value || revoking.value) return
  loading.value = true
  loadError.value = ''
  try {
    const result = await mcpAPI.listGrants()
    if (!unmounted) grants.value = result
  } catch (error) {
    if (!unmounted) loadError.value = errorMessage(error, t('managementMcp.loadFailed'))
  } finally {
    loading.value = false
  }
}

function closeRevoke(): void {
  if (revoking.value) return
  revokeTarget.value = null
  revokeError.value = ''
}

async function revokeGrant(): Promise<void> {
  if (!revokeTarget.value || revoking.value || loading.value) return
  revoking.value = true
  revokeError.value = ''
  const id = revokeTarget.value.id
  try {
    await mcpAPI.revokeGrant(id)
    if (unmounted) return
    grants.value = grants.value.map(grant => grant.id === id ? { ...grant, revoked_at: new Date().toISOString() } : grant)
    revokeTarget.value = null
    appStore.showSuccess(t('managementMcp.revokeSuccess'))
  } catch (error) {
    if (!unmounted) revokeError.value = errorMessage(error, t('managementMcp.revokeFailed'))
  } finally {
    revoking.value = false
  }
}

onMounted(() => {
  void loadConnection()
  void loadGrants()
})
onBeforeUnmount(() => { unmounted = true })
</script>
