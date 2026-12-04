<template>
  <!-- A section of the profile desk: the passkeys as a list, "add" in the section head, the add form under it. -->
  <SettingsSection :title="t('profile.passkey.title')" :hint="t('profile.passkey.description')" data-testid="profile-passkey-section">
    <template v-if="enabled && supported && !showAddForm" #actions>
      <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" data-testid="passkey-add" @click="showAddForm = true">
        {{ t('profile.passkey.add') }}
      </button>
    </template>

    <p v-if="!enabled" class="set-note">{{ t('profile.passkey.featureDisabled') }}</p>
    <p v-if="enabled && !supported" class="set-note set-note--warn">{{ t('profile.passkey.unsupported') }}</p>

    <form v-if="enabled && supported && showAddForm" class="pf-sub" data-testid="passkey-add-form" @submit.prevent="addPasskey">
      <div class="pf-sub__grid">
        <label for="passkey-name">
          {{ t('profile.passkey.name') }}
          <input
            id="passkey-name"
            v-model="newName"
            class="input"
            maxlength="100"
            :placeholder="t('profile.passkey.namePlaceholder')"
            autofocus
          />
        </label>
        <label for="passkey-add-password">
          {{ t('profile.currentPassword') }}
          <input
            id="passkey-add-password"
            v-model="newPassword"
            type="password"
            autocomplete="current-password"
            class="input"
            :placeholder="t('profile.passkey.passwordPlaceholder')"
          />
        </label>
      </div>
      <div class="pf-acts pf-acts--end">
        <button type="button" class="btn btn-secondary" :disabled="busy" @click="cancelAdd">
          {{ t('common.cancel') }}
        </button>
        <button type="submit" class="btn btn-primary" :disabled="busy || newPassword.length === 0">
          {{ busy ? t('common.processing') : t('profile.passkey.continue') }}
        </button>
      </div>
    </form>

    <div v-if="loading" class="set-loading-row" role="status" :aria-label="t('common.loading')"><span class="set-spin"></span></div>
    <p v-else-if="credentials.length === 0" class="set-empty pf-empty">{{ t('profile.passkey.empty') }}</p>
    <ul v-else class="pf-list">
      <li v-for="credential in credentials" :key="credential.id" class="pf-item" data-testid="passkey-item">
        <div class="pf-item__main">
          <!-- Round 18 (G1): the name alone, then when it was made, when it was last used and whether it syncs, each under
               its own name in the same place on every passkey (the times were joined under the name). -->
          <span class="pf-item__p" data-testid="passkey-name">{{ credential.name }}</span>
          <dl class="pf-fields" data-testid="passkey-fields">
            <div class="pf-field-kv" data-field="created"><dt>{{ t('profile.passkey.createdLabel') }}</dt><dd class="ld-num">{{ formatDate(credential.created_at) }}</dd></div>
            <div class="pf-field-kv" data-field="last-used"><dt>{{ t('profile.passkey.lastUsedLabel') }}</dt><dd :class="credential.last_used_at ? 'ld-num' : 'ld-muted'">{{ credential.last_used_at ? formatDate(credential.last_used_at) : '—' }}</dd></div>
            <div class="pf-field-kv" data-field="synced"><dt>{{ t('profile.passkey.syncLabel') }}</dt><dd :class="{ 'ld-muted': !credential.backup }">{{ credential.backup ? t('profile.passkey.synced') : '—' }}</dd></div>
          </dl>
        </div>
        <div class="pf-item__acts">
          <button type="button" class="pf-op" :disabled="busy" @click="renamePasskey(credential)">
            {{ t('common.edit') }}
          </button>
          <button type="button" class="pf-op pf-op--danger" :disabled="busy" @click="deletePasskey(credential)">
            {{ t('common.delete') }}
          </button>
        </div>
      </li>
    </ul>

    <!-- 删除确认：吊销凭据需验证当前密码，防止被窃会话静默移除 Passkey -->
    <Teleport to="body">
      <div v-if="deleteTarget" ref="deleteDialogRef" class="modal-overlay" :style="{ zIndex: deleteDialogLayer.zIndex.value, outline: 'none' }" tabindex="-1" role="dialog" aria-modal="true" :aria-labelledby="deleteTitleId" @keydown.tab="deleteDialogLayer.trapTab" @click.self="closeDeleteDialog">
        <!-- The panel is a solid layer of its own; its shadow is drawn by the sibling (see BaseDialog, theme/crisp-text.css §3) -->
        <div class="modal-frame max-w-md">
          <div class="modal-shade" aria-hidden="true"></div>
          <form class="modal-content max-w-md" @submit.prevent="confirmDelete">
            <div class="modal-header">
              <h3 :id="deleteTitleId" class="modal-title">{{ t('profile.passkey.deleteTitle') }}</h3>
            </div>
            <div class="modal-body pf-dlg">
              <p class="pf-text">{{ t('profile.passkey.deleteConfirm', { name: deleteTarget.name }) }}</p>
              <label for="passkey-delete-password" class="pf-dlg__field">
                {{ t('profile.currentPassword') }}
                <input
                  id="passkey-delete-password"
                  v-model="deletePassword"
                  type="password"
                  autocomplete="current-password"
                  class="input"
                  :placeholder="t('profile.passkey.passwordPlaceholder')"
                  autofocus
                />
              </label>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" :disabled="busy" @click="closeDeleteDialog">
                {{ t('common.cancel') }}
              </button>
              <button type="submit" class="btn btn-danger" :disabled="busy || deletePassword.length === 0">
                {{ busy ? t('common.processing') : t('common.delete') }}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Teleport>
  </SettingsSection>
