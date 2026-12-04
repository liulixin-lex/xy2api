<template>
  <!-- Three sections of the profile desk: the account at a glance, the profile, the sign-in methods. -->
  <SettingsSection :title="t('profileDesk.account')" data-testid="profile-overview-hero">
    <div class="pf-who">
      <span class="pf-avatar" aria-hidden="true">
        <img v-if="avatarUrl" :src="avatarUrl" alt="">
        <span v-else>{{ avatarInitial }}</span>
      </span>
      <div class="pf-who__text">
        <!-- Round 18 (G1): the name and the e-mail are the identity lines; the role and the state each under its own name
             below them (they shared the name's line, which a long name or another state pushed onto a new line). -->
        <p class="pf-who__name">
          <span data-testid="profile-display-name">{{ displayName }}</span>
        </p>
        <p v-if="primaryEmailDisplay" class="pf-who__mail">{{ primaryEmailDisplay }}</p>
        <p v-for="hint in sourceHints" :key="hint.key" class="pf-who__src">
          <Icon name="link" size="xs" />{{ hint.text }}
        </p>
        <dl class="pf-fields pf-who__fields" data-testid="profile-role-state">
          <div class="pf-field-kv" data-field="role"><dt>{{ t('profile.roleLabel') }}</dt><dd class="pf-who__role">{{ roleLabel }}</dd></div>
          <div class="pf-field-kv" data-field="status">
            <dt>{{ t('common.status') }}</dt>
            <dd>
              <span class="ld-state pf-who__state" :class="{ 'is-quiet': user?.status === 'active' }">
                <StatusDot :tone="user?.status === 'active' ? 'ok' : 'off'" />{{ user?.status === 'active' ? t('common.active') : t('common.disabled') }}
              </span>
            </dd>
          </div>
        </dl>
      </div>
    </div>
    <dl class="pf-figs">
      <div data-testid="profile-overview-metric-balance">
        <dt>{{ t('profile.accountBalance') }}</dt>
        <dd class="pf-fig">{{ formatCurrency(user?.balance || 0) }}</dd>
      </div>
      <div data-testid="profile-overview-metric-concurrency">
        <dt>{{ t('profile.concurrencyLimit') }}</dt>
        <dd class="pf-fig">{{ user?.concurrency || 0 }}</dd>
      </div>
      <div data-testid="profile-overview-metric-member-since">
        <dt>{{ t('profile.memberSince') }}</dt>
        <dd class="pf-fig">{{ memberSinceLabel }}</dd>
      </div>
    </dl>
    <SettingsRow v-if="contactInfo" :label="t('common.contactSupport')" data-testid="profile-contact">
      <span class="pf-text">{{ contactInfo }}</span>
    </SettingsRow>
  </SettingsSection>

  <SettingsSection :title="t('profile.basicsTitle')" data-testid="profile-basics-panel">
    <ProfileAvatarCard :user="user" />
    <ProfileEditForm :initial-username="user?.username || ''" />
  </SettingsSection>

  <SettingsSection :title="t('profile.authBindings.title')" :hint="t('profile.authBindings.description')" data-testid="profile-auth-bindings-panel">
    <ProfileIdentityBindingsSection
      :user="user"
      :linuxdo-enabled="linuxdoEnabled"
      :dingtalk-enabled="dingtalkEnabled"
      :oidc-enabled="oidcEnabled"
      :oidc-provider-name="oidcProviderName"
      :wechat-enabled="wechatEnabled"
      :wechat-open-enabled="wechatOpenEnabled"
      :wechat-mp-enabled="wechatMpEnabled"
      embedded
      compact
    />
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import '@/components/desk/list/listDesk.css'
import './profileDesk.css'
import ProfileAvatarCard from '@/components/user/profile/ProfileAvatarCard.vue'
import ProfileEditForm from '@/components/user/profile/ProfileEditForm.vue'
import ProfileIdentityBindingsSection from '@/components/user/profile/ProfileIdentityBindingsSection.vue'
import type { User, UserAuthBindingStatus, UserAuthProvider, UserProfileSourceContext } from '@/types'

const props = withDefaults(defineProps<{
  user: User | null
  linuxdoEnabled?: boolean
  dingtalkEnabled?: boolean
  oidcEnabled?: boolean
  oidcProviderName?: string
  wechatEnabled?: boolean
  wechatOpenEnabled?: boolean
  wechatMpEnabled?: boolean
  contactInfo?: string
}>(), {
  contactInfo: '',
  linuxdoEnabled: false,
  dingtalkEnabled: false,
  oidcEnabled: false,
  oidcProviderName: 'OIDC',
  wechatEnabled: false,
  wechatOpenEnabled: undefined,
  wechatMpEnabled: undefined,
})

const { t } = useI18n()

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

function isEmailBound(user: User | null | undefined): boolean {
  if (typeof user?.email_bound === 'boolean') {
    return user.email_bound
  }

  const nested = user?.auth_bindings?.email ?? user?.identity_bindings?.email
  const normalized = normalizeBindingStatus(nested)
  return normalized ?? false
}

const avatarUrl = computed(() => props.user?.avatar_url?.trim() || '')
const displayName = computed(() => props.user?.username?.trim() || props.user?.email?.trim() || t('profile.user'))
const primaryEmailDisplay = computed(() => {
  const email = props.user?.email?.trim() || ''
  if (!email) {
    return ''
  }
  if (email.endsWith('.invalid') && !isEmailBound(props.user)) {
    return ''
  }
  return email
})
const roleLabel = computed(() => props.user?.role === 'admin' ? t('profile.administrator') : props.user?.role === 'operator' ? t('profile.operator') : t('profile.user'))
const avatarInitial = computed(() => displayName.value.charAt(0).toUpperCase() || 'U')
const memberSinceLabel = computed(() => {
  const raw = props.user?.created_at?.trim()
  if (!raw) {
    return '-'
  }

  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) {
    return '-'
  }

  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
  }).format(date)
})

