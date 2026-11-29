<template>
  <AuthLayout wide :busy="loading || submitting">
    <section aria-labelledby="mcp-consent-title" :aria-busy="loading || submitting">
      <h1 id="mcp-consent-title" class="au-title">{{ t('mcp.authorizeTitle') }}</h1>
      <p class="au-lede">{{ t('mcp.authorizeDescription') }}</p>

      <p v-if="loading" class="au-msg au-msg--hint au-block" role="status">{{ t('mcp.loading') }}</p>
      <div v-else-if="!preview" class="au-block">
        <p role="alert" class="au-msg au-msg--err au-msg--lg">{{ error }}</p>
        <button type="button" class="btn btn--secondary au-submit" @click="loadPreview">{{ t('mcp.retry') }}</button>
      </div>

      <template v-else>
        <dl class="au-kv">
          <div>
            <dt>{{ t('mcp.client') }}</dt>
            <dd class="au-kv__strong">{{ preview.client_name || preview.client_id }}</dd>
            <dd class="au-msg au-msg--warn">{{ t('mcp.unverifiedClient') }}</dd>
          </div>
          <div>
            <dt>{{ t('mcp.signedInAs') }}</dt>
            <dd>{{ authStore.user?.email || authStore.user?.username }}</dd>
          </div>
          <div>
            <dt>{{ t('mcp.resource') }}</dt>
            <dd class="au-kv__code">{{ preview.resource }}</dd>
          </div>
          <div>
            <dt>{{ t('mcp.redirect') }}</dt>
            <dd class="au-kv__code">{{ preview.redirect_uri }}</dd>
          </div>
        </dl>

        <p class="au-msg au-msg--warn au-block">{{ t('mcp.sharingNotice') }}</p>

        <fieldset :disabled="submitting || expired" class="au-tools-set au-block">
          <legend class="au-group__title">{{ t('mcp.allowedTools') }}</legend>
          <p class="au-msg au-msg--hint">{{ t('mcp.permissionNotice') }}</p>
          <ul v-if="preview.tools.length" class="au-toollist">
            <li v-for="tool in preview.tools" :key="tool">
              <label class="au-check au-toollist__item">
                <input v-model="selectedTools" type="checkbox" :value="tool" />
                <span>
                  <span class="block">{{ toolLabel(tool, t) }}</span>
                  <span class="au-check__sub au-kv__code">{{ tool }}</span>
                </span>
              </label>
            </li>
          </ul>
          <p v-else class="au-msg au-msg--hint">{{ t('mcp.noTools') }}</p>
        </fieldset>

        <p v-if="error" role="alert" class="au-msg au-msg--err au-msg--lg au-block">{{ error }}</p>
        <p v-else-if="expired" role="alert" class="au-msg au-msg--err au-msg--lg au-block">{{ t('mcp.expiredRequest') }}</p>
        <div class="au-actions au-block">
          <button type="button" class="btn btn--secondary" :disabled="submitting || expired" @click="submit(false)">{{ t('mcp.deny') }}</button>
          <button type="button" class="btn btn--primary" :disabled="submitting || expired || !selectedTools.length" @click="submit(true)">{{ submitting ? t('mcp.submitting') : t('mcp.approve') }}</button>
        </div>
      </template>
    </section>

    <template #footer>
      <p><RouterLink to="/profile" class="au-link au-link--back">{{ t('mcp.backToProfile') }}</RouterLink></p>
    </template>
  </AuthLayout>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import AuthLayout from '@/components/layout/AuthLayout.vue'
import { useAuthStore } from '@/stores/auth'
import { decideConsent, previewConsent, verifiedConsentRedirect, type ConsentPreview } from './api'
import { toolLabel } from './toolLabels'

const { t } = useI18n()
const route = useRoute()
const authStore = useAuthStore()
const preview = ref<ConsentPreview | null>(null)
const selectedTools = ref<string[]>([])
const loading = ref(false)
const submitting = ref(false)
const expired = ref(false)
const error = ref('')
const requestID = computed(() => typeof route.query.request_id === 'string' ? route.query.request_id : '')
let controller: AbortController | undefined
let expiryTimer: ReturnType<typeof setTimeout> | undefined

function clearPending() {
  controller?.abort()
  if (expiryTimer) clearTimeout(expiryTimer)
}

async function loadPreview() {
  clearPending()
  const active = new AbortController()
  controller = active
  preview.value = null
  selectedTools.value = []
  expired.value = false
  error.value = ''
  submitting.value = false
  loading.value = false
  if (!requestID.value || !authStore.user?.id) {
    error.value = t('mcp.invalidRequest')
    return
  }
  loading.value = true
  try {
    const result = await previewConsent(requestID.value, active.signal)
    if (active.signal.aborted) return
    if (result.request_id !== requestID.value) throw new Error('Mismatched authorization request')
    const remaining = Date.parse(result.expires_at) - Date.now()
    if (!Number.isFinite(remaining) || remaining <= 0) {
      error.value = t('mcp.expiredRequest')
      return
    }
    preview.value = result
    selectedTools.value = [...result.tools]
    expiryTimer = setTimeout(() => { expired.value = true }, Math.min(remaining, 2_147_483_647))
  } catch {
    if (!active.signal.aborted) error.value = t('mcp.previewFailed')
  } finally {
    if (!active.signal.aborted) loading.value = false
  }
}

async function submit(approve: boolean) {
  const current = preview.value
  if (!current || expired.value || submitting.value || (approve && !selectedTools.value.length)) return
  if (Date.parse(current.expires_at) <= Date.now()) {
    expired.value = true
    return
  }
  const active = new AbortController()
  controller?.abort()
  controller = active
  submitting.value = true
  error.value = ''
  try {
    const result = await decideConsent(current.request_id, approve, [...selectedTools.value], active.signal)
    if (active.signal.aborted) return
    const redirect = verifiedConsentRedirect(result.redirect_url, current.redirect_uri)
    if (!redirect) {
      error.value = t('mcp.redirectFailed')
      expired.value = true
      return
    }
    window.location.assign(redirect)
  } catch {
    if (!active.signal.aborted) error.value = t('mcp.decisionFailed')
  } finally {
    if (!active.signal.aborted) submitting.value = false
  }
}

watch([requestID, () => authStore.user?.id], loadPreview, { immediate: true })
onBeforeUnmount(clearPending)
</script>
