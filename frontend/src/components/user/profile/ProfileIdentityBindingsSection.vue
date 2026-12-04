<template>
  <!-- One settings row per sign-in method: the method on the left; its state, details, the email form and the
       actions on the right. -->
  <div class="pf-bindings" data-testid="profile-bindings">
    <SettingsRow v-for="item in providerItems" :key="item.provider" :label="item.label" :data-provider="item.provider">
      <div class="pf-bind">
        <div class="pf-bind__main">
          <span class="pf-bind__state">
            <span
              :data-testid="`profile-binding-${item.provider}-status`"
              class="pf-state"
              :class="{ 'is-quiet': !item.bound }"
            ><StatusDot :tone="item.bound ? 'ok' : 'off'" />{{
              item.bound
                ? t('profile.authBindings.status.bound')
                : t('profile.authBindings.status.notBound')
            }}</span>
            <!-- The method's note (who manages it, what unbinding needs) folds into ⓘ (round 11 D2: a third grey line) -->
            <UiHint
              v-if="hasBindingDetails(item.provider, item.details) && bindingNote(item.details)"
              :text="bindingNote(item.details)"
              :data-testid="`profile-binding-${item.provider}-note`"
            />
          </span>
          <span v-if="providerSummary(item.provider)" class="pf-item__p">{{ providerSummary(item.provider) }}</span>
          <!-- Round 18 (G1): the linked account's name, its sign-in ID and how many records it links, each under its own
               name (they ran down one column unnamed) -->
          <dl
            v-if="hasBindingDetails(item.provider, item.details) && hasBindingFields(item.provider, item.details)"
            class="pf-fields pf-bind__fields"
            :data-testid="`profile-binding-${item.provider}-fields`"
          >
            <div v-if="item.provider !== 'email' && item.details?.display_name" class="pf-field-kv" data-field="display-name">
              <dt>{{ t('profile.authBindings.fields.displayName') }}</dt><dd>{{ item.details.display_name }}</dd>
            </div>
            <div v-if="item.provider !== 'email' && item.details?.subject_hint" class="pf-field-kv" data-field="subject">
              <dt>{{ t('profile.authBindings.fields.subject') }}</dt><dd class="pf-code">{{ item.details.subject_hint }}</dd>
            </div>
            <div v-if="bindingCountLabel(item.details)" class="pf-field-kv" data-field="count">
              <dt>{{ t('profile.authBindings.fields.records') }}</dt><dd class="ld-num">{{ item.details?.bound_count }}</dd>
            </div>
          </dl>
        </div>
        <div class="pf-item__acts">
          <button
            v-if="item.provider === 'email' && compact"
            data-testid="profile-binding-email-toggle"
            type="button"
            class="btn btn-ghost btn-sm"
            :aria-expanded="showEmailForm ? 'true' : 'false'"
            @click="toggleEmailForm"
          >
            {{
              showEmailForm
                ? t('profile.authBindings.hideEmailFormAction')
                : t('profile.authBindings.manageEmailAction')
            }}
          </button>
          <button
            v-if="item.canBind"
            :data-testid="`profile-binding-${item.provider}-action`"
            type="button"
            class="btn btn-secondary btn-sm"
            @click="startBinding(item.provider)"
          >
            {{ t('profile.authBindings.bindAction', { providerName: item.label }) }}
          </button>
          <button
            v-if="item.canUnbind"
            :data-testid="`profile-binding-${item.provider}-unbind`"
            type="button"
            class="btn btn-ghost btn-sm pf-op--danger"
            :disabled="unbindingProvider === item.provider"
            @click="handleUnbindForItem(item.provider, item.label)"
          >
            {{
              unbindingProvider === item.provider
                ? t('common.loading')
                : t('profile.authBindings.unbindAction')
            }}
          </button>
        </div>
      </div>

      <div
        v-if="item.provider === 'email' && showEmailForm"
        data-testid="profile-binding-email-form"
        class="pf-sub pf-mailform"
      >
        <div class="pf-field pf-field--wide">
          <input
            v-model.trim="emailBindingForm.email"
            data-testid="profile-binding-email-input"
            type="email"
            class="input"
            :aria-label="t('profile.authBindings.emailPlaceholder')"
            :placeholder="t('profile.authBindings.emailPlaceholder')"
            :disabled="isSendingEmailCode || isBindingEmail"
            @input="isEmailBindingFormDirty = true"
          />
          <button
            data-testid="profile-binding-email-send-code"
            type="button"
            class="btn btn-secondary"
            :disabled="isSendingEmailCode || isBindingEmail"
            @click="sendEmailCode"
          >
            {{
              isSendingEmailCode
                ? t('common.loading')
                : t('profile.authBindings.sendCodeAction')
            }}
          </button>
        </div>
        <div class="pf-sub__grid">
          <input
            v-model.trim="emailBindingForm.verifyCode"
            data-testid="profile-binding-email-code-input"
            type="text"
            inputmode="numeric"
            maxlength="6"
            class="input"
            :aria-label="t('profile.authBindings.codePlaceholder')"
            :placeholder="t('profile.authBindings.codePlaceholder')"
            :disabled="isBindingEmail"
            @input="isEmailBindingFormDirty = true"
          />
          <input
            v-model="emailBindingForm.password"
            data-testid="profile-binding-email-password-input"
            type="password"
            class="input"
            :aria-label="emailPasswordPlaceholder"
            :placeholder="emailPasswordPlaceholder"
            :disabled="isBindingEmail"
            @input="isEmailBindingFormDirty = true"
          />
        </div>
        <div class="pf-acts pf-acts--end">
          <button
            data-testid="profile-binding-email-submit"
            type="button"
            class="btn btn-primary btn-sm"
            :disabled="isBindingEmail"
            @click="bindEmail"
          >
            {{
              isBindingEmail
                ? t('common.loading')
                : emailSubmitActionLabel
            }}
          </button>
        </div>
      </div>
    </SettingsRow>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusDot from '@/components/common/StatusDot.vue'
