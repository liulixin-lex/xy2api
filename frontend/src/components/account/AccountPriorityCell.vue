<template>
  <!-- Round 18 (G3): the figure at the right end, where the right-aligned column's header ends; the − and + before it
       (until round 18 the figure sat between them, 33px left of the header's edge). -->
  <div
    class="group/priority inline-flex h-7 items-center rounded-lg border transition-colors duration-150"
    :class="[
      editing || dirty
        ? 'border-primary-300 bg-primary-50/70 dark:border-primary-700 dark:bg-primary-900/20'
        : 'border-transparent hover:border-gray-200 hover:bg-gray-50 dark:hover:border-dark-600 dark:hover:bg-dark-700/60'
    ]"
    data-testid="account-priority-cell"
  >
    <button
      type="button"
      class="order-1 flex h-full w-6 items-center justify-center rounded-l-lg text-gray-500 opacity-0 transition hover:bg-gray-200/70 hover:text-primary-600 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:text-gray-300 disabled:hover:bg-transparent disabled:hover:text-gray-300 dark:disabled:text-dark-600 dark:disabled:hover:text-dark-600 group-hover/priority:opacity-100 group-focus-within/priority:opacity-100 dark:text-gray-400 dark:hover:bg-dark-600 dark:hover:text-primary-400 [@media(hover:none)]:opacity-100"
      :class="{ '!opacity-100': editing || dirty }"
      :disabled="disabled || saving || draft <= MIN_PRIORITY"
      :title="t('admin.accounts.priorityQuick.raise')"
      :aria-label="t('admin.accounts.priorityQuick.raise')"
      data-testid="account-priority-decrement"
      @click="step(-1)"
    >
      <svg class="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round">
        <path d="M2.5 6h7" />
      </svg>
    </button>

    <input
      v-if="editing"
      ref="inputRef"
      v-model="inputValue"
      type="text"
      :disabled="disabled"
      inputmode="numeric"
      class="order-3 h-full w-10 border-0 bg-transparent p-0 pr-0.5 text-right font-mono text-sm tabular-nums text-gray-900 focus:outline-none focus:ring-0 dark:text-fg-primary"
      :aria-label="t('admin.accounts.columns.priority')"
      data-testid="account-priority-input"
      @keydown.enter.prevent="commitInput"
      @keydown.esc.prevent="cancelInput"
      @keydown.up.prevent="nudgeInput(1)"
      @keydown.down.prevent="nudgeInput(-1)"
      @blur="commitInput"
    />
    <button
      v-else
      type="button"
      class="relative order-3 flex h-full min-w-10 items-center justify-end rounded-r-lg py-0 pl-1 pr-0.5 font-mono text-sm tabular-nums transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
      :class="dirty ? 'font-semibold text-primary-600 dark:text-primary-400' : 'text-gray-700 hover:text-gray-900 dark:text-gray-300 dark:hover:text-fg-primary'"
      :disabled="disabled || saving"
      :title="t('admin.accounts.priorityQuick.editHint')"
      data-testid="account-priority-value"
      @click="startEditing"
    >
      {{ draft }}
      <span
        v-if="saving"
        class="absolute -right-0.5 top-1 h-1.5 w-1.5 animate-pulse rounded-full bg-primary-500"
        data-testid="account-priority-saving"
      />
    </button>

    <button
      type="button"
      class="order-2 flex h-full w-6 items-center justify-center text-gray-500 opacity-0 transition hover:bg-gray-200/70 hover:text-primary-600 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:text-gray-300 disabled:hover:bg-transparent disabled:hover:text-gray-300 dark:disabled:text-dark-600 dark:disabled:hover:text-dark-600 group-hover/priority:opacity-100 group-focus-within/priority:opacity-100 dark:text-gray-400 dark:hover:bg-dark-600 dark:hover:text-primary-400 [@media(hover:none)]:opacity-100"
      :class="{ '!opacity-100': editing || dirty }"
      :disabled="disabled || saving || draft >= MAX_PRIORITY"
      :title="t('admin.accounts.priorityQuick.lower')"
      :aria-label="t('admin.accounts.priorityQuick.lower')"
      data-testid="account-priority-increment"
      @click="step(1)"
    >
      <svg class="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round">
        <path d="M2.5 6h7M6 2.5v7" />
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { update as updateAccount } from '@/api/admin/accounts'
import { extractApiErrorMessage } from '@/utils/apiError'
import type { Account } from '@/types'

