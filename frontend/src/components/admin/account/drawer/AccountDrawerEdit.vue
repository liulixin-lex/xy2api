<template>
  <form class="af" novalidate data-test="drawer-edit" @submit.prevent="save()">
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
      <button v-if="canManage" type="button" class="btn btn--ghost btn--sm" data-test="edit-full" @click="emit('full-edit')">{{ t('admin.accountsDesk.drawer.edit.full') }}</button>
      <button type="button" class="btn btn--ghost btn--sm" :disabled="saving" data-test="edit-revert" @click="reset">{{ t('admin.accountsDesk.drawer.edit.revert') }}</button>
      <button v-if="pending === 'mixed'" type="button" class="btn btn--danger btn--sm" :disabled="saving" data-test="edit-confirm-mixed" @click="save({ mixed: true })">{{ t('common.confirm') }}</button>
      <button v-else-if="pending === 'conflict'" type="button" class="btn btn--danger btn--sm" :disabled="saving" data-test="edit-confirm-overwrite" @click="save({ overwrite: true })">{{ t('admin.accountsDesk.drawer.edit.overwrite') }}</button>
      <button v-else type="submit" class="btn btn--primary btn--sm" :disabled="saving || !canManage" data-test="edit-save">{{ t('admin.accountsDesk.drawer.edit.save') }}</button>
    </div>
  </form>
</template>

<script setup lang="ts">
/**
 * The account drawer's edit tab (prototype §抽屉 编辑, wiring doc 三·2): the main fields on the first screen in the
 * table's order: name and notes, scheduling and priority, groups, concurrency and (Anthropic OAuth / setup-token) the
 * base RPM, the account rate. Everything else, credentials and the platform's own settings, is in the full editor.
 *
 * The row underneath is live (another admin, the table's switches), so the form keeps the values it opened with
 * (`base`) and treats a field as edited only when the form differs from that base. Untouched fields follow the live
 * row; edited ones keep what was typed. Saving sends only the edited fields (PUT /admin/accounts/{id}); when the live
 * row has moved on for one of them as well, the save stops and names the fields first. Scheduling goes through its own
 * endpoint as the switch in the table does, and the two writes report apart. A cleared note is sent as an empty
 * string (the server clears it; null would leave it). The base RPM lives in the account's extra settings, which a PUT
 * replaces whole: its save reads the full account first and changes only the RPM keys there, as the full editor
 * does. A mixed-channel conflict (409) asks once and saves again with the confirmation.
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

const FIELDS = ['name', 'notes', 'schedulable', 'priority', 'groupIds', 'concurrency', 'baseRpm', 'rateMultiplier'] as const
type Field = (typeof FIELDS)[number]
type Values = {
  name: string
  notes: string
  schedulable: boolean
  priority: number
  groupIds: number[]
  concurrency: number
  baseRpm: number | ''
  rateMultiplier: number
}
const FIELD_LABEL: Record<Field, string> = {
  name: 'name',
  notes: 'notes',
  schedulable: 'schedulable',
  priority: 'priority',
  groupIds: 'groups',
  concurrency: 'concurrency',
  baseRpm: 'baseRpm',
  rateMultiplier: 'rateMultiplier'
}

const valuesOf = (a: Account): Values => ({
  name: a.name,
  notes: a.notes ?? '',
  schedulable: !!a.schedulable,
  priority: a.priority ?? 0,
  groupIds: [...(a.group_ids ?? [])],
  concurrency: a.concurrency ?? 1,
  baseRpm: (a.base_rpm ?? 0) > 0 ? (a.base_rpm as number) : '',
  rateMultiplier: a.rate_multiplier ?? 1
})
/** The base RPM as saved: a positive whole number, or 0 for no limit (empty input). */
const rpmOf = (value: number | '' | null | undefined) => (typeof value === 'number' && value > 0 ? value : 0)
const sameIds = (a: number[], b: number[]) => {
  const x = [...a].sort((m, n) => m - n)
  const y = [...b].sort((m, n) => m - n)
  return x.length === y.length && x.every((id, i) => id === y[i])
}
function same<F extends Field>(field: F, x: Values[F], y: Values[F]): boolean {
  switch (field) {
    case 'name':
    case 'notes':
      return String(x).trim() === String(y).trim()
    case 'groupIds':
      return sameIds(x as number[], y as number[])
    case 'baseRpm':
      return rpmOf(x as number | '') === rpmOf(y as number | '')
    default:
      return x === y
  }
}
const copy = <F extends Field>(field: F, v: Values[F]): Values[F] => (field === 'groupIds' ? ([...(v as number[])] as Values[F]) : v)
const assign = <F extends Field>(target: Values, field: F, v: Values[F]) => { target[field] = copy(field, v) }

const form = reactive<Values>(valuesOf(props.account))
/** The values the form opened with, moved forward only by saves and by live changes to untouched fields */
const base = reactive<Values>(valuesOf(props.account))
const saving = ref(false)
const invalid = ref<'name' | 'priority' | 'concurrency' | 'rpm' | 'rate' | null>(null)
const message = ref('')
const msgTone = ref<'ok' | 'err' | null>(null)
/** A save waiting on a confirmation: other-platform groups, or fields changed elsewhere meanwhile */
const pending = ref<'mixed' | 'conflict' | null>(null)

