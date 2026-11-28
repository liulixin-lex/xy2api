<template>
  <form class="af" novalidate data-test="drawer-edit" @submit.prevent="save(false)">
    <fieldset class="af__g">
      <legend class="af__lg">{{ t('admin.accountsDesk.drawer.edit.basics') }}</legend>
      <label class="af__row">
        <span class="af__k">{{ t('admin.accountsDesk.drawer.edit.name') }}</span>
        <input v-model="form.name" class="input af__in" :class="{ 'is-invalid': invalid === 'name' }" :aria-invalid="invalid === 'name' ? 'true' : undefined" name="name" required data-test="edit-name" />
      </label>
      <label class="af__row">
        <span class="af__k">{{ t('admin.accountsDesk.drawer.edit.notes') }}</span>
        <textarea v-model="form.notes" class="input af__in af__ta" rows="2" name="notes"></textarea>
      </label>
    </fieldset>
    <fieldset class="af__g">
      <legend class="af__lg">{{ t('admin.accountsDesk.drawer.edit.schedule') }}</legend>
      <div class="af__row">
        <span class="af__k">{{ t('admin.accountsDesk.drawer.edit.schedulable') }}</span>
        <UiSwitch v-model="form.schedulable" size="sm" :aria-label="t('admin.accountsDesk.drawer.edit.schedulable')" />
      </div>
      <label class="af__row">
        <span class="af__k">{{ t('admin.accountsDesk.drawer.edit.priority') }}</span>
        <input v-model.number="form.priority" class="input af__num num" :class="{ 'is-invalid': invalid === 'priority' }" :aria-invalid="invalid === 'priority' ? 'true' : undefined" type="number" min="0" step="1" name="priority" />
      </label>
    </fieldset>
    <fieldset class="af__g">
      <legend class="af__lg">{{ t('admin.accountsDesk.drawer.edit.groups') }}</legend>
      <div class="af__groups">
        <label v-for="group in groupChoices" :key="group.id" class="af__chk" :class="{ 'is-other': group.platform !== account.platform }">
          <input v-model="form.groupIds" type="checkbox" :value="group.id" />
          <i aria-hidden="true"></i>
          <span>{{ group.name }}</span>
        </label>
        <span v-if="!groupChoices.length" class="af__hint">{{ t('admin.accountsDesk.drawer.edit.noGroups') }}</span>
      </div>
    </fieldset>
    <fieldset class="af__g">
      <legend class="af__lg">{{ t('admin.accountsDesk.drawer.edit.capacity') }}</legend>
      <label class="af__row">
        <span class="af__k">{{ t('admin.accountsDesk.drawer.edit.concurrency') }}</span>
        <input v-model.number="form.concurrency" class="input af__num num" :class="{ 'is-invalid': invalid === 'concurrency' }" :aria-invalid="invalid === 'concurrency' ? 'true' : undefined" type="number" min="1" step="1" name="concurrency" />
      </label>
      <!-- The RPM limit is an Anthropic OAuth / setup-token setting (the full editor's quota control); empty is no limit. -->
      <label v-if="rpmApplies" class="af__row">
        <span class="af__k">{{ t('admin.accountsDesk.drawer.edit.baseRpm') }}</span>
        <input v-model.number="form.baseRpm" class="input af__num num" :class="{ 'is-invalid': invalid === 'rpm' }" :aria-invalid="invalid === 'rpm' ? 'true' : undefined" type="number" min="0" step="1" name="base_rpm" :placeholder="t('admin.accountsDesk.drawer.edit.baseRpmOff')" data-test="edit-base-rpm" />
      </label>
    </fieldset>
    <fieldset class="af__g">
      <legend class="af__lg">{{ t('admin.accountsDesk.drawer.edit.billing') }}</legend>
      <label class="af__row">
        <span class="af__k">{{ t('admin.accountsDesk.drawer.edit.rateMultiplier') }}</span>
        <input v-model.number="form.rateMultiplier" class="input af__num num" :class="{ 'is-invalid': invalid === 'rate' }" :aria-invalid="invalid === 'rate' ? 'true' : undefined" type="number" min="0" step="0.01" name="rate_multiplier" />
      </label>
    </fieldset>
    <div class="af__acts">
      <span class="af__msg" :class="msgTone ? `is-${msgTone}` : ''" aria-live="polite">{{ message }}</span>
      <button type="button" class="btn btn--ghost btn--sm" data-test="edit-full" @click="emit('full-edit')">{{ t('admin.accountsDesk.drawer.edit.full') }}</button>
      <button type="button" class="btn btn--ghost btn--sm" :disabled="saving" @click="reset">{{ t('admin.accountsDesk.drawer.edit.revert') }}</button>
      <button v-if="confirmMixed" type="button" class="btn btn--danger btn--sm" :disabled="saving" data-test="edit-confirm-mixed" @click="save(true)">{{ t('common.confirm') }}</button>
      <button v-else type="submit" class="btn btn--primary btn--sm" :disabled="saving || !canManage" data-test="edit-save">{{ t('admin.accountsDesk.drawer.edit.save') }}</button>
    </div>
  </form>
</template>

<script setup lang="ts">
/**
 * The account drawer's edit tab (prototype §抽屉 编辑, wiring doc 三·2): the main fields on the first screen in the
 * table's order: name and notes, scheduling and priority, groups, concurrency and (Anthropic OAuth / setup-token) the
 * base RPM, the account rate. Only the fields that changed are sent (PUT /admin/accounts/{id}); scheduling goes through
 * its own endpoint as the switch in the table does. The base RPM lives in the account's extra settings, which a PUT
 * replaces whole: its save reads the full account first (the table's rows are the lite ones) and changes only the RPM
 * keys there, as the full editor does. A mixed-channel conflict (409) asks once and saves again with the confirmation. Everything else, credentials
 * and the platform's own settings, is in the full editor ("完整编辑").
 */
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import { useAuthStore } from '@/stores/auth'
import type { Account, AdminGroup, UpdateAccountRequest } from '@/types'
import { eligibleGroupsFor } from '@/utils/accountGroupSelection'
import { extractApiErrorMessage } from '@/utils/apiError'
import { stampTime } from '@/components/layout/shellBar'

const props = defineProps<{ account: Account; groups: AdminGroup[]; canManage: boolean }>()
const emit = defineEmits<{ saved: [account: Account]; 'full-edit': [] }>()
const { t } = useI18n()
const authStore = useAuthStore()

const initial = () => ({
  name: props.account.name,
  notes: props.account.notes ?? '',
  schedulable: !!props.account.schedulable,
  priority: props.account.priority ?? 0,
  groupIds: [...(props.account.group_ids ?? [])],
  concurrency: props.account.concurrency ?? 1,
  baseRpm: (props.account.base_rpm ?? 0) > 0 ? (props.account.base_rpm as number) : ('' as number | ''),
  rateMultiplier: props.account.rate_multiplier ?? 1
})
const form = reactive(initial())
const saving = ref(false)
const invalid = ref<'name' | 'priority' | 'concurrency' | 'rpm' | 'rate' | null>(null)
const message = ref('')
const msgTone = ref<'ok' | 'err' | null>(null)
const confirmMixed = ref(false)

const reset = () => {
  Object.assign(form, initial())
  invalid.value = null
  message.value = ''
  msgTone.value = null
  confirmMixed.value = false
}
watch(() => props.account.id, reset)

const rpmApplies = computed(() => props.account.platform === 'anthropic' && (props.account.type === 'oauth' || props.account.type === 'setup-token'))
/** The base RPM as saved: a positive whole number, or 0 for no limit (empty input). */
const rpmOf = (value: number | '' | null | undefined) => (typeof value === 'number' && value > 0 ? value : 0)

const groupChoices = computed(() => {
  const own = new Set(props.account.group_ids ?? [])
  const eligible = eligibleGroupsFor(props.groups, props.account.platform, { mixedScheduling: props.account.extra?.mixed_scheduling === true, simpleMode: authStore.isSimpleMode })
  const ids = new Set(eligible.map((group) => group.id))
  // A group the account is in stays listed even when it is no longer eligible, so it can be taken out.
  return [...eligible, ...props.groups.filter((group) => own.has(group.id) && !ids.has(group.id))]
})

function validate(): boolean {
  invalid.value = null
  if (!form.name.trim()) invalid.value = 'name'
  else if (!Number.isInteger(form.priority) || form.priority < 0) invalid.value = 'priority'
  else if (!Number.isInteger(form.concurrency) || form.concurrency < 1) invalid.value = 'concurrency'
  else if (rpmApplies.value && form.baseRpm !== '' && (!Number.isInteger(form.baseRpm) || form.baseRpm < 0)) invalid.value = 'rpm'
  else if (!(typeof form.rateMultiplier === 'number' && form.rateMultiplier >= 0)) invalid.value = 'rate'
  if (invalid.value) {
    message.value = t('admin.accountsDesk.drawer.edit.invalid')
    msgTone.value = 'err'
    return false
  }
  return true
}

const sameIds = (a: number[], b: number[]) => a.length === b.length && [...a].sort().every((id, i) => id === [...b].sort()[i])
const isMixedChannelConflict = (error: unknown) => {
  const apiError = error as { status?: number; error?: string } | null
  return apiError?.status === 409 && apiError.error === 'mixed_channel_warning'
}

async function save(confirm = false) {
  if (!props.canManage || saving.value || !validate()) return
  const a = props.account
  const patch: UpdateAccountRequest = {}
  if (form.name.trim() !== a.name) patch.name = form.name.trim()
  if ((form.notes.trim() || null) !== (a.notes || null)) patch.notes = form.notes.trim() || null
  if (form.priority !== a.priority) patch.priority = form.priority
  if (form.concurrency !== a.concurrency) patch.concurrency = form.concurrency
  if (form.rateMultiplier !== (a.rate_multiplier ?? 1)) patch.rate_multiplier = Math.round(form.rateMultiplier * 10000) / 10000
  if (!sameIds(form.groupIds, a.group_ids ?? [])) {
    patch.group_ids = [...form.groupIds]
    if (confirm) patch.confirm_mixed_channel_risk = true
  }
  const schedulableChanged = form.schedulable !== !!a.schedulable
  const rpmChanged = rpmApplies.value && rpmOf(form.baseRpm) !== rpmOf(a.base_rpm)
  saving.value = true
  message.value = ''
  msgTone.value = null
  try {
    if (rpmChanged) {
      const full = await adminAPI.accounts.getById(a.id)
      const extra: Record<string, unknown> = { ...((full.extra as Record<string, unknown> | undefined) ?? {}) }
      const rpm = rpmOf(form.baseRpm)
      if (rpm > 0) {
        extra.base_rpm = rpm
        extra.rpm_strategy = typeof extra.rpm_strategy === 'string' && extra.rpm_strategy ? extra.rpm_strategy : 'tiered'
      } else {
        delete extra.base_rpm
        delete extra.rpm_strategy
        delete extra.rpm_sticky_buffer
      }
      patch.extra = extra
    }
    let updated: Account | null = null
    if (Object.keys(patch).length) updated = await adminAPI.accounts.update(a.id, patch)
    // The scheduling answer is the whole account as it was before the save above: only its switch is taken.
    if (schedulableChanged) {
      const answer = await adminAPI.accounts.setSchedulable(a.id, form.schedulable)
      updated = { ...(updated ?? a), schedulable: answer?.schedulable ?? form.schedulable }
    }
    confirmMixed.value = false
    if (updated) emit('saved', updated)
    message.value = t('admin.accountsDesk.drawer.edit.saved', { time: stampTime(new Date()) })
    msgTone.value = 'ok'
  } catch (error) {
    if (!confirm && isMixedChannelConflict(error)) {
      confirmMixed.value = true
      message.value = t('admin.accountsDesk.drawer.edit.mixedConfirm')
      msgTone.value = 'err'
    } else {
      message.value = extractApiErrorMessage(error, t('common.error'))
      msgTone.value = 'err'
    }
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.af {
  display: flex;
  min-height: 100%;
  flex-direction: column;
}
.af__g {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  min-width: 0;
  margin: 0;
  padding: 12px var(--cell-pad-x) 10px;
  border: 0;
  border-bottom: 1px solid var(--line);
  row-gap: 2px;
}
.af__lg {
  float: left;
  grid-column: 1;
  padding: 0;
  margin: 9px 0 0;
  color: var(--ink-1);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
}
.af__g > :not(legend) {
  grid-column: 2;
}
.af__row {
  display: grid;
  min-height: 40px;
  grid-template-columns: 80px minmax(0, 1fr);
  align-items: center;
  column-gap: 12px;
}
.af__k {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.af__in {
  width: 100%;
  max-width: 340px;
}
.af__ta {
  min-height: 56px;
  padding-top: 6px;
  resize: vertical;
}
.af__num {
  width: 120px;
  text-align: right;
}
.is-invalid {
  box-shadow: inset 0 0 0 1px var(--err);
}
.af__groups {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px 0;
}
.af__chk {
  position: relative;
  display: inline-flex;
  height: 28px;
  align-items: center;
  gap: 7px;
  padding: 0 10px 0 8px;
  border: 1px solid var(--line-strong);
  border-radius: var(--chip-radius, var(--r-ctl));
  color: var(--ink-2);
  font-size: var(--fs-small);
  cursor: pointer;
}
.af__chk input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}
.af__chk i {
  position: relative;
  width: 12px;
  height: 12px;
  flex: none;
  border: 1px solid var(--ink-4);
  border-radius: var(--r-ctl);
}
.af__chk:has(input:checked) {
  border-color: color-mix(in oklab, var(--accent) 45%, var(--line-strong));
  background: var(--accent-soft);
  color: var(--ink-1);
}
.af__chk:has(input:checked) i {
  border-color: var(--accent);
  background: var(--accent);
}
.af__chk:has(input:checked) i::after {
  content: '';
  position: absolute;
  top: 1px;
  left: 3.5px;
  width: 3px;
  height: 6px;
  border: solid var(--on-accent);
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(45deg);
}
.af__chk:has(input:focus-visible) {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.af__chk.is-other {
  color: var(--ink-3);
}
.af__hint {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.af__acts {
  position: sticky;
  bottom: -20px;
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: auto;
  padding: 12px var(--cell-pad-x) 20px;
  border-top: 1px solid var(--line);
  background: var(--surface-elevated);
}
.af__msg {
  flex: 1;
  min-width: 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.af__msg.is-ok {
  color: var(--ink-2);
}
.af__msg.is-err {
  color: var(--err-ink);
}
</style>
