<template>
  <slot v-if="frame" />
  <ShellFrame v-else><slot /></ShellFrame>
</template>

<script setup lang="ts">
/*
 * A page's frame. Inside the frame App.vue keeps mounted for the routes marked meta.shell, it is just the page (the
 * frame stays as it is from one such page to the next and only plays the page's entrance); anywhere else (a page whose
 * frame depends on its own state: ops in full screen, a payment popup, the plaza embedded) it is a frame of its own.
 */
import { inject, onMounted } from 'vue'
import ShellFrame from './ShellFrame.vue'
import { SHELL_FRAME_KEY } from './shellFrame'

const frame = inject(SHELL_FRAME_KEY, null)
onMounted(() => frame?.pageMounted())
</script>
