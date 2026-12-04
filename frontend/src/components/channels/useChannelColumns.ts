import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useColumnVisibility } from '@/composables/useColumnVisibility'

/**
 * The available-channels table's optional columns (round 18, G1): the channel's description and its groups' peak
 * windows each became a column of their own (the description sat under the name, the peak window beside a group's
 * capsule). Both are hidden until the user shows them in the column settings; the rest of the table is always shown.
 */
export const CHANNEL_OPTIONAL_COLUMNS = ['description', 'peak'] as const
export type ChannelOptionalColumn = (typeof CHANNEL_OPTIONAL_COLUMNS)[number]
export const CHANNEL_COLUMNS_STORAGE_KEY = 'available-channels-hidden-columns'

export function useChannelColumns() {
  const { t } = useI18n()
  const keys = computed<readonly string[]>(() => CHANNEL_OPTIONAL_COLUMNS)
  const visibility = useColumnVisibility({
    keys,
    wide: { storageKey: CHANNEL_COLUMNS_STORAGE_KEY, defaultHidden: CHANNEL_OPTIONAL_COLUMNS },
    narrow: { storageKey: `${CHANNEL_COLUMNS_STORAGE_KEY}-phone`, defaultHidden: CHANNEL_OPTIONAL_COLUMNS }
  })
  /** The column settings' list: the optional columns by their header names. */
  const toggleable = computed(() => [
    { key: 'description', label: t('availableChannels.columns.description') },
    { key: 'peak', label: t('availableChannels.columns.peak') }
  ])
  return { ...visibility, toggleable }
}
