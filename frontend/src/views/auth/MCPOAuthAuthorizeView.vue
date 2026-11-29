<template>
  <AuthLayout wide :busy="loading || submitting">
    <section aria-labelledby="mcp-consent-title" :aria-busy="loading || submitting">
      <h1 id="mcp-consent-title" class="au-title">{{ t('managementMcp.consentTitle') }}</h1>
      <p class="au-lede">{{ t('managementMcp.consentDescription') }}</p>

      <p v-if="loading" role="status" class="au-msg au-msg--hint au-block">{{ t('managementMcp.consentLoading') }}</p>

      <div v-else-if="previewError" class="au-block">
        <p role="alert" class="au-msg au-msg--err au-msg--lg">{{ previewError }}</p>
        <p class="au-lede au-lede--flush">{{ t('managementMcp.consentRetryHint') }}</p>
        <RouterLink to="/settings/mcp" class="btn btn--secondary au-submit">{{ t('managementMcp.backToConnections') }}</RouterLink>
      </div>

      <form v-else-if="consent" @submit.prevent="decide(true)">
        <dl class="au-kv">
          <div>
            <dt>{{ t('managementMcp.applicationName') }}</dt>
            <dd data-testid="client-name" class="au-kv__strong">{{ consent.client_name }}</dd>
          </div>
          <div>
            <dt>{{ t('managementMcp.clientId') }}</dt>
            <dd class="au-kv__code">{{ consent.client_id }}</dd>
          </div>
          <div>
            <dt>{{ t('managementMcp.returnAddress') }}</dt>
            <dd data-testid="redirect-origin" class="au-kv__strong">{{ redirectOrigin }}</dd>
            <dd data-testid="redirect-uri" class="au-kv__code">{{ consent.redirect_uri }}</dd>
          </div>
          <div>
            <dt>{{ t('managementMcp.requestedAccess') }}</dt>
            <dd>{{ t('managementMcp.requestedAccessDescription') }}</dd>
            <dd class="au-kv__code">{{ consent.resource }}</dd>
          </div>
        </dl>

        <div class="au-group au-block">
          <p class="au-msg au-msg--warn">{{ t('managementMcp.untrustedApplicationHint') }}</p>
          <p v-if="authStore.user?.email" class="au-msg au-msg--hint">{{ t('managementMcp.signedInAs', { email: authStore.user.email }) }}</p>
        </div>

        <div class="au-form">
          <div class="au-field">
            <label for="mcp-consent-scope" class="au-label">{{ t('managementMcp.scope') }}</label>
            <select id="mcp-consent-scope" v-model="scope" class="input au-select" :disabled="submitting" aria-describedby="mcp-scope-hint">
              <option value="user">{{ t('managementMcp.userScope') }}</option>
              <option v-if="authStore.canAccessAdmin" value="admin">{{ t('managementMcp.adminScope') }}</option>
            </select>
            <p id="mcp-scope-hint" class="au-msg au-msg--hint">{{ scope === 'admin' ? t('managementMcp.adminScopeHint') : t('managementMcp.userScopeHint') }}</p>
          </div>
          <div class="au-field">
            <label for="mcp-consent-permissions" class="au-label">{{ t('managementMcp.permissions') }}</label>
            <select id="mcp-consent-permissions" v-model="readOnly" class="input au-select" :disabled="submitting" aria-describedby="mcp-permissions-hint">
              <option :value="true">{{ t('managementMcp.readOnly') }}</option>
              <option :value="false">{{ t('managementMcp.readWrite') }}</option>
            </select>
            <p id="mcp-permissions-hint" class="au-msg" :class="readOnly ? 'au-msg--hint' : 'au-msg--warn'">{{ readOnly ? t('managementMcp.readOnlyHint') : t('managementMcp.readWriteHint') }}</p>
            <p v-if="scope === 'admin' && !readOnly" data-testid="admin-write-hint" class="au-msg au-msg--warn">{{ t('managementMcp.adminWriteHint') }}</p>
          </div>

          <p v-if="submitError" role="alert" class="au-msg au-msg--err au-msg--lg">{{ submitError }}</p>

          <div class="au-actions">
            <button data-testid="deny" type="button" class="btn btn--secondary" :disabled="submitting" @click="decide(false)">{{ t('managementMcp.deny') }}</button>
            <button data-testid="approve" type="submit" class="btn btn--primary" :disabled="submitting">{{ submitting ? t('common.processing') : t('managementMcp.approve') }}</button>
          </div>
        </div>
      </form>
    </section>
    <TotpStepUpDialog :controller="stepUp" />
  </AuthLayout>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { mcpAPI, type MCPAccessScope, type MCPAuthorization, type MCPConsent } from '@/api/mcp'
