<template>
  <form class="ld-form" novalidate data-test="ann-drawer-edit" @submit.prevent="save">
    <fieldset class="ld-form__g">
      <div class="ld-form__row">
        <span class="ld-form__k">{{ t('admin.announcements.form.status') }}</span>
        <UiSegmented v-model="draft.status" size="sm" :options="statusOptions" :aria-label="t('admin.announcements.form.status')" data-test="ann-edit-status" />
      </div>
      <div class="ld-form__row">
        <span class="ld-form__k">{{ t('admin.announcements.form.notifyMode') }}</span>
        <UiSegmented v-model="draft.notify_mode" size="sm" :options="notifyOptions" :aria-label="t('admin.announcements.form.notifyMode')" data-test="ann-edit-notify" />
      </div>
      <label class="ld-form__row">
        <span class="ld-form__k">{{ t('admin.announcements.form.startsAt') }}</span>
        <input v-model="draft.starts_at_str" type="datetime-local" max="9999-12-31T23:59" class="input input--num ld-form__in" :aria-describedby="`${uid}-s`" data-test="ann-edit-starts" />
      </label>
      <p :id="`${uid}-s`" class="ann-hint">{{ t('admin.announcements.form.startsAtHint') }}</p>
      <label class="ld-form__row">
        <span class="ld-form__k">{{ t('admin.announcements.form.endsAt') }}</span>
        <input v-model="draft.ends_at_str" type="datetime-local" max="9999-12-31T23:59" class="input input--num ld-form__in" :aria-describedby="`${uid}-e`" data-test="ann-edit-ends" />
      </label>
      <p :id="`${uid}-e`" class="ann-hint">{{ t('admin.announcements.form.endsAtHint') }}</p>
    </fieldset>
    <div class="ld-form__acts">
      <span class="ld-form__msg" :class="msgTone ? `is-${msgTone}` : ''" aria-live="polite">{{ message }}</span>
      <button type="button" class="btn btn--ghost btn--sm" data-test="ann-edit-full" @click="emit('full-edit')">{{ t('admin.usersDesk.drawer.fullEdit') }}</button>
      <button type="button" class="btn btn--ghost btn--sm" :disabled="saving || !dirty" @click="reset">{{ t('admin.usersDesk.drawer.revert') }}</button>
      <button type="submit" class="btn btn--primary btn--sm" :disabled="saving || !dirty" data-test="ann-edit-save">{{ t('common.save') }}</button>
    </div>
  </form>
</template>

<script setup lang="ts">
/**
 * The announcement drawer's quick edit: the status, the notify mode and the window (empty start: at once; empty end:
 * for ever). Only what changed is sent, as the full editor sends it (announcementPatch); the title, the content and
 * the audience stay in the full editor ("完整编辑").
 */
import { computed, reactive, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { stampTime } from '@/components/layout/shellBar'
import type { Announcement, UpdateAnnouncementRequest } from '@/types'
import { extractApiErrorMessage } from '@/utils/apiError'
import { announcementPatch, draftOf } from '../announcementRows'

const props = defineProps<{ item: Announcement }>()
const emit = defineEmits<{ saved: [item: Announcement]; 'full-edit': [] }>()
const { t } = useI18n()
const uid = `ann-edit-${useId()}`

const draft = reactive(draftOf(props.item))
const patch = computed(() => announcementPatch(props.item, draft))
const dirty = computed(() => Object.keys(patch.value).length > 0)

const statusOptions = computed(() => (['draft', 'active', 'archived'] as const).map((value) => ({ value, label: t(`admin.announcements.statusLabels.${value}`) })))
const notifyOptions = computed(() => (['silent', 'popup'] as const).map((value) => ({ value, label: t(`admin.announcements.notifyModeLabels.${value}`) })))

const saving = ref(false)
const message = ref('')
const msgTone = ref<'ok' | 'err' | ''>('')

function reset() {
  Object.assign(draft, draftOf(props.item))
  message.value = ''
  msgTone.value = ''
}

// The row changed under the drawer (a save, a reload): start again from it.
watch(
  () => props.item,
  () => {
    if (!saving.value) Object.assign(draft, draftOf(props.item))
  }
)

async function save() {
  if (!dirty.value) {
    message.value = t('admin.annDesk.noChange')
    msgTone.value = ''
    return
  }
  saving.value = true
  message.value = ''
  try {
    const updated = await adminAPI.announcements.update(props.item.id, patch.value as UpdateAnnouncementRequest)
    emit('saved', updated)
    message.value = t('admin.usersDesk.drawer.saved', { time: stampTime(new Date()) })
    msgTone.value = 'ok'
  } catch (err) {
    message.value = extractApiErrorMessage(err, t('admin.announcements.failedToUpdate'))
    msgTone.value = 'err'
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.ld-form__row > .seg {
  justify-self: start;
}
.ann-hint {
  margin: -4px 0 4px;
  padding-left: calc(96px + 12px);
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
</style>