const MIN_PRIORITY = 1
const MAX_PRIORITY = 9999
// 连续点击时合并为一次保存，避免每次 +/- 都打一次接口
const SAVE_DEBOUNCE_MS = 450

const props = defineProps<{
  account: Account
  /** Saves the new priority (the accounts page edits it through the live table); by default the account is updated. */
  save?: (priority: number) => Promise<Account | void>
  /** 当前值；不传时为账号的默认优先级（分组优先级列传该分组的有效值） */
  value?: number
  /** 只读：按钮与输入框都不可用 */
  disabled?: boolean
}>()
const emit = defineEmits<{
  (e: 'updated', account: Account): void
  (e: 'error', message: string): void
}>()

const { t } = useI18n()

/** The value the cell edits from: `value` when given, else the account's default priority. */
const current = computed(() => props.value ?? props.account.priority)
const draft = ref(current.value)
const saving = ref(false)
const editing = ref(false)
const inputValue = ref('')
const inputRef = ref<HTMLInputElement | null>(null)
let saveTimer: ReturnType<typeof setTimeout> | null = null

const dirty = computed(() => draft.value !== current.value)

watch(
  current,
  (next) => {
    if (!saving.value && !saveTimer && !editing.value) draft.value = next
  }
)

const clamp = (value: number) => Math.min(MAX_PRIORITY, Math.max(MIN_PRIORITY, Math.round(value)))

const clearTimer = () => {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
}

/** The save on its way, if any: cancelPending's caller waits for it before writing the same value again. */
let inflight: Promise<void> | null = null

const saveNow = () => {
  clearTimer()
  const target = draft.value
  if (target === current.value) return Promise.resolve()
  const run = send(target).finally(() => {
    if (inflight === run) inflight = null
  })
  inflight = run
  return run
}

const send = async (target: number) => {
  saving.value = true
  try {
    const updated = props.save ? await props.save(target) : await updateAccount(props.account.id, { priority: target })
    if (updated) emit('updated', updated)
  } catch (error) {
    draft.value = current.value
    emit('error', extractApiErrorMessage(error, t('admin.accounts.priorityQuick.failed')))
  } finally {
    saving.value = false
  }
}

const scheduleSave = () => {
  clearTimer()
  saveTimer = setTimeout(() => void saveNow(), SAVE_DEBOUNCE_MS)
}

const step = (delta: number) => {
  if (props.disabled || saving.value) return
  const next = clamp(draft.value + delta)
  if (next === draft.value) return
  draft.value = next
  scheduleSave()
}

const startEditing = async () => {
  if (props.disabled || saving.value) return
  clearTimer()
  inputValue.value = String(draft.value)
  editing.value = true
  await nextTick()
  inputRef.value?.focus()
  inputRef.value?.select()
}

const nudgeInput = (delta: number) => {
  const typed = Number.parseInt(inputValue.value, 10)
  inputValue.value = String(clamp((Number.isFinite(typed) ? typed : draft.value) + delta))
}

const commitInput = () => {
  if (!editing.value) return
  editing.value = false
  const parsed = Number.parseInt(inputValue.value.trim(), 10)
  if (Number.isFinite(parsed)) draft.value = clamp(parsed)
  void saveNow()
}

const cancelInput = () => {
  editing.value = false
  if (!saving.value) draft.value = current.value
}

/**
 * Drops the change not sent yet (the debounce timer, an open input) and shows the current value again; a save already
 * on its way is left to finish, and the returned promise waits for it (so a following write of the same value, the
 * group cell's "restore inheritance", reaches the server after it). Never rejects.
 */
const cancelPending = (): Promise<void> => {
  clearTimer()
  editing.value = false
  if (!saving.value) draft.value = current.value
  return inflight ?? Promise.resolve()
}

defineExpose({ cancelPending })

onBeforeUnmount(() => {
  // 卸载前把还没发出的改动落库，避免翻页/刷新时丢失
  if (saveTimer) void saveNow()
})
</script>