import UiHint from '@/components/ui/UiHint.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import '@/components/desk/list/listDesk.css'
import './profileDesk.css'
import { useRoute } from 'vue-router'
import {
  hasExplicitWeChatOAuthCapabilities,
  resolveWeChatOAuthStartStrict,
  type WeChatOAuthPublicSettings,
} from '@/api/auth'
import {
  bindEmailIdentity,
  sendEmailBindingCode,
  startOAuthBinding,
  unbindAuthIdentity,
} from '@/api/user'
import { useAppStore, useAuthStore } from '@/stores'
import type { User, UserAuthBindingStatus, UserAuthProvider } from '@/types'

type BindableProvider = Exclude<UserAuthProvider, 'email'>

const props = withDefaults(
  defineProps<{
    user: User | null
    linuxdoEnabled?: boolean
    dingtalkEnabled?: boolean
    oidcEnabled?: boolean
    oidcProviderName?: string
    wechatEnabled?: boolean
    wechatOpenEnabled?: boolean
    wechatMpEnabled?: boolean
    embedded?: boolean
    compact?: boolean
  }>(),
  {
    linuxdoEnabled: false,
    dingtalkEnabled: false,
    oidcEnabled: false,
    oidcProviderName: 'OIDC',
    wechatEnabled: false,
    wechatOpenEnabled: undefined,
    wechatMpEnabled: undefined,
    embedded: false,
    compact: false,
  }
)

const { t } = useI18n()
const route = useRoute()
const appStore = useAppStore()
const authStore = useAuthStore()

const localUser = ref<User | null>(null)
const isSendingEmailCode = ref(false)
const isBindingEmail = ref(false)
const isEmailBindingFormDirty = ref(false)
const isEmailFormExpanded = ref(!props.compact)
const unbindingProvider = ref<BindableProvider | null>(null)
const emailBindingForm = reactive({
  email: '',
  verifyCode: '',
  password: '',
})

function resetEmailBindingForm(user: User | null): void {
  emailBindingForm.email =
    typeof user?.email === 'string' && !user.email.endsWith('.invalid') ? user.email : ''
  emailBindingForm.verifyCode = ''
  emailBindingForm.password = ''
  isEmailBindingFormDirty.value = false
}

