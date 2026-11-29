<template>
  <BaseDialog
    :show="show"
    :title="t('admin.affiliates.withdraw.title')"
    width="normal"
    @close="handleClose"
  >
    <form class="fd space-y-5" novalidate @submit.prevent="submit">
      <div class="fd-row" data-field="user">
        <label class="input-label" for="aff-withdraw-user">{{ t('admin.affiliates.withdraw.user') }}</label>
        <div v-if="selectedUser" class="aff-picked" data-test="withdraw-selected-user">
          <span class="aff-picked__who">
            <span class="ld-num ld-muted">#{{ selectedUser.id }}</span>
            <span class="aff-picked__mail">{{ selectedUser.email }}</span>
            <span v-if="selectedUser.username" class="ld-muted">{{ selectedUser.username }}</span>
          </span>
          <button
            type="button"
            class="ld-op"
            v-tip="t('admin.affiliates.withdraw.changeUser')"
            :aria-label="t('admin.affiliates.withdraw.changeUser')"
            :disabled="submitting || outcomeUncertain"
            data-test="withdraw-clear-user"
            @click="clearUser"
          >
            <Icon name="x" size="sm" />
          </button>
        </div>
        <div v-else>
          <input
            id="aff-withdraw-user"
            v-model="userQuery"
            type="text"
            class="input"
            :placeholder="t('admin.affiliates.withdraw.userPlaceholder')"
            data-test="withdraw-user-search"
            @input="onUserQueryInput"
          />
          <div v-if="userResults.length > 0" class="aff-results" role="listbox">
            <button
              v-for="user in userResults"
              :key="user.id"
              type="button"
              role="option"
              aria-selected="false"
              class="aff-results__row"
              data-test="withdraw-user-option"
              @click="selectUser(user)"
            >
              <span>{{ user.email }}</span>
              <span class="ld-muted">{{ user.username }}</span>
            </button>
          </div>
          <p v-else-if="searched" class="input-hint">{{ t('admin.affiliates.withdraw.noUserFound') }}</p>
        </div>
      </div>

      <div class="fd-row" v-if="selectedUser" data-field="available">
        <label class="input-label">{{ t('admin.affiliates.withdraw.availableQuota') }}</label>
        <div>
          <p class="aff-quota">
            <span v-if="overviewLoading" class="ld-muted">{{ t('common.loading') }}</span>
            <span v-else class="ld-num" data-test="withdraw-available-quota">${{ formatPreciseAmount(availableQuota) }}</span>
          </p>
          <p class="input-hint">{{ t('admin.affiliates.withdraw.frozenHint') }}</p>
        </div>
      </div>

      <div class="fd-row" data-field="amount">
        <label class="input-label" for="aff-withdraw-amount">{{ t('admin.affiliates.withdraw.amount') }}</label>
        <div>
          <div class="flex gap-2">
            <input
              id="aff-withdraw-amount"
              v-model="amount"
              type="number"
              min="0"
              step="any"
              inputmode="decimal"
              class="input fd-num"
              :disabled="!selectedUser || overviewLoading || submitting || outcomeUncertain"
              data-test="withdraw-amount"
            />
            <button
              type="button"
              class="btn btn--secondary shrink-0"
              :disabled="!selectedUser || overviewLoading || submitting || outcomeUncertain || availableQuota <= 0"
              data-test="withdraw-fill-all"
              @click="fillAll"
            >
              {{ t('admin.affiliates.withdraw.fillAll') }}
            </button>
          </div>
          <FormIssueText v-if="amountError" field="amount" :text="amountError" data-test="withdraw-amount-error" />
          <p v-else class="input-hint">{{ t('admin.affiliates.withdraw.amountHint') }}</p>
        </div>
      </div>

      <p v-if="outcomeUncertain" class="aff-note" role="status" data-test="withdraw-uncertain-hint">
        <StatusDot tone="info" />
        <span>{{ t('admin.affiliates.withdraw.uncertainHint') }}</span>
      </p>
      <p class="aff-note">
        <StatusDot tone="back" />
        <span>{{ t('admin.affiliates.withdraw.warning') }}</span>
      </p>
    </form>

    <template #footer>
      <div class="fd-foot">
        <button type="button" class="btn btn--secondary" :disabled="submitting" @click="handleClose">
          {{ t('common.cancel') }}
        </button>
        <button
          type="button"
          class="btn btn--primary"
          :disabled="!canSubmit"
          data-test="withdraw-submit"
          @click="submit"
        >
          {{ submitting ? t('admin.affiliates.withdraw.submitting') : t('admin.affiliates.withdraw.submit') }}
        </button>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '@/components/common/BaseDialog.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import FormIssueText from '@/components/desk/list/FormIssueText.vue'
