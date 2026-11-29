<template>
  <span v-if="message" class="input-error-text form-issue" role="alert" :data-issue="field">{{ message }}</span>
</template>

<script setup lang="ts">
/**
 * A field's in-place message (batch 3 page guide §4): the one look for every form — form dialogs, the drawers' quick
 * edits, the account dialogs, popovers with a field. It sits inside the field's block (`data-field="<field>"`); while
 * it shows, the block's control takes the error ink's edge and ring (below). The message is the check's `text` when
 * the form checks as one types (a number out of range), or else what useFormIssues says about the field after a
 * failed save.
 */
import { computed } from 'vue'
import type { FormIssues } from '@/composables/useFormIssues'

const props = defineProps<{ field: string; issues?: FormIssues; text?: string }>()
const message = computed(() => props.text || props.issues?.text(props.field) || '')
</script>

<style>
.form-issue {
  display: block;
  margin-top: 4px;
  color: var(--err-ink);
  font-size: var(--fs-small);
  line-height: 18px;
  overflow-wrap: anywhere;
}
/* The field's own controls, not those of a field nested in it. */
[data-field]:not(:has([data-field] .form-issue)):has(.form-issue) :is(.input, .select-trigger, textarea) {
  border-color: var(--err);
  box-shadow: 0 0 0 3px var(--err-soft);
}
</style>
