<template>
  <!-- 分组优先级列（筛选了具体分组时）：只改账号在当前分组里的优先级。继承时显示默认优先级与「继承」标记，
       已覆盖时显示覆盖值与「恢复继承」按钮。数值在右端，与右对齐的列头对齐。 -->
  <div class="inline-flex items-center gap-1" data-testid="account-group-priority-cell" :data-overridden="overridden ? 'true' : 'false'">
    <button
      v-if="overridden"
      type="button"
      class="rounded px-1 text-xs font-medium leading-5 text-primary-600 transition-colors hover:bg-primary-50 hover:text-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:text-gray-400 disabled:hover:bg-transparent dark:text-primary-400 dark:hover:bg-primary-900/20 dark:disabled:text-dark-500"
      :disabled="disabled || resetting"
      :title="hint"
      data-testid="account-group-priority-reset"
      @click="resetToDefault"
    >
      {{ t('admin.accounts.groupPriority.reset') }}
    </button>
    <span
      v-else
      class="rounded bg-gray-100 px-1 text-xs leading-5 text-gray-500 dark:bg-dark-700 dark:text-gray-400"
      :title="hint"
      data-testid="account-group-priority-inherited"
    >
      {{ t('admin.accounts.groupPriority.inherited') }}
    </span>
    <AccountPriorityCell
      ref="cellRef"
      :account="account"
      :value="shown"
      :save="savePriority"
      :disabled="disabled || resetting"
      @error="(message: string) => emit('error', message)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AccountPriorityCell from './AccountPriorityCell.vue'
import { extractApiErrorMessage } from '@/utils/apiError'
import type { AccountGroupPriorityBody } from '@/api/admin/accounts'
import type { Account } from '@/types'

const props = defineProps<{
  /** The row: its default priority and, for the filtered group, current_group_priority(_overridden). */
  account: Account
  /**
   * Writes the account's priority in the group this cell was made for. The page binds it to (account, group) when it
   * renders the cell, so a save that lands after the filter moved on still goes to that group.
   */
  save: (body: AccountGroupPriorityBody) => Promise<void>
  /** 只读（没有管理权限） */
  disabled?: boolean
}>()
const emit = defineEmits<{
  (e: 'error', message: string): void
}>()

const { t } = useI18n()

const overridden = computed(() => props.account.current_group_priority_overridden === true)
/**
 * 已覆盖时显示覆盖值；继承时显示默认优先级（row.priority），这样在优先级列改了默认值，这里立即跟着变，不用等刷新。
 */
const shown = computed(() =>
  overridden.value && typeof props.account.current_group_priority === 'number'
    ? props.account.current_group_priority
    : props.account.priority
)
const hint = computed(() => t('admin.accounts.groupPriority.hint'))

const cellRef = ref<InstanceType<typeof AccountPriorityCell> | null>(null)
const resetting = ref(false)

/** The group's message when the server gives none (the inner cell shows the error's message). */
const failure = (error: unknown) => ({ message: extractApiErrorMessage(error, t('admin.accounts.groupPriority.failed')) })

const savePriority = async (priority: number) => {
  try {
    await props.save({ priority })
  } catch (error) {
    throw failure(error)
  }
}

const resetToDefault = async () => {
  if (props.disabled || resetting.value) return
  resetting.value = true
  try {
    // 先丢掉还没发出的修改（防抖中或输入中），并等已发出的保存落地，再恢复继承：否则迟到的保存会把覆盖值写回去。
    await cellRef.value?.cancelPending()
    await props.save({ inherit: true })
  } catch (error) {
    emit('error', failure(error).message)
  } finally {
    resetting.value = false
  }
}
</script>