import { vTip } from '@/utils/tip'
import '@/components/desk/list/listDesk.css'
import '@/components/desk/list/formDialog.css'
import '@/components/admin/commerceDesk/commerceDesk.css'
import { useAppStore } from '@/stores/app'
import { affiliatesAPI, type AffiliateWithdrawResult, type SimpleUser } from '@/api/admin/affiliates'
import { extractApiErrorCode, extractI18nErrorMessage } from '@/utils/apiError'
import {
  completeAffiliateWithdrawOperation,
  prepareAffiliateWithdrawOperation,
  type AffiliateWithdrawOperation,
} from './affiliateWithdrawOperation'

const props = defineProps<{
  show: boolean
}>()

const emit = defineEmits<{
  close: []
  success: [result: AffiliateWithdrawResult]
}>()

// 返利额度按 8 位小数记账，金额比较在同一精度上进行。
const LEDGER_SCALE = 1e8

const { t } = useI18n()
const appStore = useAppStore()

const userQuery = ref('')
const userResults = ref<SimpleUser[]>([])
const searched = ref(false)
const selectedUser = ref<SimpleUser | null>(null)
const availableQuota = ref(0)
const overviewLoading = ref(false)
const amount = ref<number | string>('')
const submitting = ref(false)
// 已提交、尚未拿到确定结果的登记。结果未知时锁定用户与金额，重试沿用它的幂等键。
const pendingOperation = ref<AffiliateWithdrawOperation | null>(null)
const outcomeUncertain = computed(() => pendingOperation.value?.outcomeUncertain === true)

let searchTimer: ReturnType<typeof setTimeout> | null = null
let searchSeq = 0
let overviewSeq = 0

const amountText = computed(() => String(amount.value ?? '').trim())
const parsedAmount = computed(() => (amountText.value === '' ? Number.NaN : Number(amountText.value)))

const amountError = computed(() => {
  if (outcomeUncertain.value || !selectedUser.value || overviewLoading.value || amountText.value === '') return ''
  const value = parsedAmount.value
  if (!Number.isFinite(value) || Math.round(value * LEDGER_SCALE) <= 0) {
    return t('admin.affiliates.withdraw.amountRequired')
  }
  if (Math.round(value * LEDGER_SCALE) > Math.round(availableQuota.value * LEDGER_SCALE)) {
    return t('admin.affiliates.withdraw.amountExceeds')
  }
  return ''
})

// 结果未知的登记可能已经扣减，重试不受刷新后的可提取额度约束。
const canSubmit = computed(() => {
  if (selectedUser.value === null || submitting.value) return false
  if (outcomeUncertain.value) return true
  return !overviewLoading.value && amountText.value !== '' && amountError.value === ''
})

function formatPreciseAmount(value: number): string {
  const [intPart, fraction = ''] = Number(value || 0).toFixed(8).replace(/0+$/, '').split('.')
  return `${intPart}.${fraction.padEnd(2, '0')}`
}

function showError(error: unknown) {
  appStore.showError(extractI18nErrorMessage(error, t, 'admin.affiliates.errors', t('common.error')))
}

function clearSearchTimer() {
  if (searchTimer) {
    clearTimeout(searchTimer)
    searchTimer = null
  }
}

function onUserQueryInput() {
  clearSearchTimer()
  searched.value = false
  const query = userQuery.value.trim()
  if (!query) {
    searchSeq++
    userResults.value = []
    return
  }
  searchTimer = setTimeout(() => {
    void searchUsers(query)
  }, 300)
}

async function searchUsers(query: string) {
  const seq = ++searchSeq
  try {
    const users = await affiliatesAPI.lookupUsers(query)
    if (seq !== searchSeq) return
    userResults.value = users || []
    searched.value = true
  } catch (error) {
    if (seq !== searchSeq) return
    showError(error)
  }
}

async function loadAvailableQuota(userId: number) {
  const seq = ++overviewSeq
  overviewLoading.value = true
  try {
    const overview = await affiliatesAPI.getUserOverview(userId)
    if (seq !== overviewSeq) return
    availableQuota.value = Number(overview.available_quota || 0)
  } catch (error) {
    if (seq !== overviewSeq) return
    availableQuota.value = 0
    // 从未产生过邀请返利的用户没有返利档案，概览接口返回 USER_NOT_FOUND，可提取额度即为 0。
    if (extractApiErrorCode(error) === 'USER_NOT_FOUND') return
    if (!outcomeUncertain.value) selectedUser.value = null
    showError(error)
  } finally {
    if (seq === overviewSeq) overviewLoading.value = false
  }
}

