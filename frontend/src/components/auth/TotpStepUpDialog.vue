<template>
  <Teleport to="body">
    <div
      v-if="controller.visible.value"
      ref="rootRef"
      class="fixed inset-0 overflow-y-auto"
      :style="{ zIndex: layer.zIndex.value }"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      data-step-up-dialog
      @keydown.tab="layer.trapTab"
    >
      <div class="au-scrim" @click="handleCancel"></div>
      <div class="pointer-events-none flex min-h-full items-center justify-center p-4">
        <div ref="panelRef" tabindex="-1" class="au-dialog pointer-events-auto">
          <span v-if="verifying" class="au-busy" aria-hidden="true"><i></i></span>
          <h2 :id="titleId" class="au-title">{{ t('stepUp.title') }}</h2>
          <p class="au-lede">{{ t('stepUp.hint') }}</p>

          <div class="au-dialog__body">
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
            <div class="au-otp" role="group" :aria-label="t('stepUp.title')">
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
            <p v-if="errorText" class="au-msg au-msg--err" role="alert" data-testid="step-up-error">{{ errorText }}</p>
            <p v-else-if="verifying" class="au-msg au-msg--hint" role="status">{{ t('common.verifying') }}</p>
          </div>

          <div class="au-dialog__foot">
            <button type="button" class="btn btn--secondary au-submit" :disabled="verifying" @click="handleCancel">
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
import { ref, watch, nextTick, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { totpAPI } from '@/api'
import type { StepUpController } from '@/composables/useStepUp'
import { useOverlayLayer } from '@/composables/useOverlayLayer'

const props = defineProps<{
  controller: StepUpController
}>()

const { t } = useI18n()

const verifying = ref(false)
// A failed code is told in place, under the cells; typing again clears it.
const errorText = ref('')
const code = ref<string[]>(['', '', '', '', '', ''])
const inputRefs = ref<(HTMLInputElement | null)[]>([])
const hiddenOtpInputRef = ref<HTMLInputElement | null>(null)

const titleId = `step-up-title-${useId()}`
const rootRef = ref<HTMLElement | null>(null)
const panelRef = ref<HTMLElement | null>(null)

watch(
  () => props.controller.visible.value,
  (open) => {
    if (open) resetInputs()
  }
)

// The dialog is often asked for from inside another dialog: it is the top modal layer of the overlay stack, takes
// focus on its first cell and gives it back to the layer below when it closes; Escape cancels.
const layer = useOverlayLayer(() => props.controller.visible.value, {
  root: rootRef,
  panel: panelRef,
  floor: 60,
  initialFocus: () => inputRefs.value[0],
  onEscape: () => handleCancel()
})

// Auto-submit once 6 digits are entered.
watch(
  () => code.value.join(''),
  (newCode) => {
    if (newCode.length === 6 && !verifying.value) {
      submit(newCode)
    }
  }
)

async function submit(otp: string) {
  verifying.value = true
  try {
    await totpAPI.stepUp(otp)
    verifying.value = false
    resetInputs()
    props.controller.onVerified()
  } catch (err: any) {
    verifying.value = false
    errorText.value = err?.message || t('stepUp.verifyFailed')
    resetInputs()
    nextTick(() => inputRefs.value[0]?.focus())
  }
}

function resetInputs() {
  code.value = ['', '', '', '', '', '']
  inputRefs.value.forEach((input) => {
    if (input) input.value = ''
  })
  if (hiddenOtpInputRef.value) hiddenOtpInputRef.value.value = ''
}

function handleCancel() {
  if (verifying.value) return
  props.controller.onCancel()
}

const setInputRef = (el: any, index: number) => {
  inputRefs.value[index] = el as HTMLInputElement | null
}

const handleCodeInput = (event: Event, index: number) => {
  const input = event.target as HTMLInputElement
  const value = input.value.replace(/[^0-9]/g, '')
  code.value[index] = value
  if (value) errorText.value = ''
  if (value && index < 5) {
    nextTick(() => inputRefs.value[index + 1]?.focus())
  }
}

const handleHiddenOtpInput = (event: Event) => {
  const input = event.target as HTMLInputElement
  const digits = input.value.replace(/[^0-9]/g, '').slice(0, 6).split('')
  for (let i = 0; i < 6; i++) {
    code.value[i] = digits[i] || ''
    if (inputRefs.value[i]) inputRefs.value[i]!.value = digits[i] || ''
  }
}

const handleKeydown = (event: KeyboardEvent, index: number) => {
  if (event.key === 'Backspace') {
    const input = event.target as HTMLInputElement
    if (!input.value && index > 0) {
      event.preventDefault()
      inputRefs.value[index - 1]?.focus()
    }
  }
}

const handlePaste = (event: ClipboardEvent) => {
  event.preventDefault()
  const pastedData = event.clipboardData?.getData('text') || ''
  const digits = pastedData.replace(/[^0-9]/g, '').slice(0, 6).split('')
  for (let i = 0; i < 6; i++) {
    code.value[i] = digits[i] || ''
    if (inputRefs.value[i]) inputRefs.value[i]!.value = digits[i] || ''
  }
  const focusIndex = Math.min(digits.length, 5)
  nextTick(() => inputRefs.value[focusIndex]?.focus())
}
</script>
