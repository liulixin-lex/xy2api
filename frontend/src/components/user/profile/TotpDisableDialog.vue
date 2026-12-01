<template>
  <Teleport to="body">
    <div class="modal-overlay" @click.self="$emit('close')" ref="rootRef" :style="{ zIndex: layer.zIndex.value, outline: 'none' }" tabindex="-1" role="dialog" aria-modal="true" :aria-labelledby="titleId" @keydown.tab="layer.trapTab">
        <!-- The panel is a solid layer of its own; its shadow is drawn by the sibling (see BaseDialog, theme/crisp-text.css §3) -->
        <div class="modal-frame max-w-md">
          <div class="modal-shade" aria-hidden="true"></div>
          <div class="modal-content max-w-md pf-modal" @click.stop>
            <!-- Header -->
            <div class="pf-modal__head">
              <h3 :id="titleId" class="modal-title">
                {{ t('profile.totp.disableTitle') }}
              </h3>
              <p class="pf-text pf-modal__lead">
                {{ t('profile.totp.disableWarning') }}
              </p>
            </div>

            <!-- Loading verification method -->
            <div v-if="methodLoading" class="flex items-center justify-center py-8">
              <div class="set-spin"></div>
            </div>

            <form v-else @submit.prevent="handleDisable" class="space-y-4">
              <!-- Email verification -->
              <div v-if="verificationMethod === 'email'">
                <label class="input-label">{{ t('profile.totp.emailCode') }}</label>
                <div class="flex gap-2">
                  <input
                    v-model="form.emailCode"
                    type="text"
                    maxlength="6"
                    inputmode="numeric"
                    class="input flex-1"
                    :placeholder="t('profile.totp.enterEmailCode')"
                  />
                  <button
                    type="button"
                    class="btn btn-secondary whitespace-nowrap"
                    :disabled="sendingCode || codeCooldown > 0"
                    @click="handleSendCode"
                  >
                    {{ codeCooldown > 0 ? `${codeCooldown}s` : (sendingCode ? t('common.sending') : t('profile.totp.sendCode')) }}
                  </button>
                </div>
              </div>

              <!-- Password verification -->
              <div v-else>
                <label for="password" class="input-label">
                  {{ t('profile.currentPassword') }}
                </label>
                <input
                  id="password"
                  v-model="form.password"
                  type="password"
                  autocomplete="current-password"
                  class="input"
                  :placeholder="t('profile.totp.enterPassword')"
                />
              </div>

              <!-- Actions -->
              <div class="flex justify-end gap-3 pt-4">
                <button type="button" class="btn btn-secondary" @click="$emit('close')">
                  {{ t('common.cancel') }}
                </button>
                <button
                  type="submit"
                  class="btn btn-danger"
                  :disabled="loading || !canSubmit"
                >
                  {{ loading ? t('common.processing') : t('profile.totp.confirmDisable') }}
                </button>
              </div>
            </form>
          </div>
        </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, useId } from 'vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import './profileDesk.css'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { totpAPI } from '@/api'
import { extractApiErrorMessage } from '@/utils/apiError'

const emit = defineEmits<{
  close: []
  success: []
}>()

// A modal layer of the overlay stack (design spec 0.2), teleported out of #app: the page is inert below it, Tab
// stays inside, Escape works like its cancel button, and focus goes back to where it was opened from.
const rootRef = ref<HTMLElement | null>(null)
const titleId = `totp-disable-title-${useId()}`
const layer = useOverlayLayer(() => true, { root: rootRef, floor: 50, initialFocus: () => rootRef.value?.querySelector<HTMLElement>('input:not([tabindex="-1"]), button') ?? null, onEscape: () => emit('close') })

const { t } = useI18n()
const appStore = useAppStore()

const methodLoading = ref(true)
const verificationMethod = ref<'email' | 'password'>('password')
const loading = ref(false)
const sendingCode = ref(false)
let disposed = false
const codeCooldown = ref(0)
const cooldownTimer = ref<ReturnType<typeof setInterval> | null>(null)
const form = ref({
  emailCode: '',
  password: ''
})

const canSubmit = computed(() => {
  if (verificationMethod.value === 'email') {
    return form.value.emailCode.length === 6
  }
  return form.value.password.length > 0
})

const loadVerificationMethod = async () => {
  methodLoading.value = true
  try {
    const method = await totpAPI.getVerificationMethod()
    verificationMethod.value = method.method
  } catch (err: any) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
    emit('close')
  } finally {
    methodLoading.value = false
  }
}

const handleSendCode = async () => {
  sendingCode.value = true
  try {
    await totpAPI.sendVerifyCode()
    if (disposed) return
    appStore.showSuccess(t('profile.totp.codeSent'))
    // Start cooldown
    codeCooldown.value = 60
    if (cooldownTimer.value) {
      clearInterval(cooldownTimer.value)
      cooldownTimer.value = null
    }
    cooldownTimer.value = setInterval(() => {
      codeCooldown.value--
      if (codeCooldown.value <= 0) {
        if (cooldownTimer.value) {
          clearInterval(cooldownTimer.value)
          cooldownTimer.value = null
        }
      }
    }, 1000)
  } catch (err: any) {
    appStore.showError(extractApiErrorMessage(err, t('profile.totp.sendCodeFailed')))
  } finally {
    sendingCode.value = false
  }
}

const handleDisable = async () => {
  if (!canSubmit.value) return

  loading.value = true

  try {
    const request = verificationMethod.value === 'email'
      ? { email_code: form.value.emailCode }
      : { password: form.value.password }

    await totpAPI.disable(request)
    appStore.showSuccess(t('profile.totp.disableSuccess'))
    emit('success')
  } catch (err: any) {
    appStore.showError(extractApiErrorMessage(err, t('profile.totp.disableFailed')))
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  loadVerificationMethod()
})

onUnmounted(() => {
  disposed = true
  if (cooldownTimer.value) {
    clearInterval(cooldownTimer.value)
    cooldownTimer.value = null
  }
})
</script>
