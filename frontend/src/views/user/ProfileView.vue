<template>
  <AppLayout>
    <PageBar />

    <!-- The settings-type page (batch 3 page guide §2): a sticky section directory, one paper per section, the
         destructive action in the last section. -->
    <SettingsDesk data-testid="profile-shell" class="pf-desk" sheet :aria-label="t('profileDesk.directory')">
      <ProfileInfoCard
        :user="user"
        :contact-info="contactInfo"
        :linuxdo-enabled="linuxdoOAuthEnabled"
        :dingtalk-enabled="dingtalkOAuthEnabled"
        :oidc-enabled="oidcOAuthEnabled"
        :oidc-provider-name="oidcOAuthProviderName"
        :wechat-enabled="wechatOAuthEnabled"
        :wechat-open-enabled="wechatOAuthOpenEnabled"
        :wechat-mp-enabled="wechatOAuthMPEnabled"
      />

      <ProfilePasswordForm />

      <ProfileBalanceNotifyCard
        v-if="user && balanceLowNotifyEnabled"
        :enabled="user.balance_notify_enabled ?? true"
        :threshold="user.balance_notify_threshold"
        :extra-emails="user.balance_notify_extra_emails ?? []"
        :system-default-threshold="systemDefaultThreshold"
        :user-email="user.email"
      />

      <ProfileTotpCard ref="totpRef" @status="(s: TotpStatus | null) => (totpStatus = s)" />
      <ProfilePasskeyCard :enabled="passkeyEnabled" />
      <MCPConnectionsCard />

      <!-- The last section: what weakens the account. Only there while 2FA is on. -->
      <SettingsSection v-if="totpStatus?.enabled" danger :title="t('profileDesk.danger')" data-testid="profile-danger">
        <SettingsRow :label="t('profile.totp.disableTitle')" :hint="t('profile.totp.disableWarning')">
          <div class="pf-acts">
            <button type="button" class="btn btn-secondary set-danger-btn" data-testid="profile-totp-disable" @click="disableOpen = true">
              {{ t('profile.totp.disable') }}
            </button>
          </div>
        </SettingsRow>
      </SettingsSection>
    </SettingsDesk>

    <TotpDisableDialog v-if="disableOpen" @close="disableOpen = false" @success="onDisabled" />
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * 个人资料 (batch 4 · 4D): the settings-type page. The account (who, balance, concurrency, since), the profile
 * (avatar, username), the sign-in methods, the password, the low-balance reminder, 2FA, passkeys and MCP connections,
 * each one paper; turning 2FA off sits alone in the last, danger section.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import SettingsDesk from '@/components/desk/settings/SettingsDesk.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import ProfileBalanceNotifyCard from '@/components/user/profile/ProfileBalanceNotifyCard.vue'
import ProfileInfoCard from '@/components/user/profile/ProfileInfoCard.vue'
import ProfilePasswordForm from '@/components/user/profile/ProfilePasswordForm.vue'
import ProfileTotpCard from '@/components/user/profile/ProfileTotpCard.vue'
import ProfilePasskeyCard from '@/components/user/profile/ProfilePasskeyCard.vue'
import TotpDisableDialog from '@/components/user/profile/TotpDisableDialog.vue'
import '@/components/user/profile/profileDesk.css'
import MCPConnectionsCard from '@/features/mcp/MCPConnectionsCard.vue'
import { isWeChatWebOAuthEnabled } from '@/api/auth'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import type { TotpStatus } from '@/types'

const { t } = useI18n()
const appStore = useAppStore()
const authStore = useAuthStore()
const user = computed(() => authStore.user)

const contactInfo = ref('')
const balanceLowNotifyEnabled = ref(false)
const systemDefaultThreshold = ref(0)
const linuxdoOAuthEnabled = ref(false)
const dingtalkOAuthEnabled = ref(false)
const wechatOAuthEnabled = ref(false)
const wechatOAuthOpenEnabled = ref<boolean | undefined>(undefined)
const wechatOAuthMPEnabled = ref<boolean | undefined>(undefined)
const oidcOAuthEnabled = ref(false)
const oidcOAuthProviderName = ref('OIDC')
const passkeyEnabled = ref(false)

const totpRef = ref<InstanceType<typeof ProfileTotpCard> | null>(null)
const totpStatus = ref<TotpStatus | null>(null)
const disableOpen = ref(false)

function onDisabled() {
  disableOpen.value = false
  void totpRef.value?.reload()
}

onMounted(async () => {
  const profileRefresh = authStore.refreshUser().catch((error) => {
    console.error('Failed to refresh profile:', error)
  })

  const settingsLoad = appStore.fetchPublicSettings()
    .then((settings) => {
      if (!settings) {
        return
      }
      contactInfo.value = settings.contact_info || ''
      balanceLowNotifyEnabled.value = settings.balance_low_notify_enabled ?? false
      systemDefaultThreshold.value = settings.balance_low_notify_threshold ?? 0
      linuxdoOAuthEnabled.value = settings.linuxdo_oauth_enabled ?? false
      dingtalkOAuthEnabled.value = settings.dingtalk_oauth_enabled ?? false
      wechatOAuthEnabled.value = isWeChatWebOAuthEnabled(settings)
      wechatOAuthOpenEnabled.value = typeof settings.wechat_oauth_open_enabled === 'boolean'
        ? settings.wechat_oauth_open_enabled
        : undefined
      wechatOAuthMPEnabled.value = typeof settings.wechat_oauth_mp_enabled === 'boolean'
        ? settings.wechat_oauth_mp_enabled
        : undefined
      oidcOAuthEnabled.value = settings.oidc_oauth_enabled ?? false
      oidcOAuthProviderName.value = settings.oidc_oauth_provider_name || 'OIDC'
      passkeyEnabled.value = settings.passkey_enabled === true
    })
    .catch((error) => {
      console.error('Failed to load settings:', error)
    })

  await Promise.all([profileRefresh, settingsLoad])
})
</script>
