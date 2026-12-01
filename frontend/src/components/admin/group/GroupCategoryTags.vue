<template>
  <div v-if="tags.length" class="flex max-w-48 flex-wrap gap-1" data-test="group-category-tags">
    <span
      v-for="tag in tags"
      :key="tag.id"
      class="gct-tag capsule"
      :data-cat="tag.cat"
    >
      {{ tag.name }}
    </span>
  </div>
  <span v-else class="text-sm text-gray-400 dark:text-dark-500">—</span>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useGroupCategoriesStore } from '@/stores/groupCategories'
import { cycleTone } from '@/utils/categoryTone'

const props = defineProps<{
  groupId: number
}>()

const store = useGroupCategoriesStore()

/** Each category in its hue (round 13): its place in the admin's order picks it (utils/categoryTone.ts cycleTone), so a
 *  category is one colour on every row. */
const tags = computed(() =>
  store.categoriesForGroup(props.groupId).map((category) => ({
    id: category.id,
    name: category.name,
    cat: cycleTone(store.categories.findIndex((c) => c.id === category.id))
  }))
)

onMounted(() => {
  void store.ensureLoaded()
})
</script>

<style scoped>
/* A category: a capsule in its hue (styles/capsule.css), its name whole (wrapping inside the 192px the tags share). */
.gct-tag {
  max-width: 100%;
  min-height: 0;
  padding: 1px 6px;
  border-radius: var(--chip-radius, var(--r-ctl));
  font-size: var(--fs-micro);
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
