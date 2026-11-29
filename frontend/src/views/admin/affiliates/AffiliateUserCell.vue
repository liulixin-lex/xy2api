<template>
  <!-- Two lines, whole: the e-mail (a link to the user's overview), then the user name and the id. -->
  <div class="ld-c">
    <button v-if="clickable && email" type="button" class="ld-link ld-c__p aff-user" data-test="affiliate-user" @click="emit('open', id)">{{ email }}</button>
    <span v-else class="ld-c__p">{{ email || '—' }}</span>
    <span class="ld-c__s"><template v-if="username">{{ username }}<span class="ld-sep">·</span></template><span class="ld-num">#{{ id }}</span></span>
  </div>
</template>

<script setup lang="ts">
defineProps<{ id: number; email?: string; username?: string; clickable?: boolean }>()
const emit = defineEmits<{ open: [id: number] }>()
</script>

<style scoped>
.aff-user {
  text-align: left;
  overflow-wrap: anywhere;
}
@media (pointer: coarse) {
  .aff-user {
    min-height: 40px;
    margin-block: -11px;
  }
}
</style>
