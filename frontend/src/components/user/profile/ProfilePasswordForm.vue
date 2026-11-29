<template>
  <!-- A section of the profile desk: the three fields as rows, the change in the section's foot. -->
  <SettingsSection :title="t('profile.changePassword')" data-testid="profile-password-section">
    <form id="profile-password-form" @submit.prevent="handleChangePassword">
      <SettingsRow :label="t('profile.currentPassword')" label-for="old_password">
        <input
          id="old_password"
          v-model="form.old_password"
          type="password"
          required
          autocomplete="current-password"
          class="input"
        />
      </SettingsRow>
      <SettingsRow :label="t('profile.newPassword')" label-for="new_password" :hint="t('profile.passwordHint')">
        <input
          id="new_password"
          v-model="form.new_password"
          type="password"
          required
          autocomplete="new-password"
          class="input"
        />
      </SettingsRow>
      <SettingsRow :label="t('profile.confirmNewPassword')" label-for="confirm_password">
        <input
          id="confirm_password"
          v-model="form.confirm_password"
          type="password"
          required
          autocomplete="new-password"
          class="input"
        />
      </SettingsRow>
    </form>
    <template #foot>
      <button type="submit" form="profile-password-form" :disabled="loading" class="btn btn-secondary">
        {{ loading ? t('profile.changingPassword') : t('profile.changePasswordButton') }}
      </button>
    </template>
  </SettingsSection>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { userAPI } from '@/api'
import { extractApiErrorMessage } from '@/utils/apiError'
import SettingsSection from '@/views/admin/settings/desk/SettingsSection.vue'
import SettingsRow from '@/views/admin/settings/desk/SettingsRow.vue'

const { t } = useI18n()
const appStore = useAppStore()

const loading = ref(false)
const form = ref({
  old_password: '',
  new_password: '',
  confirm_password: ''
})

const handleChangePassword = async () => {
  if (form.value.new_password !== form.value.confirm_password) {
    appStore.showError(t('profile.passwordsNotMatch'))
    return
  }

  if (form.value.new_password.length < 8) {
    appStore.showError(t('profile.passwordTooShort'))
    return
  }

  loading.value = true
  try {
    await userAPI.changePassword(form.value.old_password, form.value.new_password)
    form.value = { old_password: '', new_password: '', confirm_password: '' }
    appStore.showSuccess(t('profile.passwordChangeSuccess'))
  } catch (error: unknown) {
    appStore.showError(extractApiErrorMessage(error, t('profile.passwordChangeFailed')))
  } finally {
    loading.value = false
  }
}
</script>