const providerLabels = computed<Record<UserAuthProvider, string>>(() => ({
  email: t('profile.authBindings.providers.email'),
  linuxdo: t('profile.authBindings.providers.linuxdo'),
  dingtalk: t('profile.authBindings.providers.dingtalk'),
  oidc: t('profile.authBindings.providers.oidc', { providerName: props.oidcProviderName }),
  wechat: t('profile.authBindings.providers.wechat'),
  github: 'GitHub',
  google: 'Google'
}))

function formatCurrency(value: number): string {
  return `$${value.toFixed(2)}`
}

function normalizeProvider(value: string): UserAuthProvider | null {
  const normalized = value.trim().toLowerCase()
  if (
    normalized === 'email' ||
    normalized === 'linuxdo' ||
    normalized === 'dingtalk' ||
    normalized === 'wechat' ||
    normalized === 'github' ||
    normalized === 'google'
  ) {
    return normalized
  }
  if (normalized === 'oidc' || normalized.startsWith('oidc:') || normalized.startsWith('oidc/')) {
    return 'oidc'
  }
  return null
}

function readObjectString(source: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return ''
}

function resolveThirdPartySource(
  rawSource: string | UserProfileSourceContext | null | undefined
): { provider: UserAuthProvider; label: string } | null {
  if (!rawSource) {
    return null
  }

  if (typeof rawSource === 'string') {
    const provider = normalizeProvider(rawSource)
    if (!provider || provider === 'email') {
      return null
    }
    return {
      provider,
      label: providerLabels.value[provider]
    }
  }

  const sourceRecord = rawSource as Record<string, unknown>
  const provider = normalizeProvider(
    readObjectString(sourceRecord, 'provider', 'source', 'provider_type', 'auth_provider')
  )
  if (!provider || provider === 'email') {
    return null
  }

  const explicitLabel = readObjectString(
    sourceRecord,
    'provider_label',
    'label',
    'provider_name',
    'providerName'
  )

  return {
    provider,
    label: explicitLabel || providerLabels.value[provider]
  }
}

const sourceHints = computed(() => {
  const currentUser = props.user
  if (!currentUser) {
    return []
  }

  const hints: Array<{ key: string; text: string }> = []
  const avatarSource = resolveThirdPartySource(
    currentUser.profile_sources?.avatar ?? currentUser.avatar_source
  )
  const usernameSource = resolveThirdPartySource(
    currentUser.profile_sources?.username ??
      currentUser.profile_sources?.display_name ??
      currentUser.profile_sources?.nickname ??
      currentUser.display_name_source ??
      currentUser.username_source ??
      currentUser.nickname_source
  )

  if (avatarSource) {
    hints.push({
      key: 'avatar',
      text: t('profile.authBindings.source.avatar', { providerName: avatarSource.label })
    })
  }

  if (usernameSource) {
    hints.push({
      key: 'username',
      text: t('profile.authBindings.source.username', { providerName: usernameSource.label })
    })
  }

  return hints
})
</script>
