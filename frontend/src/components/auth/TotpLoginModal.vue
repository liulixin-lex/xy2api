<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-50 overflow-y-auto" ref="rootRef" :style="{ zIndex: layer.zIndex.value, outline: 'none' }" tabindex="-1" role="dialog" aria-modal="true" :aria-labelledby="titleId" @keydown.tab="layer.trapTab">
      <div class="au-scrim" aria-hidden="true"></div>
      <div class="flex min-h-full items-center justify-center p-4">
        <div class="au-dialog">
          <span v-if="verifying" class="au-busy" aria-hidden="true"><i></i></span>
          <h2 :id="titleId" class="au-title">{{ t('profile.totp.loginTitle') }}</h2>
          <p class="au-lede">{{ t('profile.totp.loginHint') }}</p>
          <p v-if="userEmailMasked" class="au-dialog__who">{{ userEmailMasked }}</p>

          <div class="au-dialog__body">
            <!-- Hidden input for password manager autofill (autocomplete="one-time-code") -->
            <input
              ref="hiddenOtpInputRef"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              class="pointer-events-none absolute left-0 top-0 h-px w-px opacity-0"
              aria-hidden="true"
              tabindex="-1"
              @input="handleHiddenOtpInput"
            />
            <div class="au-otp" role="group" :aria-label="t('profile.totp.loginTitle')">
              <input
                v-for="(_, index) in 6"
                :key="index"
                :ref="(el) => setInputRef(el, index)"
                type="text"
                maxlength="1"
                inputmode="numeric"
                pattern="[0-9]"
                autocomplete="off"
                class="input au-otp__cell"
                :class="{ 'input-error': !!errorText }"
                :aria-label="`${index + 1} / 6`"
                :disabled="verifying"
                @input="handleCodeInput($event, index)"
                @keydown="handleKeydown($event, index)"
                @paste="handlePaste"
              />
            </div>
            <p v-if="errorText" class="au-msg au-msg--err" role="alert" data-testid="totp-error">{{ errorText }}</p>
            <p v-else-if="verifying" class="au-msg au-msg--hint" role="status">{{ t('common.verifying') }}</p>
          </div>

          <div class="au-dialog__foot">
            <button type="button" class="btn btn--secondary au-submit" :disabled="verifying" @click="$emit('cancel')">
              {{ t('common.cancel') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import '@/components/auth/auth.css'
import { ref, watch, nextTick, onMounted, useId } from 'vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { useI18n } from 'vue-i18n'

defineProps<{
  tempToken: string
  userEmailMasked?: string
}>()

const emit = defineEmits<{
  verify: [code: string]
  cancel: []
}>()

// A modal layer of the overlay stack (design spec 0.2), teleported out of #app: the page is inert below it, Tab
// stays inside, Escape works like its cancel button, and focus goes back to where it was opened from.
const rootRef = ref<HTMLElement | null>(null)
const titleId = `totp-login-title-${useId()}`
const layer = useOverlayLayer(() => true, { root: rootRef, floor: 50, initialFocus: () => rootRef.value?.querySelector<HTMLElement>('input:not([tabindex="-1"]), button') ?? null, onEscape: () => { if (!verifying.value) emit('cancel') } })

const { t } = useI18n()

const verifying = ref(false)
// A failed code is told in place, under the cells; typing again clears it.
const errorText = ref('')
const code = ref<string[]>(['', '', '', '', '', ''])
const inputRefs = ref<(HTMLInputElement | null)[]>([])
const hiddenOtpInputRef = ref<HTMLInputElement | null>(null)

// Watch for code changes and auto-submit when 6 digits are entered
watch(
  () => code.value.join(''),
  (newCode) => {
    if (newCode.length === 6 && !verifying.value) {
      emit('verify', newCode)
    }
  }
)

defineExpose({
  setVerifying: (value: boolean) => { verifying.value = value },
  setError: (message: string) => {
    errorText.value = message
    code.value = ['', '', '', '', '', '']
    // Clear input DOM values
    inputRefs.value.forEach(input => {
      if (input) input.value = ''
    })
    // Clear hidden autofill input
    if (hiddenOtpInputRef.value) {
      hiddenOtpInputRef.value.value = ''
    }
    nextTick(() => {
      inputRefs.value[0]?.focus()
    })
  }
})

const setInputRef = (el: any, index: number) => {
  inputRefs.value[index] = el as HTMLInputElement | null
}

const handleCodeInput = (event: Event, index: number) => {
  const input = event.target as HTMLInputElement
  const value = input.value.replace(/[^0-9]/g, '')
  code.value[index] = value
  if (value) errorText.value = ''

  if (value && index < 5) {
    nextTick(() => {
      inputRefs.value[index + 1]?.focus()
    })
  }
}

// Handle autofill from password managers via the hidden autocomplete="one-time-code" input
const handleHiddenOtpInput = (event: Event) => {
  const input = event.target as HTMLInputElement
  const digits = input.value.replace(/[^0-9]/g, '').slice(0, 6).split('')

  digits.forEach((digit, i) => {
    code.value[i] = digit
    if (inputRefs.value[i]) {
      inputRefs.value[i]!.value = digit
    }
  })

  for (let i = digits.length; i < 6; i++) {
    code.value[i] = ''
    if (inputRefs.value[i]) {
      inputRefs.value[i]!.value = ''
    }
  }
}

const handleKeydown = (event: KeyboardEvent, index: number) => {
  if (event.key === 'Backspace') {
    const input = event.target as HTMLInputElement
    // If current cell is empty and not the first, move to previous cell
    if (!input.value && index > 0) {
      event.preventDefault()
      inputRefs.value[index - 1]?.focus()
    }
    // Otherwise, let the browser handle the backspace naturally
    // The input event will sync code.value via handleCodeInput
  }
}

const handlePaste = (event: ClipboardEvent) => {
  event.preventDefault()
  const pastedData = event.clipboardData?.getData('text') || ''
  const digits = pastedData.replace(/[^0-9]/g, '').slice(0, 6).split('')

  // Update both the ref and the input elements
  digits.forEach((digit, index) => {
    code.value[index] = digit
    if (inputRefs.value[index]) {
      inputRefs.value[index]!.value = digit
    }
  })

  // Clear remaining inputs if pasted less than 6 digits
  for (let i = digits.length; i < 6; i++) {
    code.value[i] = ''
    if (inputRefs.value[i]) {
      inputRefs.value[i]!.value = ''
    }
  }

  const focusIndex = Math.min(digits.length, 5)
  nextTick(() => {
    inputRefs.value[focusIndex]?.focus()
  })
}

onMounted(() => {
  nextTick(() => {
    inputRefs.value[0]?.focus()
  })
})
</script>
