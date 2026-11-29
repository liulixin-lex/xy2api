<template>
  <!-- A section of the profile desk: the switch; when on, the threshold and the notification emails. -->
  <SettingsSection :title="t('profile.balanceNotify.title')" :hint="t('profile.balanceNotify.description')" data-testid="profile-balance-notify">
    <SettingsRow :label="t('profile.balanceNotify.enabled')" control="switch">
      <UiSwitch
        :model-value="notifyEnabled"
        :aria-label="t('profile.balanceNotify.enabled')"
        data-testid="balance-notify-toggle"
        @update:model-value="onToggle"
      />
    </SettingsRow>

    <template v-if="notifyEnabled">
      <SettingsRow :label="t('profile.balanceNotify.threshold')" :hint="t('profile.balanceNotify.thresholdHint')" label-for="balance-notify-threshold">
        <div class="pf-field">
          <div class="set-inputgroup pf-money">
            <span class="set-inputgroup__affix">$</span>
            <input
              id="balance-notify-threshold"
              v-model.number="customThreshold"
              type="number"
              min="0"
              step="0.01"
              class="set-inputgroup__input"
              :placeholder="systemDefaultThreshold > 0 ? `${t('profile.balanceNotify.systemDefault')} $${systemDefaultThreshold}` : t('profile.balanceNotify.thresholdPlaceholder')"
            />
          </div>
          <button
            type="button"
            :disabled="savingThreshold"
            class="btn btn-secondary"
            @click="handleThresholdUpdate"
          >
            {{ savingThreshold ? t('common.saving') : t('common.save') }}
          </button>
        </div>
      </SettingsRow>

      <SettingsRow :label="t('profile.balanceNotify.extraEmails')" :hint="t('profile.balanceNotify.extraEmailsHint')" stack>
        <ul v-if="emailEntries.length || pendingEmails.length" class="pf-list">
          <!-- Saved emails: the switch, the address, verified or the inline verify, remove -->
          <li v-for="(entry, idx) in emailEntries" :key="`saved-${idx}`" class="pf-item" data-testid="balance-notify-email">
            <div class="pf-item__main pf-item__main--row">
              <UiSwitch
                size="sm"
                :model-value="!entry.disabled"
                :aria-label="entry.email"
                @update:model-value="handleEmailToggle(entry)"
              />
              <span class="pf-item__p">{{ entry.email }}</span>
              <span v-if="entry.verified" class="pf-state is-quiet"><StatusDot tone="ok" />{{ t('profile.balanceNotify.verified') }}</span>
              <span v-else class="pf-state"><StatusDot tone="back" />{{ t('profile.balanceNotify.unverified') }}</span>
            </div>
            <div class="pf-item__acts">
              <template v-if="!entry.verified">
                <template v-if="verifyingEmail === entry.email">
                  <input
                    v-model="verifyCode"
                    type="text"
                    inputmode="numeric"
                    maxlength="6"
                    class="input pf-code-in"
                    :aria-label="t('profile.balanceNotify.codePlaceholder')"
                    :placeholder="t('profile.balanceNotify.codePlaceholder')"
                  />
                  <button type="button" class="pf-op" :disabled="!verifyCode || verifyCode.length !== 6 || verifyingSaved" @click="verifySavedEmail(entry.email)">
                    {{ t('profile.balanceNotify.verify') }}
                  </button>
                  <span v-if="verifyCountdown > 0" class="pf-item__s ld-num">{{ verifyCountdown }}s</span>
                  <button v-else type="button" class="pf-op" :disabled="sendingSavedCode" @click="sendCodeForSaved(entry.email)">
                    {{ t('profile.balanceNotify.resend') }}
                  </button>
                  <button type="button" class="pf-op" @click="verifyingEmail = ''">
                    {{ t('common.cancel') }}
                  </button>
                </template>
                <button v-else type="button" class="pf-op" :disabled="sendingSavedCode" @click="sendCodeForSaved(entry.email)">
                  {{ t('profile.balanceNotify.verify') }}
                </button>
              </template>
              <button type="button" class="pf-op pf-op--danger" @click="handleRemoveEmail(entry.email)">
                {{ t('profile.balanceNotify.removeEmail') }}
              </button>
            </div>
          </li>

          <!-- Emails being added: send the code, then enter it -->
          <li v-for="(pe, idx) in pendingEmails" :key="pe.email" class="pf-item" data-testid="balance-notify-pending">
            <div class="pf-item__main pf-item__main--row">
              <span class="pf-item__p">{{ pe.email }}</span>
              <span class="pf-state"><StatusDot tone="back" />{{ t('profile.balanceNotify.unverified') }}</span>
            </div>
            <div v-if="!pe.codeSent" class="pf-item__acts">
              <button type="button" class="pf-op" :disabled="pe.sending" @click="sendCodeFor(idx)">
                {{ t('profile.balanceNotify.sendCode') }}
              </button>
              <button type="button" class="pf-op pf-op--danger" @click="pendingEmails.splice(idx, 1)">
                {{ t('profile.balanceNotify.removeEmail') }}
              </button>
            </div>
            <div v-else class="pf-item__acts">
              <input
                v-model="pe.code"
                type="text"
                inputmode="numeric"
                maxlength="6"
                class="input pf-code-in"
                :aria-label="t('profile.balanceNotify.codePlaceholder')"
                :placeholder="t('profile.balanceNotify.codePlaceholder')"
              />
              <button type="button" class="pf-op" :disabled="!pe.code || pe.code.length !== 6 || pe.verifying" @click="verifyPending(idx)">
                {{ t('profile.balanceNotify.verify') }}
              </button>
              <span v-if="pe.countdown > 0" class="pf-item__s ld-num">{{ pe.countdown }}s</span>
              <button v-else type="button" class="pf-op" :disabled="pe.sending" @click="sendCodeFor(idx)">
                {{ t('profile.balanceNotify.resend') }}
              </button>
            </div>
          </li>
        </ul>

        <!-- Add another (hidden at the limit) -->
        <div v-if="canAddMore" class="pf-field">
          <input
            v-model="newEmail"
            type="email"
            class="input"
            :aria-label="t('profile.balanceNotify.emailPlaceholder')"
            :placeholder="t('profile.balanceNotify.emailPlaceholder')"
            @keyup.enter="addPendingEmail"
          />
          <button
            type="button"
            :disabled="!newEmail"
            class="btn btn-secondary"
            @click="addPendingEmail"
          >
            {{ t('common.add') }}
          </button>
        </div>
        <p v-else class="pf-note">
          {{ t('profile.balanceNotify.maxEmailsReached') }}
        </p>
      </SettingsRow>
    </template>
  </SettingsSection>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useAppStore } from '@/stores/app'
