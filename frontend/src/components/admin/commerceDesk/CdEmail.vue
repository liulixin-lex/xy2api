<template>
  <!-- An e-mail whole; in a capped cell (.cd-wrap) its line breaks before the "@" first, mid-name only if the name
       alone is still too wide. -->
  <span class="cd-email"><template v-if="parts[1]">{{ parts[0] }}<wbr />{{ parts[1] }}</template><template v-else>{{ parts[0] }}</template></span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { emailParts } from './cdText'

const props = defineProps<{ email: string }>()
const parts = computed(() => emailParts(props.email))
</script>
