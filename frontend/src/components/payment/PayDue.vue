<template>
  <div class="pd-due" data-testid="pay-due">
    <span v-if="label" class="pd-k">{{ label }}</span>
    <span class="t-hero"><span v-if="parts.pre" class="u pre">{{ parts.pre }}</span>{{ parts.num }}<span v-if="parts.post" class="u post">{{ parts.post }}</span></span>
  </div>
</template>

<script setup lang="ts">
/* The amount to pay on a payment page: the hero figure, its currency set as the typeset layer's unit. */
import { computed } from 'vue'
import { splitMoney } from './currency'

const props = withDefaults(defineProps<{ amount: string; label?: string }>(), { label: '' })
const parts = computed(() => splitMoney(props.amount))
</script>