function selectUser(user: SimpleUser) {
  clearSearchTimer()
  searchSeq++
  selectedUser.value = user
  userQuery.value = ''
  userResults.value = []
  searched.value = false
  availableQuota.value = 0
  amount.value = ''
  void loadAvailableQuota(user.id)
}

function clearUser() {
  overviewSeq++
  selectedUser.value = null
  availableQuota.value = 0
  overviewLoading.value = false
  amount.value = ''
}

function fillAll() {
  amount.value = Math.round(availableQuota.value * LEDGER_SCALE) / LEDGER_SCALE
}

function resetForm() {
  clearSearchTimer()
  searchSeq++
  overviewSeq++
  userQuery.value = ''
  userResults.value = []
  searched.value = false
  selectedUser.value = null
  availableQuota.value = 0
  overviewLoading.value = false
  amount.value = ''
  submitting.value = false
  pendingOperation.value = null
}

function handleClose() {
  if (submitting.value) return
  emit('close')
}

async function submit() {
  const user = selectedUser.value
  if (!user || !canSubmit.value) return
  if (!pendingOperation.value) {
    pendingOperation.value = prepareAffiliateWithdrawOperation(user.id, parsedAmount.value)
  }
  const operation = pendingOperation.value
  submitting.value = true
  try {
    const { result, replayed } = await affiliatesAPI.withdrawUserQuota(
      operation.userId,
      { amount: operation.amount },
      operation.key,
    )
    completeAffiliateWithdrawOperation(operation)
    pendingOperation.value = null
    appStore.showSuccess(
      t(replayed ? 'admin.affiliates.withdraw.replayed' : 'admin.affiliates.withdraw.success', {
        amount: `$${formatPreciseAmount(result.amount)}`,
        remaining: `$${formatPreciseAmount(result.available_quota_after)}`,
      }),
    )
    emit('success', result)
  } catch (error) {
    showError(error)
    // 网络错误、超时、5xx 与 408/409 时服务端可能已经登记：保留这笔登记，
    // 重试沿用同一请求与幂等键，直到拿到确定结果。
    const status = (error as { status?: number } | null)?.status
    if (!operation.outcomeUncertain && status && status >= 400 && status < 500 && status !== 408 && status !== 409) {
      completeAffiliateWithdrawOperation(operation)
      pendingOperation.value = null
    } else {
      operation.outcomeUncertain = true
    }
    void loadAvailableQuota(operation.userId)
  } finally {
    submitting.value = false
  }
}

watch(
  () => props.show,
  (show) => {
    if (show) resetForm()
  },
  { immediate: true },
)

onBeforeUnmount(clearSearchTimer)
</script>

<style scoped>
/* The chosen user: one framed line, the e-mail whole (it wraps at any point), the change button at its end. */
.aff-picked {
  display: flex;
  min-height: 40px;
  align-items: center;
  gap: 8px;
  padding: 4px 4px 4px 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-ctl);
  background: var(--surface-raised);
  font-size: var(--fs-small);
}
.aff-picked__who {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 8px;
}
.aff-picked__mail {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
  overflow-wrap: anywhere;
}
/* The search's results: a framed list under the field, 40px rows. */
.aff-results {
  max-height: 200px;
  margin-top: 4px;
  overflow-y: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-ctl);
}
.aff-results__row {
  display: flex;
  width: 100%;
  min-height: 40px;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 8px;
  padding: 6px 12px;
  border: 0;
  background: transparent;
  color: var(--ink-1);
  font-size: var(--fs-small);
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.aff-results__row + .aff-results__row {
  border-top: 1px solid var(--line);
}
.aff-results__row:hover,
.aff-results__row:focus-visible {
  background: var(--surface-hover);
  outline: none;
}
.aff-quota {
  margin: 0;
  padding-top: 8px;
  color: var(--ink-1);
  font-size: var(--fs-ui);
  font-weight: var(--fw-medium);
}
/* A note that must stay in view (the warning, an unknown outcome): the status dot and one paragraph. */
.aff-note {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  color: var(--ink-2);
  font-size: var(--fs-small);
  line-height: 20px;
}
</style>
