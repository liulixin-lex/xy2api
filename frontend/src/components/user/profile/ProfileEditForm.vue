<template>
  <!-- A settings row: the username field and its save. -->
  <form data-testid="profile-edit-form" @submit.prevent="handleUpdateProfile">
    <SettingsRow :label="t('profile.username')" label-for="username">
      <div class="pf-field">
        <input
          id="username"
          v-model="username"
          type="text"
          class="input"
          autocomplete="nickname"
          :placeholder="t('profile.enterUsername')"
        />
        <button type="submit" :disabled="loading" class="btn btn-secondary">
          {{ loading ? t('profile.updating') : t('profile.updateProfile') }}
        </button>
      </div>
    </SettingsRow>
  </form>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useAppStore } from '@/stores/app'
import { userAPI } from '@/api'
import { extractApiErrorMessage } from '@/utils/apiError'
import SettingsRow from '@/views/admin/settings/desk/SettingsRow.vue'
import './profileDesk.css'

const props = defineProps<{
  initialUsername: string
}>()

const { t } = useI18n()
const authStore = useAuthStore()
const appStore = useAppStore()

const username = ref(props.initialUsername)
let savedUsername = props.initialUsername
const loading = ref(false)

watch(() => props.initialUsername, (val) => {
  if (username.value === savedUsername) username.value = val
  savedUsername = val
})

const handleUpdateProfile = async () => {
  if (!username.value.trim()) {
    appStore.showError(t('profile.usernameRequired'))
    return
  }

  loading.value = true
  const submittedUsername = username.value
  try {
    const updatedUser = await userAPI.updateProfile({
      username: submittedUsername
    })
    if (username.value === submittedUsername) username.value = updatedUser.username
    savedUsername = updatedUser.username
    authStore.user = updatedUser
    appStore.showSuccess(t('profile.updateSuccess'))
  } catch (error: unknown) {
    appStore.showError(extractApiErrorMessage(error, t('profile.updateFailed')))
  } finally {
    loading.value = false
  }
}
</script>