watch(
  () => props.user,
  (user, previousUser) => {
    localUser.value = null
    // Profile polling must not overwrite an in-progress email verification flow.
    if (user?.id !== previousUser?.id || !isEmailBindingFormDirty.value) {
      resetEmailBindingForm(user)
    }
  },
  { immediate: true }
)

watch(
  () => props.compact,
  (value) => {
    if (!value) {
      isEmailFormExpanded.value = true
    }
  },
  { immediate: true }
)

const currentUser = computed(() => localUser.value ?? props.user)
const compact = computed(() => props.compact)
const emailBound = computed(() => getBindingStatus('email'))
const showEmailForm = computed(() => !compact.value || isEmailFormExpanded.value)
const emailPasswordPlaceholder = computed(() =>
  emailBound.value
    ? t('profile.authBindings.replaceEmailPasswordPlaceholder')
    : t('profile.authBindings.passwordPlaceholder')
)
const emailSubmitActionLabel = computed(() =>
  emailBound.value
    ? t('profile.authBindings.confirmEmailReplaceAction')
    : t('profile.authBindings.confirmEmailBindAction')
)
const legacyBindingNoteKeys: Record<string, string> = {
  'Primary account email is managed from the profile form.':
    'profile.authBindings.notes.emailManagedFromProfile',
  'You can unbind this sign-in method.': 'profile.authBindings.notes.canUnbind',
  'Bind another sign-in method before unbinding.':
    'profile.authBindings.notes.bindAnotherBeforeUnbind',
}

function resolveLegacyCompatibleWeChatSettings(
  settings: WeChatOAuthPublicSettings | null | undefined
): (WeChatOAuthPublicSettings & {
  wechat_oauth_open_enabled: boolean
  wechat_oauth_mp_enabled: boolean
}) | null {
  if (!settings) {
    return null
  }

  if (hasExplicitWeChatOAuthCapabilities(settings)) {
    return settings
  }

  if (typeof settings.wechat_oauth_enabled !== 'boolean') {
    return null
  }

  return {
    ...settings,
    wechat_oauth_open_enabled: settings.wechat_oauth_enabled,
    wechat_oauth_mp_enabled: settings.wechat_oauth_enabled,
  }
}

const wechatOAuthSettings = computed<WeChatOAuthPublicSettings | null>(() => {
  const cachedSettings = resolveLegacyCompatibleWeChatSettings(appStore.cachedPublicSettings)
  if (cachedSettings) {
    return cachedSettings
  }

  return resolveLegacyCompatibleWeChatSettings({
    wechat_oauth_enabled: props.wechatEnabled,
    wechat_oauth_open_enabled: props.wechatOpenEnabled,
    wechat_oauth_mp_enabled: props.wechatMpEnabled,
  })
})

const resolvedWeChatBinding = computed(() => resolveWeChatOAuthStartStrict(wechatOAuthSettings.value))

function normalizeBindingStatus(binding: boolean | UserAuthBindingStatus | undefined): boolean | null {
  if (typeof binding === 'boolean') {
    return binding
  }
  if (!binding) {
    return null
  }
  if (typeof binding.bound === 'boolean') {
    return binding.bound
  }
  return Boolean(binding.provider_subject || binding.issuer || binding.provider_key)
}

function getBindingStatus(provider: UserAuthProvider): boolean {
  return getBindingStatusForUser(currentUser.value, provider)
}

function getBindingStatusForUser(user: User | null | undefined, provider: UserAuthProvider): boolean {
  if (provider === 'email') {
    if (typeof user?.email_bound === 'boolean') {
      return user.email_bound
    }
    const nested = user?.auth_bindings?.email ?? user?.identity_bindings?.email
    const normalized = normalizeBindingStatus(nested)
    return normalized ?? false
  }

  const directFlag = user?.[`${provider}_bound` as keyof User]
  if (typeof directFlag === 'boolean') {
    return directFlag
  }

  const nested = user?.auth_bindings?.[provider] ?? user?.identity_bindings?.[provider]
  const normalized = normalizeBindingStatus(nested)
  return normalized ?? false
}

