<template>
  <BaseDialog
    :show="show"
    :title="t(`admin.subscriptions.bulk.${currentAction}`)"
    width="normal"
    :close-on-escape="canClose"
    :show-close-button="canClose"
    @close="handleClose"
  >
    <form id="bulk-subscription-action-form" class="space-y-4" novalidate @submit.prevent="submit">
      <div>
        <p class="bsd-k">
          {{ t('admin.subscriptions.bulk.confirmTargets', { count: targets.length }) }}
        </p>
        <ul class="bsd-list">
          <li v-for="subscription in targets" :key="subscription.id" class="bsd-row">
            <div class="bsd-row__p">
              {{ subscription.email || `#${subscription.id}` }}
            </div>
            <div class="bsd-row__s">
              {{ subscription.group || t('admin.subscriptions.bulk.groupFallback', { id: subscription.groupId }) }}
              <span v-if="subscription.email" class="ml-2 tabular-nums">#{{ subscription.id }}</span>
            </div>
          </li>
        </ul>
      </div>

      <fieldset :disabled="parametersLocked" class="space-y-3 disabled:opacity-70">
        <div v-if="currentAction === 'extend'">
          <label for="bulk-subscription-days" class="input-label">
            {{ t('admin.subscriptions.form.adjustDays') }}
          </label>
          <input
            id="bulk-subscription-days"
            v-model.number="days"
            type="number"
            min="-36500"
            max="36500"
            step="1"
            class="input"
            :disabled="parametersLocked"
            :placeholder="t('admin.subscriptions.adjustDaysPlaceholder')"
            aria-describedby="bulk-subscription-days-hint"
          />
          <p id="bulk-subscription-days-hint" class="input-hint">
            {{ t('admin.subscriptions.bulk.extendHint') }}
          </p>
        </div>

        <template v-else-if="currentAction === 'reset_quota'">
          <legend class="bsd-k">
            {{ t('admin.subscriptions.bulk.resetWindows') }}
          </legend>
          <div class="flex flex-wrap gap-5">
            <label v-for="window in quotaWindows" :key="window" class="bsd-check">
              <input
                v-model="windows[window]"
                :name="window"
                type="checkbox"
                class="bsd-box"
                :disabled="parametersLocked"
              />
              {{ t(`admin.subscriptions.${window}`) }}
            </label>
          </div>
          <p class="input-hint">
            {{ t('admin.subscriptions.bulk.resetHint') }}
          </p>
        </template>

        <p v-else class="bsd-note bsd-note--warn">
          {{ t(`admin.subscriptions.bulk.${currentAction}Hint`) }}
        </p>
      </fieldset>

      <p v-if="validationError && !parametersLocked" role="alert" class="bsd-note bsd-note--err">
        {{ validationError }}
      </p>

      <div v-if="requestError" role="alert" class="bsd-note bsd-note--err space-y-1">
        <p>{{ requestError }}</p>
        <p v-if="pendingOperation">{{ t('admin.subscriptions.bulk.retryHint') }}</p>
      </div>

      <div v-if="result" aria-live="polite" class="space-y-3">
        <p class="bsd-k">
          {{ t('admin.subscriptions.bulk.result', { success: result.success_count, failed: result.failed_count }) }}
        </p>
        <ul v-if="failedResults.length" class="bsd-list">
          <li v-for="item in failedResults" :key="item.subscription_id" class="bsd-row">
            <p class="bsd-row__p">{{ failedTargetLabel(item.subscription_id) }}</p>
            <p class="bsd-row__s bsd-err">{{ item.error || t('admin.subscriptions.bulk.itemFailed') }}</p>
          </li>
        </ul>
      </div>
    </form>

    <template #footer>
      <div class="flex justify-end gap-3">
        <button type="button" class="btn btn--secondary" :disabled="!canClose" @click="handleClose">
          {{ result ? t('common.close') : t('common.cancel') }}
        </button>
        <button
          v-if="!result"
          type="submit"
          form="bulk-subscription-action-form"
          :class="['btn', currentAction === 'revoke' ? 'btn--danger' : 'btn--primary']"
          :disabled="submitting || (!pendingOperation && !!validationError)"
        >
          {{ submitting ? t('common.processing') : pendingOperation ? t('admin.subscriptions.bulk.retry') : t('admin.subscriptions.bulk.confirm') }}
        </button>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import type { SubscriptionBulkAction, SubscriptionBulkActionRequest, SubscriptionBulkActionResult } from '@/api/admin/subscriptions'
import BaseDialog from '@/components/common/BaseDialog.vue'
import type { UserSubscription } from '@/types'
import { completeBulkSubscriptionOperation, prepareBulkSubscriptionOperation, type BulkSubscriptionOperation } from './bulkSubscriptionOperation'

const props = defineProps<{
  show: boolean
  action: SubscriptionBulkAction
  subscriptions: UserSubscription[]
}>()