const reset = () => {
  const latest = valuesOf(props.account)
  for (const f of FIELDS) {
    assign(form, f, latest[f])
    assign(base, f, latest[f])
  }
  invalid.value = null
  message.value = ''
  msgTone.value = null
  pending.value = null
}
watch(() => props.account.id, reset)
// Fields the user has not touched follow the live row; edited ones keep what was typed.
watch(() => valuesOf(props.account), (latest) => {
  for (const f of FIELDS) {
    if (!same(f, form[f], base[f])) continue
    assign(form, f, latest[f])
    assign(base, f, latest[f])
  }
})

// A conflict is confirmed for the values it named; typing again asks afresh.
watch(form, () => { if (pending.value === 'conflict') pending.value = null })

const rpmApplies = computed(() => props.account.platform === 'anthropic' && (props.account.type === 'oauth' || props.account.type === 'setup-token'))
const edited = computed(() => FIELDS.filter((f) => (f !== 'baseRpm' || rpmApplies.value) && !same(f, form[f], base[f])))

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

const isMixedChannelConflict = (error: unknown) => {
  const apiError = error as { status?: number; error?: string } | null
  return apiError?.status === 409 && apiError.error === 'mixed_channel_warning'
}
const fieldNames = (fields: Field[]) => fields.map((f) => t(`admin.accountsDesk.drawer.edit.${FIELD_LABEL[f]}`)).join(t('admin.accountsDesk.drawer.edit.listJoin'))

/** Brings the saved fields' form and base to what the server answered. */
function calibrate(fields: Field[], saved: Account) {
  const answer = valuesOf(saved)
  for (const f of fields) {
    assign(form, f, answer[f])
    assign(base, f, answer[f])
  }
}

async function save(confirm: { mixed?: boolean; overwrite?: boolean } = {}) {
  if (!props.canManage || saving.value || !validate()) return
  const a = props.account
  const latest = valuesOf(a)
  // Already what the row says (both sides made the same change): nothing to send for it.
  const toSend = edited.value.filter((f) => !same(f, form[f], latest[f]))
  const conflicts = toSend.filter((f) => !same(f, latest[f], base[f]))
  if (conflicts.length && !confirm.overwrite) {
    pending.value = 'conflict'
    message.value = t('admin.accountsDesk.drawer.edit.conflict', { fields: fieldNames(conflicts) })
    msgTone.value = 'err'
    return
  }
  for (const f of edited.value) if (!toSend.includes(f)) assign(base, f, latest[f])

  const patchFields = toSend.filter((f) => f !== 'schedulable')
  const patch: UpdateAccountRequest = {}
  for (const f of patchFields) {
    if (f === 'name') patch.name = form.name.trim()
    else if (f === 'notes') patch.notes = form.notes.trim()
    else if (f === 'priority') patch.priority = form.priority
    else if (f === 'concurrency') patch.concurrency = form.concurrency
    else if (f === 'rateMultiplier') patch.rate_multiplier = Math.round(form.rateMultiplier * 10000) / 10000
    else if (f === 'groupIds') {
      patch.group_ids = [...form.groupIds]
      if (confirm.mixed) patch.confirm_mixed_channel_risk = true
    }
  }
  saving.value = true
  message.value = ''
  msgTone.value = null
  let updated: Account | null = null
  try {
    if (patchFields.includes('baseRpm')) {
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
    if (patchFields.length) {
      updated = await adminAPI.accounts.update(a.id, patch)
      calibrate(patchFields, updated)
      emit('saved', updated)
    }
  } catch (error) {
    saving.value = false
    if (!confirm.mixed && isMixedChannelConflict(error)) {
      pending.value = 'mixed'
      message.value = t('admin.accountsDesk.drawer.edit.mixedConfirm')
    } else {
      pending.value = null
      message.value = extractApiErrorMessage(error, t('common.error'))
    }
    msgTone.value = 'err'
    return
  }
  pending.value = null
  if (toSend.includes('schedulable')) {
    try {
      // The scheduling answer is the whole account as it was before the save above: only its switch is taken.
      const answer = await adminAPI.accounts.setSchedulable(a.id, form.schedulable)
      const next = answer?.schedulable ?? form.schedulable
      form.schedulable = next
      base.schedulable = next
      emit('saved', { ...(updated ?? props.account), schedulable: next })
    } catch (error) {
      saving.value = false
      const reason = extractApiErrorMessage(error, t('common.error'))
      message.value = patchFields.length ? t('admin.accountsDesk.drawer.edit.partSaved', { fields: fieldNames(patchFields), reason }) : reason
      msgTone.value = 'err'
      return
    }
  }
  saving.value = false
  message.value = t('admin.accountsDesk.drawer.edit.saved', { time: stampTime(new Date()) })
  msgTone.value = 'ok'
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
  border: 1px solid color-mix(in oklab, var(--ink-4) 62%, transparent);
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
