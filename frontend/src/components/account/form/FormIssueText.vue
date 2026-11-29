<template>
  <p v-if="text" class="input-error-text afd-issue" role="alert" :data-issue="field">{{ text }}</p>
</template>

<script setup lang="ts">
/** A field's in-place message in the account form dialogs (useFormIssues): shown under the field while it is wrong. */
import { computed } from 'vue'
import type { FormIssues } from '@/composables/useFormIssues'

const props = defineProps<{ issues: FormIssues; field: string }>()
const text = computed(() => props.issues.text(props.field))
</script>