const emit = defineEmits<{
  close: []
  completed: [result: SubscriptionBulkActionResult]
}>()

const { t } = useI18n()
const quotaWindows = ['daily', 'weekly', 'monthly'] as const
const days = ref<number | string>(30)
const windows = reactive({ daily: true, weekly: true, monthly: true })
const submitting = ref(false)
const requestError = ref('')
const result = shallowRef<SubscriptionBulkActionResult | null>(null)
const pendingOperation = shallowRef<BulkSubscriptionOperation | null>(null)
const targets = ref<{ id: number; email?: string; group?: string; groupId: number }[]>([])
const submittedAction = ref<SubscriptionBulkAction | null>(null)

const currentAction = computed(() => submittedAction.value ?? props.action)
const parametersLocked = computed(() => submitting.value || !!pendingOperation.value || !!result.value)
const canClose = computed(() => !submitting.value)
const failedResults = computed(() => result.value?.results.filter(item => !item.success) ?? [])
const validationError = computed(() => {
  if (targets.value.length === 0) return t('admin.subscriptions.bulk.selectionRequired')
  if (targets.value.length > 100) return t('admin.subscriptions.bulk.selectionLimit')
  if (currentAction.value === 'extend') {
    const value = Number(days.value)
    if (!Number.isInteger(value) || value === 0 || Math.abs(value) > 36500) {
      return t('admin.subscriptions.bulk.invalidDays')
    }
  }
  if (currentAction.value === 'reset_quota' && !quotaWindows.some(window => windows[window])) {
    return t('admin.subscriptions.bulk.selectWindow')
  }
  return ''
})

watch(() => props.subscriptions, subscriptions => {
  if (parametersLocked.value) return
  targets.value = subscriptions.map(subscription => ({
    id: subscription.id,
    email: subscription.user?.email,
    group: subscription.group?.name,
    groupId: subscription.group_id
  }))
}, { immediate: true })

function handleClose() {
  if (canClose.value) emit('close')
}

function failedTargetLabel(id: number) {
  const target = targets.value.find(item => item.id === id)
  return target?.email ? `${target.email} · #${id}` : `#${id}`
}

async function submit() {
  if (submitting.value || result.value) return
  if (!pendingOperation.value) {
    if (validationError.value) return
    const request: SubscriptionBulkActionRequest = {
      subscription_ids: targets.value.map(subscription => subscription.id),
      action: props.action
    }
    if (request.action === 'extend') request.days = Number(days.value)
    if (request.action === 'reset_quota') Object.assign(request, { ...windows })
    pendingOperation.value = prepareBulkSubscriptionOperation(request)
    submittedAction.value = request.action
  }

  const operation = pendingOperation.value
  submitting.value = true
  requestError.value = ''
  try {
    result.value = await adminAPI.subscriptions.bulkAction(operation.request, operation.key)
    completeBulkSubscriptionOperation(operation)
    pendingOperation.value = null
    emit('completed', result.value)
  } catch (error: unknown) {
    const failure = error as { status?: number; message?: string; response?: { status?: number; data?: { message?: string } } }
    requestError.value = failure?.message || failure?.response?.data?.message || t('admin.subscriptions.bulk.requestFailed')
    const status = failure?.status ?? failure?.response?.status
    // A timeout, server error or in-progress conflict may arrive after writes.
    // Retry the frozen payload and key until a definitive result is available.
    if (!operation.outcomeUncertain && status && status >= 400 && status < 500 && status !== 408 && status !== 409) {
      completeBulkSubscriptionOperation(operation)
      pendingOperation.value = null
      submittedAction.value = null
    } else {
      operation.outcomeUncertain = true
    }
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.bsd-k {
  margin: 0 0 6px;
  color: var(--ink-1);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
}
.bsd-list {
  max-height: 192px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  border-top: 1px solid var(--line);
  list-style: none;
}
.bsd-row {
  padding: 7px 0;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-small);
}
.bsd-row p {
  margin: 0;
}
.bsd-row__p {
  color: var(--ink-1);
  overflow-wrap: anywhere;
}
.bsd-row__s {
  color: var(--ink-3);
  font-size: var(--fs-micro);
  overflow-wrap: anywhere;
}
.bsd-err {
  color: var(--err-ink);
}
.bsd-check {
  display: inline-flex;
  min-height: 32px;
  align-items: center;
  gap: 8px;
  color: var(--ink-1);
  font-size: var(--fs-small);
}
.bsd-box {
  width: 14px;
  height: 14px;
  accent-color: var(--accent);
}
/* A note in a status ink: the words only, no coloured block. */
.bsd-note {
  margin: 0;
  font-size: var(--fs-small);
  line-height: 20px;
}
.bsd-note--warn {
  color: var(--warn-ink);
}
.bsd-note--err {
  color: var(--err-ink);
}
@media (pointer: coarse) {
  .bsd-check {
    min-height: 40px;
  }
}
</style>