import TotpStepUpDialog from '@/components/auth/TotpStepUpDialog.vue'
import AuthLayout from '@/components/layout/AuthLayout.vue'
import { isStepUpBlocked, isStepUpCancelled, stepUpBlockReason, useStepUp } from '@/composables/useStepUp'
import { useAuthStore } from '@/stores/auth'

const { t } = useI18n()
const route = useRoute()
const authStore = useAuthStore()
const stepUp = useStepUp()
const loading = ref(true)
const submitting = ref(false)
const previewError = ref('')
const submitError = ref('')
const consent = ref<MCPConsent | null>(null)
const scope = ref<MCPAccessScope>('user')
const readOnly = ref(true)
let authorization: MCPAuthorization | null = null
let generation = 0
const redirectOrigin = computed(() => consent.value ? new URL(consent.value.redirect_uri).origin : '')

function errorMessage(error: unknown, fallback: string): string {
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' && message ? message : fallback
}

function parseAuthorization(): MCPAuthorization {
  const required = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'resource'] as const
  const allowed = [...required, 'scope', 'state']
  const values: Record<string, string> = {}
  for (const [key, value] of Object.entries(route.query)) {
    if (!allowed.includes(key) || typeof value !== 'string' || value.length > 4096) {
      throw new Error(t('managementMcp.invalidRequest'))
    }
    values[key] = value
  }
  if (required.some(key => !values[key]) || values.response_type !== 'code' ||
    values.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(values.code_challenge) ||
    (values.scope !== undefined && values.scope !== '' && values.scope !== 'mcp')) {
    throw new Error(t('managementMcp.invalidRequest'))
  }
  return values as unknown as MCPAuthorization
}

function validatePreview(result: MCPConsent, request: MCPAuthorization): void {
  if (result.client_id !== request.client_id || result.redirect_uri !== request.redirect_uri ||
    result.resource !== request.resource || result.scope !== 'mcp' || typeof result.client_name !== 'string') {
    throw new Error(t('managementMcp.invalidRequest'))
  }
  const redirect = new URL(result.redirect_uri)
  if (!['https:', 'http:'].includes(redirect.protocol) || redirect.username || redirect.password || redirect.hash) {
    throw new Error(t('managementMcp.invalidRequest'))
  }
}

async function loadConsent(): Promise<void> {
  const current = ++generation
  stepUp.onCancel()
  loading.value = true
  submitting.value = false
  previewError.value = ''
  submitError.value = ''
  consent.value = null
  authorization = null
  scope.value = 'user'
  readOnly.value = true
  try {
    const request = parseAuthorization()
    const result = await mcpAPI.previewAuthorization({ ...request })
    if (current !== generation) return
    validatePreview(result, request)
    authorization = Object.freeze({ ...request })
    consent.value = result
  } catch (error) {
    if (current === generation) previewError.value = errorMessage(error, t('managementMcp.consentLoadFailed'))
  } finally {
    if (current === generation) loading.value = false
  }
}

async function decide(approved: boolean): Promise<void> {
  if (loading.value || submitting.value || !consent.value || !authorization) return
  const current = generation
  const expectedRedirect = new URL(consent.value.redirect_uri)
  const input = {
    authorization: { ...authorization },
    approved,
    scope: approved && authStore.canAccessAdmin ? scope.value : 'user' as const,
    read_only: approved ? readOnly.value : true
  }
  submitting.value = true
  submitError.value = ''
  try {
    const action = async () => {
      // A changed route or unmounted page must not retry a previous consent.
      if (current !== generation) throw new Error(t('managementMcp.invalidRequest'))
      try {
        return await mcpAPI.authorize(input)
      } catch (error) {
        // Do not open a step-up prompt for a request that is no longer shown.
        if (current !== generation) throw new Error(t('managementMcp.invalidRequest'))
        throw error
      }
    }
    const result = approved && input.scope === 'admin' ? await stepUp.run(action) : await action()
    if (current !== generation) return
    const destination = new URL(result.redirect_url)
    if (destination.origin !== expectedRedirect.origin || destination.pathname !== expectedRedirect.pathname ||
      destination.username || destination.password || destination.hash) {
      throw new Error(t('managementMcp.invalidRedirect'))
    }
    window.location.assign(result.redirect_url)
  } catch (error) {
    if (current !== generation) return
    if (!isStepUpCancelled(error)) {
      submitError.value = isStepUpBlocked(error)
        ? stepUpBlockReason(error) === 'STEP_UP_ADMIN_API_KEY_FORBIDDEN' ? t('stepUp.adminApiKeyForbidden') : t('stepUp.notEnabled')
        : errorMessage(error, t('managementMcp.consentSubmitFailed'))
    }
    submitting.value = false
  }
}

watch(() => route.fullPath, loadConsent, { immediate: true })
onBeforeUnmount(() => {
  generation++
  authorization = null
  stepUp.onCancel()
})
</script>
