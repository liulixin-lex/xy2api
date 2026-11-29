<template>
  <!-- A section of the profile desk: 2FA's state and the way to turn it on. Turning it off is the danger section's. -->
  <SettingsSection :title="t('profile.totp.title')" :hint="t('profile.totp.description')" data-testid="profile-totp-section">
    <SettingsRow :label="t('profile.status')">
      <div v-if="loading" class="set-loading-row" role="status" :aria-label="t('common.loading')"><span class="set-spin"></span></div>
      <div v-else class="pf-bind">
        <div class="pf-bind__main">
          <template v-if="status && !status.feature_enabled">
            <span class="pf-state is-quiet" data-testid="profile-totp-state"><StatusDot tone="off" />{{ t('profile.totp.featureDisabled') }}</span>
            <span class="pf-item__s">{{ t('profile.totp.featureDisabledHint') }}</span>
          </template>
          <template v-else-if="status?.enabled">
            <span class="pf-state is-quiet" data-testid="profile-totp-state"><StatusDot tone="ok" />{{ t('profile.totp.enabled') }}</span>
            <span v-if="status.enabled_at" class="pf-item__s">{{ t('profile.totp.enabledAt') }} <span class="ld-num">{{ formatDate(status.enabled_at) }}</span></span>
          </template>
          <template v-else>
            <span class="pf-state" data-testid="profile-totp-state"><StatusDot tone="off" />{{ t('profile.totp.notEnabled') }}</span>
            <span class="pf-item__s">{{ t('profile.totp.notEnabledHint') }}</span>
          </template>
        </div>
        <div v-if="status?.feature_enabled !== false && !status?.enabled" class="pf-item__acts">
          <button type="button" class="btn btn-secondary" data-testid="profile-totp-enable" @click="showSetupModal = true">
            {{ t('profile.totp.enable') }}
          </button>
        </div>
      </div>
    </SettingsRow>

    <TotpSetupModal
      v-if="showSetupModal"
      @close="showSetupModal = false"
      @success="handleSetupSuccess"
    />
  </SettingsSection>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import StatusDot from '@/components/common/StatusDot.vue'
import SettingsSection from '@/views/admin/settings/desk/SettingsSection.vue'
import SettingsRow from '@/views/admin/settings/desk/SettingsRow.vue'
import '@/components/admin/listDesk/listDesk.css'
import './profileDesk.css'
import { useI18n } from 'vue-i18n'
import { totpAPI } from '@/api'
import type { TotpStatus } from '@/types'
import TotpSetupModal from './TotpSetupModal.vue'

const emit = defineEmits<{ (e: 'status', status: TotpStatus | null): void }>()
const { t } = useI18n()

const loading = ref(true)
const status = ref<TotpStatus | null>(null)
const showSetupModal = ref(false)

const loadStatus = async () => {
  loading.value = true
  try {
    status.value = await totpAPI.getStatus()
    emit('status', status.value)
  } catch (error) {
    console.error('Failed to load TOTP status:', error)
  } finally {
    loading.value = false
  }
}

const handleSetupSuccess = () => {
  showSetupModal.value = false
  loadStatus()
}

const formatDate = (timestamp: number) => {
  // Backend returns Unix timestamp in seconds, convert to milliseconds
  const date = new Date(timestamp * 1000)
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

onMounted(() => {
  loadStatus()
})

/** The page's danger section turns 2FA off, then asks this section to read the state again. */
defineExpose({ reload: loadStatus })
</script>