import { userAPI } from '@/api'
import { extractApiErrorMessage } from '@/utils/apiError'
import type { NotifyEmailEntry } from '@/types'
import StatusDot from '@/components/common/StatusDot.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import SettingsSection from '@/views/admin/settings/desk/SettingsSection.vue'
import SettingsRow from '@/views/admin/settings/desk/SettingsRow.vue'
import './profileDesk.css'

const maxTotalEmails = 3

interface PendingEmail {
  email: string
  codeSent: boolean
  code: string
  sending: boolean
  verifying: boolean
  countdown: number
  timer: ReturnType<typeof setInterval> | null
}

const props = defineProps<{
  enabled: boolean
  threshold: number | null
  extraEmails: NotifyEmailEntry[]
  systemDefaultThreshold: number
  userEmail: string
}>()

const { t } = useI18n()
const authStore = useAuthStore()
const appStore = useAppStore()

const notifyEnabled = ref(props.enabled)
const customThreshold = ref<number | null>(props.threshold)
const emailEntries = ref<NotifyEmailEntry[]>([...props.extraEmails])
const pendingEmails = ref<PendingEmail[]>([])
const newEmail = ref('')
const savingThreshold = ref(false)

// State for verifying saved unverified emails
const verifyingEmail = ref('')
const verifyCode = ref('')
const verifyingSaved = ref(false)
const sendingSavedCode = ref(false)
const verifyCountdown = ref(0)
let verifyTimer: ReturnType<typeof setInterval> | null = null
let disposed = false

const canAddMore = computed(() => {
  return emailEntries.value.length + pendingEmails.value.length < maxTotalEmails
})

watch(() => props.enabled, (val) => { notifyEnabled.value = val })
watch(() => props.threshold, (val) => { customThreshold.value = val })
watch(() => props.extraEmails, (val) => { emailEntries.value = [...val] })

// When list is empty on mount, pre-fill the add input with user's email
onMounted(() => {
  if (emailEntries.value.length === 0 && props.userEmail) {
    newEmail.value = props.userEmail
  }
})

onUnmounted(() => {
  disposed = true
  for (const pe of pendingEmails.value) {
    if (pe.timer) clearInterval(pe.timer)
  }
  if (verifyTimer) clearInterval(verifyTimer)
})

function onToggle(value: boolean) {
  notifyEnabled.value = value
  void handleToggle()
}