function getBindingDetails(provider: UserAuthProvider): UserAuthBindingStatus | null {
  const binding = currentUser.value?.auth_bindings?.[provider] ?? currentUser.value?.identity_bindings?.[provider]
  if (!binding || typeof binding === 'boolean') {
    return null
  }
  return binding
}

function getDisplayableEmail(user: User | null | undefined): string {
  const email = user?.email?.trim() || ''
  if (!email) {
    return ''
  }
  if (email.endsWith('.invalid') && !getBindingStatusForUser(user, 'email')) {
    return ''
  }
  return email
}

function isProviderEnabledForBinding(provider: BindableProvider): boolean {
  if (provider === 'linuxdo') {
    return props.linuxdoEnabled
  }
  if (provider === 'dingtalk') {
    return props.dingtalkEnabled
  }
  if (provider === 'oidc') {
    return props.oidcEnabled
  }
  return resolvedWeChatBinding.value.mode !== null
}

const providerItems = computed(() => [
  {
    provider: 'email' as const,
    label: t('profile.authBindings.providers.email'),
    bound: getBindingStatus('email'),
    canBind: false,
    canUnbind: false,
    details: getBindingDetails('email'),
  },
  {
    provider: 'linuxdo' as const,
    label: t('profile.authBindings.providers.linuxdo'),
    bound: getBindingStatus('linuxdo'),
    canBind:
      !getBindingStatus('linuxdo') &&
      isProviderEnabledForBinding('linuxdo') &&
      (getBindingDetails('linuxdo')?.can_bind ?? true),
    canUnbind: Boolean(getBindingStatus('linuxdo') && getBindingDetails('linuxdo')?.can_unbind),
    details: getBindingDetails('linuxdo'),
  },
  {
    provider: 'dingtalk' as const,
    label: t('profile.authBindings.providers.dingtalk'),
    bound: getBindingStatus('dingtalk'),
    canBind:
      !getBindingStatus('dingtalk') &&
      isProviderEnabledForBinding('dingtalk') &&
      (getBindingDetails('dingtalk')?.can_bind ?? true),
    canUnbind: Boolean(getBindingStatus('dingtalk') && getBindingDetails('dingtalk')?.can_unbind),
    details: getBindingDetails('dingtalk'),
  },
  {
    provider: 'oidc' as const,
    label: t('profile.authBindings.providers.oidc', { providerName: props.oidcProviderName }),
    bound: getBindingStatus('oidc'),
    canBind:
      !getBindingStatus('oidc') &&
      isProviderEnabledForBinding('oidc') &&
      (getBindingDetails('oidc')?.can_bind ?? true),
    canUnbind: Boolean(getBindingStatus('oidc') && getBindingDetails('oidc')?.can_unbind),
    details: getBindingDetails('oidc'),
  },
  {
    provider: 'wechat' as const,
    label: t('profile.authBindings.providers.wechat'),
    bound: getBindingStatus('wechat'),
    canBind:
      !getBindingStatus('wechat') &&
      isProviderEnabledForBinding('wechat') &&
      (getBindingDetails('wechat')?.can_bind ?? true),
    canUnbind: Boolean(getBindingStatus('wechat') && getBindingDetails('wechat')?.can_unbind),
    details: getBindingDetails('wechat'),
  },
])


function providerSummary(provider: UserAuthProvider): string {
  if (provider === 'email') {
    return getDisplayableEmail(currentUser.value)
  }
  return ''
}

/** Whether a method has any of the named values to show (its name, its sign-in ID, its record count). */
function hasBindingFields(provider: string, details: UserAuthBindingStatus | null): boolean {
  if (!details) return false
  return (provider !== 'email' && (!!details.display_name || !!details.subject_hint)) || !!bindingCountLabel(details)
}

function bindingCountLabel(details: UserAuthBindingStatus | null): string {
  if (!details || typeof details.bound_count !== 'number' || details.bound_count <= 1) {
    return ''
  }
  return t('profile.authBindings.boundCount', { count: details.bound_count })
}

