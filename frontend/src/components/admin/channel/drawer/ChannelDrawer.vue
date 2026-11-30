<template>
  <UiDrawer
    :swap-key="tab"
    :open="open"
    :title="channel?.name ?? ''"
    :width="600"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #sub>
      <span v-if="channel" class="ld-num">#{{ channel.id }}</span>
    </template>
    <template v-if="channel" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 4" data-test="channel-drawer-head">
        <div>
          <dt>{{ t('admin.channels.columns.status') }}</dt>
          <dd><span class="ld-state" :class="{ 'is-quiet': channel.status === 'active' }"><StatusDot :tone="channel.status === 'active' ? 'ok' : 'off'" />{{ statusLabel }}</span></dd>
        </div>
        <div>
          <dt>{{ t('admin.channels.columns.groups') }}</dt>
          <dd class="ld-num">{{ (channel.group_ids || []).length }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.channels.columns.pricing') }}</dt>
          <dd class="ld-num">{{ (channel.model_pricing || []).length }}<small>{{ t('admin.channelsDesk.models', { n: modelCount }) }}</small></dd>
        </div>
        <div>
          <dt>{{ t('admin.channels.form.billingModelSource') }}</dt>
          <dd>{{ billingSourceLabel }}</dd>
        </div>
      </dl>
      <p v-if="channel.description" class="ld-dnote">{{ channel.description }}</p>
    </template>
    <template #tabs>
      <UiSegmented :model-value="tab" size="sm" :options="tabOptions" :aria-label="t('admin.channels.title')" data-test="channel-drawer-tabs" @update:model-value="emit('update:tab', $event)" />
    </template>
    <template v-if="channel">
      <div v-if="tab === 'overview'" data-test="channel-drawer-overview">
        <section class="dsec">
          <dl class="ld-kv">
            <dt>{{ t('admin.channels.form.restrictModels') }}</dt>
            <dd>{{ channel.restrict_models ? t('common.yes') : t('common.no') }}</dd>
            <dt>{{ t('admin.channels.form.applyPricingToAccountStats') }}</dt>
            <dd>{{ channel.apply_pricing_to_account_stats ? t('common.yes') : t('common.no') }}</dd>
            <dt>{{ t('admin.channels.form.accountStatsPricingRules') }}</dt>
            <dd class="ld-num">{{ (channel.account_stats_pricing_rules || []).length }}</dd>
            <dt>{{ t('admin.channelsDesk.updatedAt') }}</dt>
            <dd class="ld-num">{{ formatListDateTime(channel.updated_at, { seconds: false }) || '—' }}</dd>
          </dl>
        </section>
        <section v-for="section in sections" :key="section.platform" class="dsec" :data-platform="section.platform">
          <div class="dsec__head">
            <span class="dsec__title">{{ section.label }}</span>
            <span class="dsec__read">{{ t('admin.channelsDesk.models', { n: section.models }) }}</span>
          </div>
          <dl class="ld-kv">
            <dt>{{ t('admin.channels.columns.groups') }}</dt>
            <dd>{{ section.groups.length ? section.groups.join('、') : '—' }}</dd>
            <template v-if="section.mapping.length">
              <dt>{{ t('admin.channels.form.modelMapping') }}</dt>
              <dd>
                <span v-for="[from, to] in section.mapping" :key="from" class="cd-map"><span class="ld-code">{{ from }}</span> → <span class="ld-code">{{ to }}</span></span>
              </dd>
            </template>
            <template v-for="(entry, i) in section.pricing" :key="i">
              <dt>{{ i === 0 ? t('admin.channels.form.modelPricing') : '' }}</dt>
              <dd>
                <span class="cd-models">{{ entry.models.join(', ') || '—' }}</span>
                <span class="ld-kv__note">{{ priceLine(entry) }}</span>
              </dd>
            </template>
          </dl>
        </section>
        <div v-if="canManage" class="ld-dacts">
          <button type="button" class="btn btn--secondary btn--sm" data-test="drawer-full-edit" @click="emit('full-edit', channel)">
            <Icon name="edit" size="sm" />{{ t('admin.channelsDesk.fullEdit') }}
          </button>
          <button v-if="canDelete" type="button" class="btn btn--ghost btn--sm ld-bulk__danger" data-test="drawer-delete" @click="emit('delete', channel)">
            <Icon name="trash" size="sm" />{{ t('common.delete') }}
          </button>
        </div>
      </div>
      <form v-else ref="formRef" class="ld-form" novalidate data-test="channel-drawer-edit" @submit.prevent="save">
        <fieldset class="ld-form__g">
          <label class="ld-form__row" data-field="name">
            <span class="ld-form__k">{{ t('admin.channels.form.name') }}</span>
            <input v-model="form.name" class="input ld-form__in" :aria-invalid="issues.is('name') ? 'true' : undefined" name="name" data-test="channel-edit-name" />
            <FormIssueText :issues="issues" field="name" />
          </label>
          <label class="ld-form__row">
            <span class="ld-form__k">{{ t('admin.channels.form.description') }}</span>
            <textarea v-model="form.description" class="input ld-form__in ld-form__ta" rows="2" name="description" data-test="channel-edit-description"></textarea>
          </label>
          <div class="ld-form__row">
            <span class="ld-form__k">{{ t('admin.channels.form.status') }}</span>
            <UiSegmented v-model="form.status" size="sm" :options="statusOptions" :aria-label="t('admin.channels.form.status')" :class="{ 'cd-locked': !canToggleStatus }" data-test="channel-edit-status" />
          </div>
        </fieldset>
        <div class="ld-form__acts">
          <span class="ld-form__msg" :class="msgTone ? `is-${msgTone}` : ''" aria-live="polite">{{ message }}</span>
          <button type="button" class="btn btn--ghost btn--sm" @click="emit('full-edit', channel)">{{ t('admin.channelsDesk.fullEdit') }}</button>
          <button v-if="conflict" type="button" class="btn btn--secondary btn--sm" :disabled="reloading" data-test="channel-edit-reload" @click="reloadLatest">{{ t('admin.schedQuality.action.reload') }}</button>
          <button type="submit" class="btn btn--primary btn--sm" :disabled="saving || !changed || conflict" data-test="channel-edit-save">{{ t('common.save') }}</button>
        </div>
      </form>
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * A channel's drawer (batch 3 page guide §1): the row opens it, previous / next (K / J) walk the page's rows. The head
 * reads the status, the groups, the pricing rules and the billing basis; the overview lists, per platform, the
 * groups, the model mapping and each pricing rule (its models and prices per million tokens); a quick edit changes
 * the name, the description and the status (the status only where the row's switch may), the rest stays in the full
 * editor.
 */
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import FormIssueText from '@/components/desk/list/FormIssueText.vue'
import { useFormIssues } from '@/composables/useFormIssues'
import StatusDot from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import { adminAPI } from '@/api/admin'
import { extractApiErrorCode, extractApiErrorMessage } from '@/utils/apiError'
import { formatListDateTime } from '@/utils/format'
import { stampTime } from '@/components/layout/shellBar'
import { platformLabel } from '@/utils/platformColors'
import { perTokenToMTok } from '../types'
import type { Channel, ChannelModelPricing, UpdateChannelRequest } from '@/api/admin/channels'
import type { AdminGroup } from '@/types'

export type ChannelDrawerTab = 'overview' | 'edit'

const props = defineProps<{
  open: boolean
  tab: ChannelDrawerTab
  channel: Channel | null
  ids: number[]
  groups: AdminGroup[]
  canManage: boolean
  canDelete: boolean
  /** The status may change (a grouped channel's needs "Adjust balance") */
  canToggleStatus: boolean
}>()
const emit = defineEmits<{
  'update:open': [value: boolean]
  'update:tab': [value: ChannelDrawerTab]
  navigate: [id: number]
  'full-edit': [channel: Channel]
  delete: [channel: Channel]
  saved: [channel: Channel]
}>()
const { t } = useI18n()

const index = computed(() => (props.channel ? props.ids.indexOf(props.channel.id) : -1))
const go = (step: number) => {
  const id = props.ids[index.value + step]
  if (id !== undefined) emit('navigate', id)
}
const tabOptions = computed(() => [
  { value: 'overview' as const, label: t('admin.channelsDesk.tabs.overview') },
  ...(props.canManage ? [{ value: 'edit' as const, label: t('admin.channelsDesk.tabs.edit') }] : [])
])
const statusOptions = computed(() => [
  { value: 'active', label: t('admin.channels.statusActive') },
  { value: 'disabled', label: t('admin.channels.statusDisabled') }
])
const statusLabel = computed(() => (props.channel?.status === 'active' ? t('admin.channels.statusActive') : t('admin.channels.statusDisabled')))
const billingSourceLabel = computed(() => {
  const source = props.channel?.billing_model_source
  const keys: Record<string, string> = { channel_mapped: 'ChannelMapped', requested: 'Requested', upstream: 'Upstream', response_model: 'Response' }
  const key = source ? keys[source] ?? '' : ''
  return key ? t(`admin.channels.form.billingModelSource${key}`) : '—'
})
const modelCount = computed(() => (props.channel?.model_pricing || []).reduce((sum, entry) => sum + (entry.models?.length ?? 0), 0))

/** One block per platform the channel touches: its groups, its mapping, its pricing rules. */
const sections = computed(() => {
  const channel = props.channel
  if (!channel) return []
  const byId = new Map(props.groups.map((group) => [group.id, group]))
  const platforms = new Set<string>()
  for (const id of channel.group_ids || []) {
    const platform = byId.get(id)?.platform
    if (platform) platforms.add(platform)
  }
  for (const entry of channel.model_pricing || []) if (entry.platform) platforms.add(entry.platform)
  for (const platform of Object.keys(channel.model_mapping || {})) platforms.add(platform)
  return [...platforms].map((platform) => {
    const pricing = (channel.model_pricing || []).filter((entry) => entry.platform === platform)
    return {
      platform,
      label: t(`admin.groups.platforms.${platform}`, platformLabel(platform)),
      groups: (channel.group_ids || []).map((id) => byId.get(id)).filter((group): group is AdminGroup => group?.platform === platform).map((group) => group.name),
      mapping: Object.entries(channel.model_mapping?.[platform] || {}),
      pricing,
      models: pricing.reduce((sum, entry) => sum + (entry.models?.length ?? 0), 0)
    }
  })
})
const price = (value: number | null | undefined) => (value === null || value === undefined ? null : `$${value}`)
/** A pricing rule's mode and its main prices: per million tokens, per request, per image or per second. */
const priceLine = (entry: ChannelModelPricing) => {
  const mode = { token: 'token', per_request: 'perRequest', image: 'image', video: 'video' }[entry.billing_mode] ?? 'token'
  const parts = [t(`admin.channels.billingMode.${mode}`)]
  if (entry.billing_mode === 'token' || !entry.billing_mode) {
    const input = price(perTokenToMTok(entry.input_price))
    const output = price(perTokenToMTok(entry.output_price))
    if (input) parts.push(`${t('admin.channels.form.inputPrice')} ${input}`)
    if (output) parts.push(`${t('admin.channels.form.outputPrice')} ${output}`)
    if (input || output) parts.push('/ MTok')
  } else {
    const per = price(entry.per_request_price ?? entry.image_output_price)
    if (per) parts.push(per)
  }
  if (entry.intervals?.length) parts.push(t('admin.channelsDesk.intervals', { n: entry.intervals.length }))
  return parts.join(' · ').replace(' · / MTok', ' / MTok')
}

// ---- Quick edit: the name, the description, the status; a save carries the revision the edit started from (an older
// record: its update time), as the full editor does, and a conflict keeps the draft and offers to reload the latest ----
const form = reactive({ name: '', description: '', status: 'active' as string })
const loaded = ref({ name: '', description: '', status: 'active' })
const message = ref('')
const msgTone = ref<'ok' | 'err' | ''>('')
const revisionOf = (channel: Channel | null | undefined) => channel?.revision || channel?.updated_at || undefined
const startRevision = ref<string | undefined>()
const conflict = ref(false)
const reloading = ref(false)
/** Counts the forms loaded: a save's answer fills only the form it was sent from (not the next channel's). */
let formEpoch = 0
const load = (channel: Channel | null) => {
  formEpoch++
  loaded.value = { name: channel?.name ?? '', description: channel?.description ?? '', status: channel?.status ?? 'active' }
  Object.assign(form, loaded.value)
  startRevision.value = revisionOf(channel)
  conflict.value = false
  message.value = ''
  msgTone.value = ''
}
const reset = () => load(props.channel)
watch(() => props.channel?.id, reset, { immediate: true })
const changed = computed(() => form.name !== loaded.value.name || form.description !== loaded.value.description || form.status !== loaded.value.status)
const saving = ref(false)
const formRef = ref<HTMLFormElement | null>(null)
// A field told wrong on its row; were the row not on screen, on the actions' line.
const issues = useFormIssues({ root: () => formRef.value, fallback: (text) => ((msgTone.value = 'err'), (message.value = text)) })
const save = async () => {
  const channel = props.channel
  if (!channel) return
  if (!form.name.trim()) return issues.fail('name', t('admin.channels.nameRequired'))
  if (!changed.value) return
  // What this save sends, and from which form: the answer goes to this channel's row, the form only if still the same.
  const sent = { ...form }
  const epoch = formEpoch
  const revision = startRevision.value
  const payload: UpdateChannelRequest = {}
  if (sent.name !== loaded.value.name) payload.name = sent.name.trim()
  if (sent.description !== loaded.value.description) payload.description = sent.description
  if (sent.status !== loaded.value.status && props.canToggleStatus) payload.status = sent.status as Channel['status']
  saving.value = true
  message.value = ''
  try {
    const updated = await adminAPI.channels.update(channel.id, revision ? { ...payload, revision } : payload)
    // The row takes the answer whole (its new revision, for the full editor too) over what was sent.
    const next = { ...channel, ...payload, ...(updated ?? {}) } as Channel
    emit('saved', next)
    if (epoch !== formEpoch) return
    startRevision.value = revisionOf(updated) || revision
    const saved = { name: next.name, description: next.description, status: next.status }
    // A field typed again while saving keeps what was typed (and reads as unsaved).
    for (const key of Object.keys(saved) as (keyof typeof saved)[]) if (form[key] === sent[key]) form[key] = saved[key]
    loaded.value = saved
    msgTone.value = 'ok'
    message.value = t('admin.channelsDesk.saved', { time: stampTime(new Date()) })
  } catch (error) {
    if (epoch !== formEpoch) return
    msgTone.value = 'err'
    conflict.value = extractApiErrorCode(error) === 'CONFIGURATION_REVISION_CONFLICT'
    message.value = conflict.value ? t('admin.listDesk.revisionConflict') : extractApiErrorMessage(error, t('admin.channels.updateError'))
  } finally {
    saving.value = false
  }
}
/** After a conflict: the latest channel becomes the form and the row (the draft is let go). */
const reloadLatest = async () => {
  const channel = props.channel
  if (!channel) return
  const epoch = formEpoch
  reloading.value = true
  try {
    const latest = await adminAPI.channels.getById(channel.id)
    emit('saved', latest)
    if (epoch === formEpoch) load(latest)
  } catch (error) {
    if (epoch !== formEpoch) return
    msgTone.value = 'err'
    message.value = extractApiErrorMessage(error, t('common.error'))
  } finally {
    reloading.value = false
  }
}
</script>

<style scoped>
.cd-map {
  display: block;
  font-size: var(--fs-small);
}
.cd-models {
  overflow-wrap: anywhere;
}
/* A status the row's switch may not change (a grouped channel without "Adjust balance"): read, not chosen. */
.cd-locked {
  opacity: 0.5;
  pointer-events: none;
}
</style>
