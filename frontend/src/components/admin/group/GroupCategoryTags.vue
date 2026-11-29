<template>
  <div v-if="names.length" class="flex max-w-48 flex-wrap gap-1" data-test="group-category-tags">
    <span
      v-for="name in names"
      :key="name"
      class="gct-tag"
    >
      {{ name }}
    </span>
  </div>
  <span v-else class="text-sm text-gray-400 dark:text-dark-500">—</span>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useGroupCategoriesStore } from '@/stores/groupCategories'

const props = defineProps<{
  groupId: number
}>()

const store = useGroupCategoriesStore()

const names = computed(() => store.categoriesForGroup(props.groupId).map((category) => category.name))

onMounted(() => {
  void store.ensureLoaded()
})
</script>

<style scoped>
/* A category: a quiet square tag, its name whole (wrapping inside the 192px the tags share). */
.gct-tag {
  display: inline-flex;
  max-width: 100%;
  padding: 1px 6px;
  border-radius: var(--chip-radius, var(--r-ctl));
  background: color-mix(in oklab, var(--surface-base) 92%, var(--ink-1));
  color: var(--ink-2);
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  line-height: 18px;
  overflow-wrap: anywhere;
}
</style>
