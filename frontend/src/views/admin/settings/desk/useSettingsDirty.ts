import { computed, ref } from 'vue'

/**
 * "有未保存修改": compares what the page would save with the copy taken when it last loaded or saved. The source is
 * read as JSON (plain data: forms, rows, tags), so a value typed back to what it was is not a change.
 */
export function useSettingsDirty(source: () => unknown) {
  const baseline = ref<string | null>(null)
  const serialize = () => JSON.stringify(source())
  const dirty = computed(() => baseline.value !== null && serialize() !== baseline.value)

  /** Take the current state as saved (after a load or a successful save) */
  function markClean() {
    baseline.value = serialize()
  }

  /** Nothing to compare with (the load failed) */
  function reset() {
    baseline.value = null
  }

  return { dirty, markClean, reset }
}
