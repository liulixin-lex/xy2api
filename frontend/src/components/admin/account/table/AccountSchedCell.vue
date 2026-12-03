<template>
  <div class="sched" data-test="account-sched">
    <AccountSwitch :checked="account.schedulable" :label="label" :disabled="disabled" :busy="busy" tone="sched" @toggle="emit('toggle', $event)" />
    <button
      v-if="showPriority"
      ref="priorityRef"
      type="button"
      class="sched__pri num"
      :class="{ 'is-open': open }"
      :disabled="!canEditPriority"
      :aria-label="`${t('admin.accounts.columns.priority')} ${account.priority ?? '—'}`"
      aria-haspopup="dialog"
      :aria-expanded="open ? 'true' : 'false'"
      data-test="sched-priority"
      @click.stop="toggle"
    >{{ t('admin.accountsDesk.drawer.head.priority', { n: account.priority ?? '—' }) }}</button>
    <UiPopover v-if="showPriority && popMounted" :open="open" :anchor="priorityRef" placement="bottom-start" padded :aria-label="t('admin.accounts.columns.priority')" @update:open="open = $event">
      <div class="sched__pop">
        <span class="sched__k">{{ t('admin.accounts.columns.priority') }}</span>
        <AccountPriorityCell :account="account" :save="save" @error="emit('error', $event)" />
      </div>
    </UiPopover>
  </div>
</template>

<script setup lang="ts">
/**
 * The scheduling column (prototype): the switch, with the priority under it ("优先级 30"). The priority is edited in
 * place: a click opens the quick editor (AccountPriorityCell: − / + or a typed value, saved on its own) beside it.
 * With the priority column shown beside it, the switch is alone (round 10: a value in one place per row).
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AccountPriorityCell from '@/components/account/AccountPriorityCell.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import type { Account } from '@/types'
import AccountSwitch from './AccountSwitch.vue'

const props = withDefaults(defineProps<{
  account: Account
  /** The priority under the switch; off while the priority column shows it. */
  showPriority?: boolean
  disabled?: boolean
  busy?: boolean
  /** Saves a new priority (the page's optimistic edit) */
  save: (priority: number) => Promise<void>
}>(), { showPriority: true })
const emit = defineEmits<{ toggle: [next: boolean]; error: [message: string] }>()
const { t } = useI18n()

const priorityRef = ref<HTMLElement | null>(null)
const open = ref(false)
/** The editor's popover is created on first use: a page of rows keeps no idle popover per row. */
const popMounted = ref(false)
const toggle = () => {
  popMounted.value = true
  open.value = !open.value
}
const label = computed(() => `${t('admin.accounts.columns.schedulable')} · ${props.account.name}`)
const canEditPriority = computed(() => !props.disabled)
</script>

<style scoped>
.sched {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
}
.sched__pri {
  position: relative;
  margin: -2px -4px;
  padding: 2px 4px;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  line-height: 14px;
  white-space: nowrap;
  cursor: pointer;
}
.sched__pri::after {
  content: '';
  position: absolute;
  inset: -6px -2px;
}
.sched__pri:disabled {
  cursor: default;
}
@media (hover: hover) {
  .sched__pri:not(:disabled):hover,
  .sched__pri.is-open {
    background: var(--surface-hover);
    color: var(--ink-1);
  }
}
.sched__pri:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.sched__pop {
  display: flex;
  align-items: center;
  gap: 12px;
}
.sched__k {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
</style>
