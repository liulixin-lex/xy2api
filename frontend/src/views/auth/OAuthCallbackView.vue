<template>
  <AuthLayout :busy="isProcessing || isSubmitting" :wide="!isProcessing && !needsRegistrationCompletion && !invalidCallback && !failureText">
    <template v-if="isProcessing">
      <h1 class="au-title">{{ t('auth.oauth.callbackTitle') }}</h1>
      <p class="au-lede" role="status">{{ t('auth.oauth.callbackHint') }}</p>
    </template>

    <template v-else-if="needsRegistrationCompletion">
      <h1 class="au-title">{{ t('auth.oidc.callbackTitle', { providerName }) }}</h1>
      <p class="au-lede">{{ registrationHint }}</p>

      <div class="au-form">
        <div class="au-field">
          <label for="oauth-reg-email" class="au-label">{{ t('auth.emailLabel') }}</label>
          <input id="oauth-reg-email" class="input au-input" type="email" :value="registrationEmail" readonly disabled />
        </div>
        <div class="au-field">
          <label for="oauth-reg-password" class="au-label">{{ t('auth.passwordLabel') }}</label>
          <input
            id="oauth-reg-password"
            v-model="password"
            type="password"
            class="input au-input"
            :placeholder="t('auth.createPasswordPlaceholder')"
            :disabled="isSubmitting"
            autocomplete="new-password"
            @keyup.enter="handleSubmitRegistration"
          />
        </div>
        <div class="au-field">
          <label for="oauth-reg-confirm" class="au-label">{{ t('auth.confirmPassword') }}</label>
          <input
            id="oauth-reg-confirm"
            v-model="confirmPassword"
            type="password"
            class="input au-input"
            :placeholder="t('auth.confirmPasswordPlaceholder')"
            :disabled="isSubmitting"
            autocomplete="new-password"
            @keyup.enter="handleSubmitRegistration"
          />
        </div>
        <div v-if="invitationRequired" class="au-field">
          <label for="oauth-reg-invite" class="au-label">{{ t('auth.invitationCodeLabel') }}</label>
          <input
            id="oauth-reg-invite"
            v-model="invitationCode"
            type="text"
            class="input au-input"
            :placeholder="t('auth.invitationCodePlaceholder')"
            :disabled="isSubmitting"
            @keyup.enter="handleSubmitRegistration"
          />
        </div>
        <p v-if="registrationError" class="au-msg au-msg--err au-msg--lg" role="alert">{{ registrationError }}</p>
        <button
          class="btn btn--primary au-submit"
          type="button"
          :disabled="isSubmitting || !canSubmitRegistration"
          @click="handleSubmitRegistration"
        >
          {{ isSubmitting ? t('common.processing') : t('auth.oidc.completeRegistration') }}
        </button>
      </div>
    </template>

    <template v-else-if="invalidCallback || failureText">
      <h1 class="au-title">{{ invalidCallback ? t('auth.oauth.invalidCallbackTitle') : t('auth.oauth.callbackTitle') }}</h1>
      <div class="au-block">
        <p class="au-msg au-msg--err au-msg--lg" role="alert" data-testid="callback-error">{{ failureText || t('auth.oauth.invalidCallbackHint') }}</p>
        <p v-if="invalidCallback && failureText" class="au-lede">{{ t('auth.oauth.invalidCallbackHint') }}</p>
        <button class="btn btn--secondary au-submit" type="button" @click="router.replace('/login')">
          {{ t('auth.backToLogin') }}
        </button>
      </div>
    </template>

    <template v-else>
      <h1 class="au-title">{{ t('auth.oauth.callbackTitle') }}</h1>
      <p class="au-lede">{{ t('auth.oauth.callbackHint') }}</p>

      <!-- The values are read-only and written whole (a long URL wraps; 4E), each with its copy button -->
      <div class="au-form">
        <div class="au-field">
          <label for="oauth-code" class="au-label">{{ t('auth.oauth.code') }}</label>
          <div class="au-row">
            <output id="oauth-code" class="au-value">{{ code }}</output>
            <button class="btn btn--secondary" type="button" :disabled="!code" @click="copy(code, 'code')">{{ copiedKey === 'code' ? t('common.copied') : t('common.copy') }}</button>
          </div>
        </div>
        <div class="au-field">
          <label for="oauth-state" class="au-label">{{ t('auth.oauth.state') }}</label>
          <div class="au-row">
            <output id="oauth-state" class="au-value">{{ state }}</output>
            <button class="btn btn--secondary" type="button" :disabled="!state" @click="copy(state, 'state')">{{ copiedKey === 'state' ? t('common.copied') : t('common.copy') }}</button>
          </div>
        </div>
        <div class="au-field">
          <label for="oauth-url" class="au-label">{{ t('auth.oauth.fullUrl') }}</label>
          <div class="au-row">
            <output id="oauth-url" class="au-value">{{ fullUrl }}</output>
            <button class="btn btn--secondary" type="button" :disabled="!fullUrl" @click="copy(fullUrl, 'url')">{{ copiedKey === 'url' ? t('common.copied') : t('common.copy') }}</button>
          </div>
        </div>
      </div>
    </template>
  </AuthLayout>
