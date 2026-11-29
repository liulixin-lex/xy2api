<template>
  <span v-if="dirty" class="set-dirty" role="status" data-test="settings-dirty">
    <i class="set-dirty__dot" aria-hidden="true"></i>{{ t('admin.settingsDesk.unsaved') }}
  </span>
  <UiButton
    variant="primary"
    icon="check"
    type="submit"
    :form="form"
    :loading="saving"
    :disabled="disabled"
    :label="saving ? t('admin.settings.saving') : t('admin.settings.saveSettings')"
    data-test="settings-save"
  />
</template>

<script setup lang="ts">
/*
 * The settings page's part of the floating bar (PageBar #actions): the "unsaved changes" capsule while the form
 * differs from what was loaded or saved, and the save button. The button sits in the bar, outside the page's form, and
 * submits it through the form attribute.
 */
import { useI18n } from 'vue-i18n'
import UiButton from '@/components/ui/UiButton.vue'

defineProps<{
  form: string
  dirty: boolean
  saving: boolean
  disabled?: boolean
}>()

const { t } = useI18n()
</script>

<style scoped>
.set-dirty {
  display: inline-flex;
  height: 28px;
  flex: none;
  align-items: center;
  gap: 7px;
  padding: 0 12px;
  border: 1px solid color-mix(in oklab, var(--warn) 45%, var(--line-strong));
  border-radius: var(--r-round);
  background: var(--warn-soft);
  color: var(--ink-1);
  font-size: var(--fs-small);
  white-space: nowrap;
}
.set-dirty__dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: var(--r-round);
  background: var(--warn);
}
</style>