</template>

<script setup lang="ts">
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { ref, watch, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { passkeyAPI, type PasskeyCredentialSummary } from '@/api'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import '@/components/desk/list/listDesk.css'
import './profileDesk.css'
import { useAppStore } from '@/stores/app'

const props = defineProps<{ enabled: boolean }>()

const { t } = useI18n()
const appStore = useAppStore()
const supported = passkeyAPI.isSupported()
const loading = ref(false)
const busy = ref(false)
const showAddForm = ref(false)
const newName = ref('')
const newPassword = ref('')
const deleteTarget = ref<PasskeyCredentialSummary | null>(null)
// The delete confirmation is a modal layer of the overlay stack, teleported out of #app (design spec 0.2).
const deleteDialogRef = ref<HTMLElement | null>(null)
const deleteTitleId = `passkey-delete-title-${useId()}`
const deleteDialogLayer = useOverlayLayer(() => !!deleteTarget.value, { root: deleteDialogRef, floor: 50, initialFocus: () => deleteDialogRef.value?.querySelector<HTMLElement>('input, button') ?? null, onEscape: () => { if (!busy.value) closeDeleteDialog() } })
const deletePassword = ref('')
const credentials = ref<PasskeyCredentialSummary[]>([])

// apiClient 拦截器把错误规范化为 { code, reason, message }；
// 透出后端消息（如密码错误），否则回退到通用文案。
function extractErrorMessage(error: unknown, fallback: string): string {
  const message = (error as { message?: string }).message
  return typeof message === 'string' && message.length > 0 ? message : fallback
}

async function loadCredentials(): Promise<void> {
  if (!props.enabled) {
    credentials.value = []
    return
  }
  loading.value = true
  try {
    credentials.value = await passkeyAPI.list()
  } catch (error) {
    // 字符串错误码在 reason 字段（code 是数字状态码）；
    // 设置变更竞态下后端仍可能返回 PASSKEY_DISABLED，静默处理
    const reason = (error as { reason?: string }).reason
    if (reason !== 'PASSKEY_DISABLED') {
      appStore.showError(t('profile.passkey.loadFailed'))
    }
  } finally {
    loading.value = false
  }
}

async function addPasskey(): Promise<void> {
  if (newPassword.value.length === 0) return
  busy.value = true
  try {
    await passkeyAPI.register(newName.value.trim(), newPassword.value)
    appStore.showSuccess(t('profile.passkey.added'))
    cancelAdd()
    await loadCredentials()
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotAllowedError')) {
      appStore.showError(extractErrorMessage(error, t('profile.passkey.addFailed')))
    }
  } finally {
    busy.value = false
  }
}

function cancelAdd(): void {
  showAddForm.value = false
  newName.value = ''
  newPassword.value = ''
}

async function renamePasskey(credential: PasskeyCredentialSummary): Promise<void> {
  const name = window.prompt(t('profile.passkey.renamePrompt'), credential.name)?.trim()
  if (!name || name === credential.name) return
  busy.value = true
  try {
    await passkeyAPI.rename(credential.id, name)
    credential.name = name
    appStore.showSuccess(t('profile.passkey.renamed'))
  } catch {
    appStore.showError(t('profile.passkey.renameFailed'))
  } finally {
    busy.value = false
  }
}

function deletePasskey(credential: PasskeyCredentialSummary): void {
  deleteTarget.value = credential
  deletePassword.value = ''
}

function closeDeleteDialog(): void {
  deleteTarget.value = null
  deletePassword.value = ''
}

async function confirmDelete(): Promise<void> {
  const credential = deleteTarget.value
  if (!credential || deletePassword.value.length === 0) return
  busy.value = true
  try {
    await passkeyAPI.remove(credential.id, deletePassword.value)
    credentials.value = credentials.value.filter((item) => item.id !== credential.id)
    appStore.showSuccess(t('profile.passkey.deleted'))
    closeDeleteDialog()
  } catch (error) {
    // 密码错误等失败保持对话框打开，允许重试
    appStore.showError(extractErrorMessage(error, t('profile.passkey.deleteFailed')))
  } finally {
    busy.value = false
  }
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  }).format(new Date(value))
}

watch(
  () => props.enabled,
  () => {
    void loadCredentials()
  },
  { immediate: true }
)
</script>