</template>

<script setup lang="ts">
import AuthLayout from '@/components/layout/AuthLayout.vue'
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useClipboard } from '@/composables/useClipboard'
import { useAppStore, useAuthStore } from '@/stores'
import { apiClient } from '@/api/client'
import { buildApiUrl } from '@/api/url'
import {
  exchangePendingOAuthCompletion,
  persistOAuthTokenContext,
  type OAuthTokenResponse
} from '@/api/auth'
import {
  clearAllAffiliateReferralCodes,
  loadOAuthAffiliateCode,
  oauthAffiliatePayload
} from '@/utils/oauthAffiliate'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const { copiedKey, copyToClipboard } = useClipboard()
const appStore = useAppStore()
const authStore = useAuthStore()
const isProcessing = ref(false)
const isSubmitting = ref(false)
const needsRegistrationCompletion = ref(false)
const invitationRequired = ref(false)
const registrationEmail = ref('')
const password = ref('')
const confirmPassword = ref('')
const invitationCode = ref('')
const registrationError = ref('')
const pendingProvider = ref<'github' | 'google'>('github')
const redirectTo = ref('/dashboard')
const invalidCallback = ref(false)
// A failed callback is told in place, with the way back to sign-in.
const failureMessage = ref('')
const EMAIL_OAUTH_PENDING_PROVIDER_KEY = 'email_oauth_pending_provider'

type EmailOAuthPendingCompletion = Partial<OAuthTokenResponse> & {
  error?: string
  provider?: string
  redirect?: string
  email?: string
  resolved_email?: string
  invitation_required?: boolean
}

const code = computed(() => (route.query.code as string) || '')
const state = computed(() => (route.query.state as string) || '')
const error = computed(
  () => (route.query.error as string) || (route.query.error_description as string) || ''
)
const failureText = computed(() => failureMessage.value || error.value)

const fullUrl = computed(() => {
  if (typeof window === 'undefined') return ''
  return window.location.href
})
const providerName = computed(() =>
  pendingProvider.value === 'google' ? 'Google' : 'GitHub'
)
const registrationHint = computed(() =>
  invitationRequired.value
    ? t('auth.oidc.invitationRequired', { providerName: providerName.value })
    : t('auth.oidc.completeRegistration')
)
const canSubmitRegistration = computed(() => {
  if (!registrationEmail.value.trim()) return false
  if (password.value.length < 6) return false
  if (password.value !== confirmPassword.value) return false
  if (invitationRequired.value && !invitationCode.value.trim()) return false
  return true
})

function parseFragmentParams(): URLSearchParams {
  const raw = typeof window !== 'undefined' ? window.location.hash : ''
  const hash = raw.startsWith('#') ? raw.slice(1) : raw
  return new URLSearchParams(hash)
}

function readTokenResponse(params: URLSearchParams): OAuthTokenResponse | null {
  const accessToken = params.get('access_token')?.trim() || ''
  if (!accessToken) return null

  const response: OAuthTokenResponse = { access_token: accessToken }
  const refreshToken = params.get('refresh_token')?.trim() || ''
  if (refreshToken) response.refresh_token = refreshToken
  const expiresIn = Number.parseInt(params.get('expires_in')?.trim() || '', 10)
  if (Number.isFinite(expiresIn) && expiresIn > 0) response.expires_in = expiresIn
  const tokenType = params.get('token_type')?.trim() || ''
  if (tokenType) response.token_type = tokenType
  return response
}

function sanitizeRedirectPath(path: string | null | undefined): string {
  if (!path) return '/dashboard'
  if (!path.startsWith('/')) return '/dashboard'
  if (path.startsWith('//')) return '/dashboard'
  if (path.includes('://')) return '/dashboard'
  if (path.includes('\n') || path.includes('\r')) return '/dashboard'
  return path
}

function readPendingEmailOAuthProvider(): 'github' | 'google' | null {
  if (typeof window === 'undefined') return null
  const provider = window.sessionStorage.getItem(EMAIL_OAUTH_PENDING_PROVIDER_KEY)
  if (provider === 'github' || provider === 'google') return provider
  return null
}

function redirectProviderCallbackToBackend(provider: 'github' | 'google'): void {
  if (typeof window === 'undefined') return
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(route.query)) {
    if (Array.isArray(value)) {
      value.forEach((item) => {
        if (item != null) params.append(key, String(item))
      })
    } else if (value != null) {
      params.set(key, String(value))
    }
  }
  const suffix = params.toString() ? `?${params.toString()}` : ''
  window.location.href = buildApiUrl(`/auth/oauth/${provider}/callback${suffix}`)
}

