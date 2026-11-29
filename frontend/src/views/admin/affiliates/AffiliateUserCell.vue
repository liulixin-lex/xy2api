<template>
  <!-- Two lines, whole: the e-mail (a link to the user's overview), then the user name and the id. The cell takes a
       second line rather than widen the table (.cd-wrap); the e-mail breaks before its "@". -->
  <div class="ld-c cd-wrap">
    <button v-if="clickable && email" type="button" class="ld-link ld-c__p aff-user" data-test="affiliate-user" @click="emit('open', id)"><CdEmail :email="email" /></button>
    <span v-else class="ld-c__p"><CdEmail v-if="email" :email="email" /><template v-else>—</template></span>
    <span class="ld-c__s"><template v-if="username">{{ username }}<span class="ld-sep">·</span></template><span class="ld-num">#{{ id }}</span></span>
  </div>
</template>

<script setup lang="ts">
import CdEmail from '@/components/admin/commerceDesk/CdEmail.vue'

defineProps<{ id: number; email?: string; username?: string; clickable?: boolean }>()
const emit = defineEmits<{ open: [id: number] }>()
</script>

<style scoped>
.aff-user {
  position: relative;
  text-align: left;
  overflow-wrap: anywhere;
}
/* Touch: the 40px target is the ::after around the e-mail; the button's own box keeps to its line, inside the cell. */
@media (pointer: coarse) {
  .aff-user::after {
    content: '';
    position: absolute;
    inset: -11px 0;
  }
}
</style>
