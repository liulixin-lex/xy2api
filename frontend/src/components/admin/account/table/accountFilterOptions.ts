/**
 * The accounts list's filters as the page offers them: each filter's name, its options ("all" first) and the chosen
 * ones as tags. Shared by the tool row (from 768px), the phone toolbar's bottom sheet and the floating bar's chips.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { CONCRETE_PLATFORM_OPTIONS } from '@/constants/platforms'
import { useAuthStore } from '@/stores/auth'
import { useGroupCategoriesStore } from '@/stores/groupCategories'
import type { AdminGroup } from '@/types'
import { PRIVACY_UNSET_FILTER, QUALITY_FILTERS, UNGROUPED_GROUP_FILTER } from './accountFilters'

export type ToolbarFilterKey = 'platform' | 'status' | 'group' | 'quality' | 'type' | 'privacy' | 'iq' | 'category'
export type ToolbarFilters = Partial<Record<'platform' | 'status' | 'group' | 'sched_quality' | 'type' | 'privacy_mode' | 'iq_status' | 'group_category', string>>

export const DIRECT_FILTERS: ToolbarFilterKey[] = ['platform', 'status', 'group', 'quality']
export const MORE_FILTERS: ToolbarFilterKey[] = ['type', 'privacy', 'iq', 'category']
export const FIELD: Record<ToolbarFilterKey, keyof ToolbarFilters> = {
  platform: 'platform',
  status: 'status',
  group: 'group',
  quality: 'sched_quality',
  type: 'type',
  privacy: 'privacy_mode',
  iq: 'iq_status',
  category: 'group_category'
}

export type FilterOption = { value: string; label: string }
export interface FilterTag {
  key: ToolbarFilterKey
  value: string
  text: string
}

export function useAccountFilterOptions(groups: () => AdminGroup[], filters: () => ToolbarFilters) {
  const { t } = useI18n()
  const authStore = useAuthStore()
  const categories = useGroupCategoriesStore()

  const label = (key: ToolbarFilterKey) => t(`admin.accounts.table.filterLabels.${key}`)

  const optionsByKey = computed<Record<ToolbarFilterKey, FilterOption[]>>(() => ({
    platform: CONCRETE_PLATFORM_OPTIONS.map((option) => ({ value: String(option.value), label: option.label })),
    status: [
      { value: 'active', label: t('admin.accounts.status.active') },
      { value: 'inactive', label: t('admin.accounts.status.inactive') },
      { value: 'disabled', label: t('admin.accountsDesk.strip.statuses.disabled') },
      { value: 'error', label: t('admin.accounts.status.error') },
      { value: 'rate_limited', label: t('admin.accounts.status.rateLimited') },
      { value: 'temp_unschedulable', label: t('admin.accounts.status.tempUnschedulable') },
      { value: 'unschedulable', label: t('admin.accounts.status.unschedulable') }
    ],
    group: [
      { value: UNGROUPED_GROUP_FILTER, label: t('admin.accounts.ungroupedGroup') },
      ...groups().map((group) => ({ value: String(group.id), label: group.name }))
    ],
    quality: QUALITY_FILTERS.map((value) => ({ value, label: t(`admin.accounts.table.quality.${value}`) })),
    type: [
      { value: 'oauth', label: t('admin.accounts.oauthType') },
      { value: 'setup-token', label: t('admin.accounts.setupToken') },
      { value: 'apikey', label: t('admin.accounts.apiKey') },
      { value: 'bedrock', label: 'AWS Bedrock' }
    ],
    privacy: [
      { value: PRIVACY_UNSET_FILTER, label: t('admin.accounts.privacyUnset') },
      { value: 'training_off', label: 'Privacy' },
      { value: 'training_set_cf_blocked', label: 'CF' },
      { value: 'training_set_failed', label: 'Fail' }
    ],
    iq: [
      { value: 'smart', label: t('admin.accounts.iqCheckStatus.smart') },
      { value: 'degraded', label: t('admin.accounts.iqCheckStatus.degraded') },
      { value: 'unknown', label: t('admin.accounts.iqCheckStatus.unknown') }
    ],
    category: categories.categories.map((category) => ({ value: String(category.id), label: category.name }))
  }))
  const options = (key: ToolbarFilterKey) => optionsByKey.value[key]
  /** A filter's list: "all" (no value) first, then its options. */
  const selectOptions = (key: ToolbarFilterKey): FilterOption[] => [{ value: '', label: t('admin.accounts.table.any') }, ...options(key)]

  const showCategory = computed(() => !authStore.isSimpleMode && (categories.categories.length > 0 || !!filters().group_category))
  const moreKeys = computed(() => MORE_FILTERS.filter((key) => key !== 'category' || showCategory.value))
  /** Every filter the page offers, in the toolbar's order. */
  const panelKeys = computed(() => [...DIRECT_FILTERS, ...moreKeys.value])

  /** The chosen filters with the text of their value. */
  const tags = computed<FilterTag[]>(() =>
    [...DIRECT_FILTERS, ...MORE_FILTERS].flatMap((key) => {
      const value = filters()[FIELD[key]]
      if (!value) return []
      const text = options(key).find((option) => option.value === value)?.label ?? value
      return [{ key, value, text }]
    })
  )

  return { label, options, selectOptions, moreKeys, panelKeys, tags }
}