async function finalizeTokenResponse(tokenResponse: OAuthTokenResponse, redirect: string) {
  persistOAuthTokenContext(tokenResponse)
  await authStore.setToken(tokenResponse.access_token)
  if (typeof window !== 'undefined') {
    window.sessionStorage.removeItem(EMAIL_OAUTH_PENDING_PROVIDER_KEY)
  }
  clearAllAffiliateReferralCodes()
  appStore.showSuccess(t('auth.loginSuccess'))
  await router.replace(sanitizeRedirectPath(redirect))
}

function hasOAuthTokenResponse(value: Partial<OAuthTokenResponse>): value is OAuthTokenResponse {
  return typeof value.access_token === 'string' && value.access_token.trim() !== ''
}

async function resumePendingEmailOAuth() {
  isProcessing.value = true
  try {
    const completion = await exchangePendingOAuthCompletion() as EmailOAuthPendingCompletion
    const completionRedirect = completion.redirect || '/dashboard'
    if (hasOAuthTokenResponse(completion)) {
      await finalizeTokenResponse(completion, completionRedirect)
      return
    }

    const provider = String(completion.provider || '').toLowerCase()
    if (provider === 'github' || provider === 'google') {
      pendingProvider.value = provider
    }
    redirectTo.value = sanitizeRedirectPath(completionRedirect)

    if (completion.error === 'invitation_required' || completion.error === 'registration_completion_required') {
      invitationRequired.value = completion.error === 'invitation_required' || completion.invitation_required === true
      registrationEmail.value = String(completion.resolved_email || completion.email || '').trim()
      needsRegistrationCompletion.value = true
      isProcessing.value = false
      return
    }

    failureMessage.value = completion.error || t('auth.loginFailed')
  } catch (e: unknown) {
    const err = e as { message?: string; response?: { data?: { message?: string } } }
    failureMessage.value = err.response?.data?.message || err.message || t('auth.loginFailed')
    invalidCallback.value = true
  } finally {
    if (!needsRegistrationCompletion.value) {
      isProcessing.value = false
    }
  }
}

async function handleSubmitRegistration() {
  registrationError.value = ''
  if (!registrationEmail.value.trim()) {
    registrationError.value = t('auth.emailRequired')
    return
  }
  if (password.value.length < 6) {
    registrationError.value = t('auth.passwordMinLength')
    return
  }
  if (password.value !== confirmPassword.value) {
    registrationError.value = t('auth.passwordsDoNotMatch')
    return
  }
  const code = invitationCode.value.trim()
  if (invitationRequired.value && !code) return

  isSubmitting.value = true
  try {
    const payload: { password: string; invitation_code?: string; aff_code?: string } = {
      password: password.value,
      ...oauthAffiliatePayload(loadOAuthAffiliateCode())
    }
    if (invitationRequired.value) {
      payload.invitation_code = code
    }
    const { data } = await apiClient.post<OAuthTokenResponse>(
      `/auth/oauth/${pendingProvider.value}/complete-registration`,
      payload
    )
    await finalizeTokenResponse(data, redirectTo.value)
  } catch (e: unknown) {
    const err = e as { message?: string; response?: { data?: { message?: string } } }
    registrationError.value =
      err.response?.data?.message || err.message || t('auth.oidc.completeRegistrationFailed')
  } finally {
    isSubmitting.value = false
  }
}

onMounted(async () => {
  const params = parseFragmentParams()
  const tokenResponse = readTokenResponse(params)
  const fragmentError = params.get('error') || ''
  const fragmentErrorDescription =
    params.get('error_description') || params.get('error_message') || ''

  if (fragmentError) {
    failureMessage.value = fragmentErrorDescription || fragmentError
    return
  }
  if (!tokenResponse) {
    if (route.path === '/auth/oauth/callback') {
      const pendingEmailOAuthProvider = readPendingEmailOAuthProvider()
      if (pendingEmailOAuthProvider && code.value && state.value) {
        redirectProviderCallbackToBackend(pendingEmailOAuthProvider)
        return
      }
      await resumePendingEmailOAuth()
    }
    return
  }

  isProcessing.value = true
  try {
    await finalizeTokenResponse(tokenResponse, params.get('redirect') || '/dashboard')
  } catch (error: unknown) {
    failureMessage.value = (error as { message?: string })?.message || t('auth.loginFailed')
    isProcessing.value = false
  }
})

/** Each copy button reads "copied" in place for a moment (no toast). */
const copy = (value: string, key: string) => {
  if (!value) return
  void copyToClipboard(value, { key })
}
</script>
