<template>
  <AuthLayout :busy="isLoading">
    <h1 class="au-title">{{ t('auth.resetPasswordTitle') }}</h1>

    <div v-if="isInvalidLink" class="au-block">
      <p class="au-msg au-msg--warn au-msg--lg" role="alert">{{ t('auth.invalidResetLink') }}</p>
      <p class="au-lede">{{ t('auth.invalidResetLinkHint') }}</p>
      <router-link to="/forgot-password" class="btn btn--primary au-submit">{{ t('auth.requestNewResetLink') }}</router-link>
    </div>

    <div v-else-if="isSuccess" class="au-block">
      <p class="au-msg au-msg--ok au-msg--lg" role="status">{{ t('auth.passwordResetSuccess') }}</p>
      <p class="au-lede">{{ t('auth.passwordResetSuccessHint') }}</p>
      <router-link to="/login" class="btn btn--primary au-submit">{{ t('auth.signIn') }}</router-link>
    </div>

    <form v-else class="au-form" novalidate @submit.prevent="handleSubmit">
      <div class="au-field">
        <label for="reset-email" class="au-label">{{ t('auth.emailLabel') }}</label>
        <input id="reset-email" :value="email" type="email" readonly class="input au-input" />
      </div>

      <div class="au-field">
        <label for="password" class="au-label">{{ t('auth.newPassword') }}</label>
        <div class="au-input-wrap">
          <input
            id="password"
            v-model="formData.password"
            :type="showPassword ? 'text' : 'password'"
            required
            autocomplete="new-password"
            :disabled="isLoading"
            class="input au-input"
            :class="{ 'input-error': errors.password }"
            :aria-invalid="errors.password ? 'true' : undefined"
            :placeholder="t('auth.newPasswordPlaceholder')"
          />
          <button
            type="button"
            class="au-input-wrap__end"
            :aria-label="showPassword ? t('publicPages.hidePassword') : t('publicPages.showPassword')"
            :aria-pressed="showPassword ? 'true' : 'false'"
            @click="showPassword = !showPassword"
          >
            <Icon :name="showPassword ? 'eyeOff' : 'eye'" size="sm" />
          </button>
        </div>
        <p v-if="errors.password" class="au-msg au-msg--err">{{ errors.password }}</p>
        <p v-else class="au-msg au-msg--hint">{{ t('auth.passwordHint') }}</p>
      </div>

      <div class="au-field">
        <label for="confirmPassword" class="au-label">{{ t('auth.confirmPassword') }}</label>
        <div class="au-input-wrap">
          <input
            id="confirmPassword"
            v-model="formData.confirmPassword"
            :type="showConfirmPassword ? 'text' : 'password'"
            required
            autocomplete="new-password"
            :disabled="isLoading"
            class="input au-input"
            :class="{ 'input-error': errors.confirmPassword }"
            :aria-invalid="errors.confirmPassword ? 'true' : undefined"
            :placeholder="t('auth.confirmPasswordPlaceholder')"
          />
          <button
            type="button"
            class="au-input-wrap__end"
            :aria-label="showConfirmPassword ? t('publicPages.hidePassword') : t('publicPages.showPassword')"
            :aria-pressed="showConfirmPassword ? 'true' : 'false'"
            @click="showConfirmPassword = !showConfirmPassword"
          >
            <Icon :name="showConfirmPassword ? 'eyeOff' : 'eye'" size="sm" />
          </button>
        </div>
        <p v-if="errors.confirmPassword" class="au-msg au-msg--err">{{ errors.confirmPassword }}</p>
      </div>

      <p v-if="errorMessage" class="au-msg au-msg--err au-msg--lg" role="alert" data-testid="reset-error">{{ errorMessage }}</p>

      <button type="submit" :disabled="isLoading" class="btn btn--primary au-submit">
        {{ isLoading ? t('auth.resettingPassword') : t('auth.resetPassword') }}
      </button>
    </form>

    <template #footer>
      <p>
        {{ t('auth.rememberedPassword') }}
        <router-link to="/login" class="au-link">{{ t('auth.signIn') }}</router-link>
      </p>
    </template>
  </AuthLayout>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { AuthLayout } from '@/components/layout'
import Icon from '@/components/icons/Icon.vue'
import { useAppStore } from '@/stores'
import { resetPassword } from '@/api/auth'

const { t } = useI18n()

// ==================== Router & Stores ====================

const route = useRoute()
const appStore = useAppStore()

// ==================== State ====================

const isLoading = ref<boolean>(false)
const isSuccess = ref<boolean>(false)
const errorMessage = ref<string>('')
const showPassword = ref<boolean>(false)
const showConfirmPassword = ref<boolean>(false)

// URL parameters
const email = ref<string>('')
const token = ref<string>('')

const formData = reactive({
  password: '',
  confirmPassword: ''
})

const errors = reactive({
  password: '',
  confirmPassword: ''
})

// Check if the reset link is valid (has email and token)
const isInvalidLink = computed(() => !email.value || !token.value)

// ==================== Lifecycle ====================

onMounted(() => {
  // Get email and token from URL query parameters
  email.value = (route.query.email as string) || ''
  token.value = (route.query.token as string) || ''
})

// ==================== Validation ====================

function validateForm(): boolean {
  errors.password = ''
  errors.confirmPassword = ''

  let isValid = true

  // Password validation
  if (!formData.password) {
    errors.password = t('auth.passwordRequired')
    isValid = false
  } else if (formData.password.length < 6) {
    errors.password = t('auth.passwordMinLength')
    isValid = false
  }

  // Confirm password validation
  if (!formData.confirmPassword) {
    errors.confirmPassword = t('auth.confirmPasswordRequired')
    isValid = false
  } else if (formData.password !== formData.confirmPassword) {
    errors.confirmPassword = t('auth.passwordsDoNotMatch')
    isValid = false
  }

  return isValid
}

// ==================== Form Handlers ====================

async function handleSubmit(): Promise<void> {
  errorMessage.value = ''

  if (!validateForm()) {
    return
  }

  isLoading.value = true

  try {
    await resetPassword({
      email: email.value,
      token: token.value,
      new_password: formData.password
    })

    isSuccess.value = true
    appStore.showSuccess(t('auth.passwordResetSuccess'))
  } catch (error: unknown) {
    const err = error as { message?: string; response?: { data?: { detail?: string; code?: string } } }

    // Check for invalid/expired token error
    if (err.response?.data?.code === 'INVALID_RESET_TOKEN') {
      errorMessage.value = t('auth.invalidOrExpiredToken')
    } else if (err.response?.data?.detail) {
      errorMessage.value = err.response.data.detail
    } else if (err.message) {
      errorMessage.value = err.message
    } else {
      errorMessage.value = t('auth.resetPasswordFailed')
    }

  } finally {
    isLoading.value = false
  }
}
</script>