function bindingNote(details: UserAuthBindingStatus | null): string {
  if (!details) {
    return ''
  }

  const noteKey = details.note_key?.trim() || legacyBindingNoteKeys[details.note?.trim() || ''] || ''
  if (noteKey) {
    const translated = t(noteKey)
    if (translated !== noteKey) {
      return translated
    }
  }

  return details.note?.trim() || ''
}

function hasBindingDetails(
  provider: UserAuthProvider,
  details: UserAuthBindingStatus | null
): boolean {
  if (!details) {
    return false
  }

  const showsProviderIdentityDetails =
    provider !== 'email' && Boolean(details.display_name || details.subject_hint)

  return Boolean(showsProviderIdentityDetails || bindingCountLabel(details) || bindingNote(details))
}

function toggleEmailForm(): void {
  isEmailFormExpanded.value = !isEmailFormExpanded.value
}

function startBinding(provider: UserAuthProvider): void {
  if (provider === 'email') {
    return
  }
  startOAuthBinding(provider, {
    redirectTo: route.fullPath || '/profile',
    wechatOAuthSettings: provider === 'wechat' ? wechatOAuthSettings.value : null,
  })
}

function applyUpdatedUser(user: User): void {
  localUser.value = user
  authStore.user = user
}

async function handleUnbind(provider: BindableProvider, providerLabel: string): Promise<void> {
  unbindingProvider.value = provider
  try {
    const user = await unbindAuthIdentity(provider)
    applyUpdatedUser(user)
    appStore.showSuccess(t('profile.authBindings.unbindSuccess', { providerName: providerLabel }))
  } catch (error) {
    appStore.showError((error as { message?: string }).message || t('common.tryAgain'))
  } finally {
    unbindingProvider.value = null
  }
}

function handleUnbindForItem(provider: UserAuthProvider, providerLabel: string): void {
  if (provider === 'email') {
    return
  }
  void handleUnbind(provider, providerLabel)
}

function validateEmailBindingForm(requireCode: boolean): boolean {
  if (!emailBindingForm.email) {
    appStore.showError(t('auth.emailRequired'))
    return false
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailBindingForm.email)) {
    appStore.showError(t('auth.invalidEmail'))
    return false
  }
  if (requireCode && !emailBindingForm.verifyCode) {
    appStore.showError(t('auth.codeRequired'))
    return false
  }
  if (requireCode && !emailBindingForm.password) {
    appStore.showError(t('auth.passwordRequired'))
    return false
  }
  if (requireCode && !emailBound.value && emailBindingForm.password.length < 6) {
    appStore.showError(t('auth.passwordMinLength'))
    return false
  }
  return true
}

async function sendEmailCode(): Promise<void> {
  if (!validateEmailBindingForm(false)) {
    return
  }

  isEmailBindingFormDirty.value = true
  isSendingEmailCode.value = true
  try {
    await sendEmailBindingCode(emailBindingForm.email)
    appStore.showSuccess(t('profile.authBindings.codeSentTo', { email: emailBindingForm.email }))
  } catch (error) {
    appStore.showError((error as { message?: string }).message || t('auth.sendCodeFailed'))
  } finally {
    isSendingEmailCode.value = false
  }
}

async function bindEmail(): Promise<void> {
  if (!validateEmailBindingForm(true)) {
    return
  }

  isEmailBindingFormDirty.value = true
  isBindingEmail.value = true
  try {
    const user = await bindEmailIdentity({
      email: emailBindingForm.email,
      verify_code: emailBindingForm.verifyCode,
      password: emailBindingForm.password,
    })
    const replacingBoundEmail = emailBound.value
    applyUpdatedUser(user)
    resetEmailBindingForm(user)
    if (compact.value) {
      isEmailFormExpanded.value = false
    }
    appStore.showSuccess(
      replacingBoundEmail
        ? t('profile.authBindings.replaceSuccess')
        : t('profile.authBindings.bindSuccess')
    )
  } catch (error) {
    appStore.showError((error as { message?: string }).message || t('common.tryAgain'))
  } finally {
    isBindingEmail.value = false
  }
}
</script>
