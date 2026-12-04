<template>
  <!-- A section of the profile desk: the server address to connect with, then each connected client. -->
  <SettingsSection v-if="visible" :title="t('mcp.connectionsTitle')" :hint="t('mcp.connectionsDescription')" :aria-busy="loading" data-testid="mcp-connections">
    <div v-if="loading" class="set-loading-row" role="status" :aria-label="t('mcp.loading')"><span class="set-spin"></span>{{ t('mcp.loading') }}</div>
    <div v-else-if="loadError" class="pf-acts pf-fail">
      <p role="alert" class="pf-err">{{ t('mcp.connectionsFailed') }}</p>
      <button type="button" class="btn btn-secondary btn-sm" @click="load">{{ t('mcp.retry') }}</button>
    </div>
    <template v-else>
      <SettingsRow v-if="resource" :label="t('mcp.serverAddress')" :hint="t('mcp.connectHint')">
        <div class="pf-copy">
          <code class="pf-code">{{ resource }}</code>
          <button type="button" class="btn btn-secondary btn-sm" @click="copyResource">{{ copied ? t('mcp.copied') : t('mcp.copy') }}</button>
        </div>
        <p v-if="copyFailed" role="status" class="pf-err">{{ t('mcp.copyFailed') }}</p>
      </SettingsRow>
      <p v-if="!connections.length" class="set-empty pf-empty">{{ t('mcp.noConnections') }}</p>
      <ul v-else class="pf-list">
        <li v-for="connection in connections" :key="connection.id" class="pf-item pf-item--block">
          <div class="pf-item__main">
            <!-- Round 18 (G1): the client's name (its ID when it gave none, written once), then its ID, authorization and
                 expiry each under its own name in the same place on every client. -->
            <span class="pf-item__p" data-testid="mcp-client-name">{{ connection.client_name || connection.client_id }}</span>
            <dl class="pf-fields" data-testid="mcp-client-fields">
              <div v-if="connection.client_name" class="pf-field-kv pf-field-kv--wide" data-field="client-id"><dt>{{ t('mcp.clientId') }}</dt><dd class="pf-code">{{ connection.client_id }}</dd></div>
              <div class="pf-field-kv" data-field="created"><dt>{{ t('mcp.createdAt') }}</dt><dd class="ld-num">{{ formatTime(connection.created_at) }}</dd></div>
              <div class="pf-field-kv" data-field="expires"><dt>{{ t('mcp.expiresAt') }}</dt><dd class="ld-num">{{ formatTime(connection.expires_at) }}</dd></div>
            </dl>
            <details class="pf-tools">
              <summary>{{ t('mcp.toolCount', { count: connection.tools.length }) }}</summary>
              <ul>
                <li v-for="tool in connection.tools" :key="tool">{{ toolLabel(tool, t) }}</li>
              </ul>
            </details>
          </div>
          <div class="pf-item__acts pf-item__acts--col">
            <span class="pf-state" :class="{ 'is-quiet': connectionStatus(connection) === 'active' }"><StatusDot :tone="connectionStatus(connection) === 'active' ? 'ok' : 'off'" />{{ t(`mcp.status.${connectionStatus(connection)}`) }}</span>
            <template v-if="connectionStatus(connection) === 'active'">
              <template v-if="confirmID === connection.id">
                <p class="pf-item__s">{{ t('mcp.revokeNotice') }}</p>
                <div class="pf-acts">
                  <button type="button" class="btn btn-ghost btn-sm" :disabled="revoking" @click="confirmID = ''; revokeFailed = false">{{ t('mcp.cancel') }}</button>
                  <button type="button" class="btn btn-danger btn-sm" :disabled="revoking" @click="revoke(connection)">{{ revoking ? t('mcp.revoking') : t('mcp.confirmRevoke') }}</button>
                </div>
                <p v-if="revokeFailed" role="alert" class="pf-err">{{ t('mcp.revokeFailed') }}</p>
              </template>
              <button v-else type="button" class="pf-op pf-op--danger" :disabled="revoking" @click="confirmID = connection.id; revokeFailed = false">{{ t('mcp.revoke') }}</button>
            </template>
          </div>
        </li>
      </ul>
      <p v-if="revoked" role="status" class="pf-note">{{ t('mcp.revoked') }}</p>
    </template>
  </SettingsSection>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { COPY_FEEDBACK_MS } from '@/utils/copyFeedback'
import { useAuthStore } from '@/stores/auth'
import { errorStatus, listConnections, revokeConnection, type MCPConnection } from './api'
import { toolLabel } from './toolLabels'
import StatusDot from '@/components/common/StatusDot.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import '@/components/desk/list/listDesk.css'
import '@/components/user/profile/profileDesk.css'

const { t, locale } = useI18n()
const authStore = useAuthStore()
const visible = ref(false)
const loading = ref(false)
const loadError = ref(false)
const connections = ref<MCPConnection[]>([])
const resource = ref('')
const confirmID = ref('')
const revoking = ref(false)
const revokeFailed = ref(false)
const revoked = ref(false)
const copied = ref(false)
const copyFailed = ref(false)
const now = ref(Date.now())
let loadController: AbortController | undefined
let revokeController: AbortController | undefined
let copyTimer: ReturnType<typeof setTimeout> | undefined
const clockTimer = setInterval(() => { now.value = Date.now() }, 60_000)

function connectionStatus(connection: MCPConnection) {
  if (connection.revoked_at) return 'revoked'
  return Date.parse(connection.expires_at) > now.value ? 'active' : 'expired'
}

function formatTime(value: string) {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toLocaleString(locale.value) : '—'
}

async function load() {
  loadController?.abort()
  revokeController?.abort()
  const active = new AbortController()
  loadController = active
  connections.value = []
  resource.value = ''
  confirmID.value = ''
  revoked.value = false
  revoking.value = false
  loadError.value = false
  copied.value = false
  copyFailed.value = false
  visible.value = Boolean(authStore.user?.id)
  loading.value = false
  if (!visible.value) return
  loading.value = true
  try {
    const result = await listConnections(active.signal)
    if (active.signal.aborted) return
    connections.value = result.items
    resource.value = result.resource
  } catch (error) {
    if (active.signal.aborted) return
    if (errorStatus(error) === 404) visible.value = false
    else loadError.value = true
  } finally {
    if (!active.signal.aborted) loading.value = false
  }
}

async function revoke(connection: MCPConnection) {
  if (revoking.value || confirmID.value !== connection.id) return
  const active = new AbortController()
  revokeController = active
  revoking.value = true
  revokeFailed.value = false
  revoked.value = false
  try {
    await revokeConnection(connection.id, active.signal)
    if (active.signal.aborted) return
    connection.revoked_at = new Date().toISOString()
    revoked.value = true
    confirmID.value = ''
  } catch {
    if (!active.signal.aborted) revokeFailed.value = true
  } finally {
    if (!active.signal.aborted) revoking.value = false
  }
}

async function copyResource() {
  copyFailed.value = false
  try {
    await navigator.clipboard.writeText(resource.value)
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { copied.value = false }, COPY_FEEDBACK_MS)
  } catch {
    copyFailed.value = true
  }
}

watch(() => authStore.user?.id, load, { immediate: true })
onBeforeUnmount(() => {
  loadController?.abort()
  revokeController?.abort()
  clearInterval(clockTimer)
  if (copyTimer) clearTimeout(copyTimer)
})
</script>
