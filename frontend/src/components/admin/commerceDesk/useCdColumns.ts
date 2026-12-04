import { computed } from 'vue'
import { useColumnVisibility } from '@/composables/useColumnVisibility'

interface CdColumnOption {
  key: string
  label: string
}

export function useCdColumns(options: {
  storageKey: string
  /** The columns the settings list, in the table's order. */
  columns: () => CdColumnOption[]
  /** Those hidden until the user shows them. */
  defaultHidden: readonly string[]
}) {
  const columns = computed(options.columns)
  const visibility = useColumnVisibility({
    keys: computed(() => columns.value.map((column) => column.key)),
    wide: { storageKey: options.storageKey, defaultHidden: options.defaultHidden },
    narrow: { storageKey: `${options.storageKey}-phone`, defaultHidden: options.defaultHidden }
  })
  return {
    columns,
    isVisible: visibility.isVisible,
    toggle: visibility.toggle,
    reset: visibility.reset,
    atDefault: visibility.atDefault
  }
}