const handleToggle = async () => {
  try {
    const updated = await userAPI.updateProfile({ balance_notify_enabled: notifyEnabled.value })
    authStore.user = updated
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
    notifyEnabled.value = !notifyEnabled.value
  }
}

const handleThresholdUpdate = async () => {
  savingThreshold.value = true
  try {
    const threshold = customThreshold.value && customThreshold.value > 0 ? customThreshold.value : 0
    const updated = await userAPI.updateProfile({ balance_notify_threshold: threshold })
    authStore.user = updated
    appStore.showSuccess(t('common.saved'))
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
  } finally {
    savingThreshold.value = false
  }
}

async function handleEmailToggle(entry: NotifyEmailEntry) {
  const newDisabled = !entry.disabled
  try {
    const updated = await userAPI.toggleNotifyEmail(entry.email, newDisabled)
    authStore.user = updated
    emailEntries.value = [...updated.balance_notify_extra_emails]
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
  }
}

function addPendingEmail() {
  const email = newEmail.value.trim()
  if (!email) return
  // Check duplicates
  const isDuplicate = emailEntries.value.some(e => e.email.toLowerCase() === email.toLowerCase())
    || pendingEmails.value.some(p => p.email.toLowerCase() === email.toLowerCase())
  if (isDuplicate) {
    appStore.showError(t('profile.balanceNotify.emailDuplicate'))
    return
  }
  pendingEmails.value.push({ email, codeSent: false, code: '', sending: false, verifying: false, countdown: 0, timer: null })
  newEmail.value = ''
}

async function sendCodeFor(idx: number) {
  const pe = pendingEmails.value[idx]
  if (!pe) return
  pe.sending = true
  try {
    await userAPI.sendNotifyEmailCode(pe.email)
    if (disposed || !pendingEmails.value.includes(pe)) return
    pe.codeSent = true
    pe.countdown = 60
    pe.timer = setInterval(() => {
      pe.countdown--
      if (pe.countdown <= 0 && pe.timer) {
        clearInterval(pe.timer)
        pe.timer = null
      }
    }, 1000)
    appStore.showSuccess(t('profile.balanceNotify.codeSent'))
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
  } finally {
    pe.sending = false
  }
}

async function verifyPending(idx: number) {
  const pe = pendingEmails.value[idx]
  if (!pe || !pe.code || pe.code.length !== 6) return
  pe.verifying = true
  try {
    await userAPI.verifyNotifyEmail(pe.email, pe.code)
    if (pe.timer) clearInterval(pe.timer)
    pendingEmails.value = pendingEmails.value.filter(entry => entry !== pe)
    appStore.showSuccess(t('profile.balanceNotify.verifySuccess'))
    const updated = await userAPI.getProfile()
    authStore.user = updated
    emailEntries.value = [...updated.balance_notify_extra_emails]
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
  } finally {
    pe.verifying = false
  }
}

const handleRemoveEmail = async (email: string) => {
  try {
    await userAPI.removeNotifyEmail(email)
    appStore.showSuccess(t('profile.balanceNotify.removeSuccess'))
    const updated = await userAPI.getProfile()
    authStore.user = updated
    emailEntries.value = [...updated.balance_notify_extra_emails]
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
  }
}

// Verify saved unverified emails
async function sendCodeForSaved(email: string) {
  sendingSavedCode.value = true
  try {
    await userAPI.sendNotifyEmailCode(email)
    if (disposed) return
    verifyingEmail.value = email
    verifyCode.value = ''
    verifyCountdown.value = 60
    if (verifyTimer) clearInterval(verifyTimer)
    verifyTimer = setInterval(() => {
      verifyCountdown.value--
      if (verifyCountdown.value <= 0 && verifyTimer) {
        clearInterval(verifyTimer)
        verifyTimer = null
      }
    }, 1000)
    appStore.showSuccess(t('profile.balanceNotify.codeSent'))
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
  } finally {
    sendingSavedCode.value = false
  }
}

async function verifySavedEmail(email: string) {
  if (!verifyCode.value || verifyCode.value.length !== 6) return
  verifyingSaved.value = true
  try {
    await userAPI.verifyNotifyEmail(email, verifyCode.value)
    verifyingEmail.value = ''
    verifyCode.value = ''
    if (verifyTimer) { clearInterval(verifyTimer); verifyTimer = null }
    appStore.showSuccess(t('profile.balanceNotify.verifySuccess'))
    const updated = await userAPI.getProfile()
    authStore.user = updated
    emailEntries.value = [...updated.balance_notify_extra_emails]
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
  } finally {
    verifyingSaved.value = false
  }
}
</script>
