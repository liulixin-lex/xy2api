<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): the title, "updated at", refresh. -->
    <PageBar :stamp="stamp">
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :loading="loading" :label="t('common.refresh')" data-testid="channels-refresh" @click="loadChannels" />
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout ac-layout" table-layout page-scroll>
      <template #table>
        <!-- The paper's first block: the search (channel, description, platform, group or model) and the count. -->
        <ListToolRow :search="searchQuery" :placeholder="t('availableChannels.searchPlaceholder')" :range="range" data-testid="channels-tools" @update:search="(v: string) => (searchQuery = v)">
          <!-- Round 18: the table's optional columns (description, peak window) -->
          <template #tools>
            <UsageColumnSettings class="hidden lg:block" :columns="channelColumns.toggleable.value" :is-visible="channelColumns.isVisible" :at-default="channelColumns.atDefault.value" @toggle="channelColumns.toggle" @reset="channelColumns.reset" />
          </template>
        </ListToolRow>
        <AvailableChannelsTable
          :hidden-columns="channelColumns.hidden.value"
          :columns="columnLabels"
          :rows="filteredChannels"
          :loading="loading"
          :user-group-rates="userGroupRates"
          pricing-key-prefix="availableChannels.pricing"
          :no-pricing-label="t('availableChannels.noPricing')"
          :no-models-label="t('availableChannels.noModels')"
          :empty-label="t('availableChannels.empty')"
        />
      </template>
    </TablePageLayout>
  </AppLayout>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
/**
 * 可用渠道 (batch 4 · 4D, the list page): the floating bar ("updated at", refresh), one paper holding the tool row
 * (the search, the count) and the channels table; the whole page scrolls.
 */
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import UiButton from '@/components/ui/UiButton.vue'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import '@/components/desk/list/listDesk.css'
import AvailableChannelsTable from '@/components/channels/AvailableChannelsTable.vue'
import { useChannelColumns } from '@/components/channels/useChannelColumns'
import UsageColumnSettings from '@/components/admin/usage/UsageColumnSettings.vue'
import userChannelsAPI, { type UserAvailableChannel } from '@/api/channels'
import userGroupsAPI from '@/api/groups'
import { useAppStore } from '@/stores/app'
import { extractApiErrorMessage } from '@/utils/apiError'
import { platformLabel } from '@/utils/platformColors'

const { t } = useI18n()
const appStore = useAppStore()
const channelColumns = useChannelColumns()

const channels = ref<UserAvailableChannel[]>([])
const userGroupRates = ref<Record<number, number>>({})
const loading = ref(false)
const searchQuery = ref('')
const syncedAt = ref<Date | null>(null)
const stamp = computed(() => (syncedAt.value ? stampTime(syncedAt.value) : null))
const range = computed(() => ({ from: filteredChannels.value.length ? 1 : 0, to: filteredChannels.value.length, total: filteredChannels.value.length }))

const columnLabels = computed(() => ({
  name: t('availableChannels.columns.name'),
  description: t('availableChannels.columns.description'),
  platform: t('availableChannels.columns.platform'),
  groups: t('availableChannels.columns.groups'),
  supportedModels: t('availableChannels.columns.supportedModels'),
}))

/**
 * 搜索过滤：
 * - 命中渠道名/描述 → 整个渠道（所有 platforms）都保留
 * - 否则按 platform/group/model 维度在 sections 里过滤，保留有匹配的 section；平台按页面上写的显示名
 *   （platformLabel，如「Command Code」）和平台标识（command_code）都能搜到，不分大小写（第十三轮审查 #4）
 * - 所有 sections 都不匹配时，渠道本身被过滤掉
 */
const filteredChannels = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return channels.value
  return channels.value
    .map((ch) => {
      const nameHit = ch.name.toLowerCase().includes(q)
      const descHit = (ch.description || '').toLowerCase().includes(q)
      if (nameHit || descHit) return ch
      const matchingSections = ch.platforms.filter(
        (p) =>
          p.platform.toLowerCase().includes(q) ||
          platformLabel(p.platform).toLowerCase().includes(q) ||
          p.groups.some((g) => g.name.toLowerCase().includes(q)) ||
          p.supported_models.some((m) => m.name.toLowerCase().includes(q)),
      )
      if (matchingSections.length === 0) return null
      return { ...ch, platforms: matchingSections }
    })
    .filter((ch): ch is UserAvailableChannel => ch !== null)
})

async function loadChannels() {
  loading.value = true
  try {
    // 渠道列表和用户专属倍率并发拉取。专属倍率失败不阻塞渠道展示——
    // 失败时只是无法渲染专属倍率角标，降级为仅显示默认倍率。
    const [list, rates] = await Promise.all([
      userChannelsAPI.getAvailable(),
      userGroupsAPI.getUserGroupRates().catch((err: unknown) => {
        console.error('Failed to load user group rates:', err)
        return {} as Record<number, number>
      }),
    ])
    channels.value = list
    userGroupRates.value = rates
    syncedAt.value = new Date()
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
  } finally {
    loading.value = false
  }
}

onMounted(loadChannels)
</script>
