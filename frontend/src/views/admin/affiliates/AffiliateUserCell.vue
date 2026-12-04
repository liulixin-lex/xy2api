<template>
  <!-- An e-mail alone (round 18, G1: the user name and the id are columns of their own): a link to the user's overview
       where the list offers one. It breaks only before its '@' and then at a '.' (BreakText), inside the column's cap. -->
  <button v-if="email" type="button" class="ld-link aff-email" data-test="affiliate-user" @click="emit('open', id)"><BreakText :text="email" kind="email" /></button>
  <CellEmpty v-else />
</template>

<script setup lang="ts">
import BreakText from '@/components/common/BreakText.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'

defineProps<{ id: number; email?: string }>()
const emit = defineEmits<{ open: [id: number] }>()
</script>

<style scoped>
.aff-email {
  position: relative;
  text-align: left;
}
/* Touch: the 40px target is the ::after around the e-mail; the button's own box keeps to its lines, inside the cell. */
@media (pointer: coarse) {
  .aff-email::after {
    content: '';
    position: absolute;
    inset: -11px 0;
  }
}
</style>
