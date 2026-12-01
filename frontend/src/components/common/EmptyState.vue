<template>
  <!-- An empty list or block (round 11 D2, 批7d rule 9): one line and, where there is one, one action. No picture tile:
       the 80px rounded square with an inbox glyph said nothing the line does not. A caller's own icon (the icon slot or
       prop) still shows, small and quiet. -->
  <div class="empty-state" data-testid="empty-state">
    <span v-if="$slots.icon || icon" class="empty-state-glyph" aria-hidden="true">
      <slot name="icon"><component :is="icon" v-if="icon" class="empty-state-icon" /></slot>
    </span>

    <p class="empty-state-title">
      {{ displayTitle }}
    </p>

    <p v-if="description" class="empty-state-description">
      {{ description }}
    </p>

    <div v-if="actionText || $slots.action" class="empty-state-action">
      <slot name="action">
        <component
          :is="actionTo ? 'RouterLink' : 'button'"
          v-if="actionText"
          :to="actionTo"
          @click="!actionTo && $emit('action')"
          class="btn btn-primary"
        >
          <Icon v-if="actionIcon" name="plus" size="md" class="mr-2" />
          {{ actionText }}
        </component>
      </slot>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Component } from 'vue'
import Icon from '@/components/icons/Icon.vue'

const { t } = useI18n()

interface Props {
  icon?: Component | string
  title?: string
  description?: string
  actionText?: string
  actionTo?: string | object
  actionIcon?: boolean
  message?: string
}

const props = withDefaults(defineProps<Props>(), {
  description: '',
  actionIcon: true
})

/** The line: the caller's title, else its message (the tables pass `message`, which was never shown), else "No data". */
const displayTitle = computed(() => props.title || props.message || t('common.noData'))

defineEmits(['action'])
</script>
