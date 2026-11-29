<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): "updated at", the live switch (the 10 s beat), refresh, create; the
         chosen filters as chips from 768px; the bulk bar in place of all that while users are ticked. -->
    <PageBar
      :stamp="barStamp"
      :auto-refresh="liveStatus !== 'paused'"
      :refresh-interval="USER_BEAT_MS"
      :ring="false"
      :refreshing="loading"
      :bulk="bulkOn"
      @update:auto-refresh="setLive"
      @refresh="refreshUsers"
      @clear-bulk="clearSelection"
    >
      <template v-if="!phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeFilterTag" />
      </template>
      <template v-if="canManage" #actions>
        <UiButton variant="primary" icon="plus" class="btn--foldable" :label="t('admin.users.createUser')" data-test="users-create" @click="showCreateModal = true" />
      </template>
      <template v-if="bulkOn" #bulk>
        <UiBulkBar :count="selectedCount" data-test="bulk-bar" @clear="clearSelection">
          <div class="ud-bulk" data-test="bulk-actions">
            <button type="button" class="btn btn--ghost btn--sm" :disabled="bulkStatusUpdating" data-test="bulk-enable-users" @click="openBulkStatus('active')">
              <Icon name="checkCircle" size="sm" />{{ t('admin.users.enable') }}
            </button>
            <button type="button" class="btn btn--ghost btn--sm" :disabled="bulkStatusUpdating" data-test="bulk-disable-users" @click="openBulkStatus('disabled')">
              <Icon name="ban" size="sm" />{{ t('admin.users.disable') }}
            </button>
            <span class="ud-bulk__sep" aria-hidden="true"></span>
            <button type="button" class="btn btn--secondary btn--sm" data-test="bulk-edit-limits" @click="showBulkEditModal = true">
              <Icon name="edit" size="sm" />{{ t('admin.users.bulkLimits.label') }}
            </button>
            <button type="button" class="btn btn--ghost btn--sm ud-bulk__danger" :disabled="bulkDeleting" data-test="bulk-delete-users" @click="bulkDeleteIds = [...selectedIds]">
              <Icon name="trash" size="sm" />{{ t('common.delete') }}
            </button>
          </div>
        </UiBulkBar>
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the toolbar's phone form; every filter in its bottom sheet, the chosen ones as tags,
           the count and the sort beside the columns and the tools. -->
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="filterTags.length" @clear-filters="clearAllFilters">
          <template #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ t('admin.users.searchUsers') }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input v-model="searchQuery" type="text" :placeholder="t('admin.users.searchUsersShort')" class="table-toolbar__input users-search" @input="handleSearch" />
            </label>
          </template>
          <template #sheet>
            <div class="users-sheet__field" data-filter="role">
              <span class="users-sheet__k">{{ t('admin.users.columns.role') }}</span>
              <Select :model-value="filters.role" :options="roleFilterOptions" :aria-label="t('admin.users.columns.role')" @update:model-value="setSheetFilter('role', $event)" />
            </div>
            <div class="users-sheet__field" data-filter="status">
              <span class="users-sheet__k">{{ t('admin.users.columns.status') }}</span>
              <Select :model-value="filters.status" :options="statusFilterOptions" :aria-label="t('admin.users.columns.status')" @update:model-value="setSheetFilter('status', $event)" />
            </div>
            <div class="users-sheet__field" data-filter="group">
              <span class="users-sheet__k">{{ t('admin.users.authorizedGroupFilter') }}</span>
              <Select
                :model-value="filters.group"
                :options="groupFilterOptions"
                searchable
                creatable
                :creatable-prefix="t('admin.users.fuzzySearch')"
                :search-placeholder="t('admin.users.searchAuthorizedGroups')"
                :aria-label="t('admin.users.authorizedGroupFilter')"
                @update:model-value="setSheetFilter('group', $event)"
              />
            </div>
            <div class="users-sheet__field" data-filter="apiKeyGroup">
              <span class="users-sheet__k">{{ t('admin.users.apiKeyGroupFilter') }}</span>
              <Select
                :model-value="filters.apiKeyGroup"
                :options="apiKeyGroupFilterOptions"
                searchable
                :search-placeholder="t('admin.users.searchApiKeyGroups')"
                :aria-label="t('admin.users.apiKeyGroupFilter')"
                @update:model-value="setSheetFilter('apiKeyGroup', $event)"
              />
            </div>
            <label v-for="attr in filterableAttributes" :key="attr.id" class="users-sheet__field" :data-filter="`attr_${attr.id}`">
              <span class="users-sheet__k">{{ attr.name }}</span>
              <Select
                v-if="attr.type === 'select' || attr.type === 'multi_select'"
                :model-value="activeAttributeFilters[attr.id] ?? ''"
                :options="[{ value: '', label: attr.name }, ...(attr.options || [])]"
                :aria-label="attr.name"
                @update:model-value="setSheetAttribute(attr.id, String($event ?? ''), true)"
              />
              <input
                v-else
                :value="activeAttributeFilters[attr.id] ?? ''"
                :type="attr.type === 'number' ? 'number' : 'text'"
                class="input users-sheet__input"
                :placeholder="attr.name"
                @input="typeSheetAttribute(attr.id, ($event.target as HTMLInputElement).value)"
                @change="setSheetAttribute(attr.id, ($event.target as HTMLInputElement).value, true)"
              />
            </label>
          </template>
          <template #tags>
            <span v-for="tag in filterTags" :key="tag.key" class="users-tag" :data-key="tag.key">
              <span class="users-tag__k">{{ tag.label }}：</span>
              <span class="users-tag__v">{{ tag.text }}</span>
              <button type="button" class="users-tag__x" :aria-label="t('common.table.removeFilter', { label: tag.label })" @click="removeFilterTag(tag.key)">
                <Icon name="x" size="xs" />
              </button>
            </span>
          </template>
          <template #info>
            <span data-test="users-count">{{ t('common.table.count', { n: usersTotal.toLocaleString() }) }}</span>
            <template v-if="sortHint">
              <span class="table-toolbar__sep" aria-hidden="true">·</span>
              <TableSortHint :label="sortHint.label" :order="sortHint.order" />
            </template>
          </template>
          <template #actions>
            <button type="button" class="table-toolbar__icon-btn table-toolbar__icon" :aria-label="t('admin.users.columnSettings')" aria-haspopup="dialog" :aria-expanded="showColumnSheet ? 'true' : 'false'" data-test="users-columns" @click="showColumnSheet = true">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 4.5v15m6-15v15m-10.875 0h15.75c.621 0 1.125-.504 1.125-1.125V5.625c0-.621-.504-1.125-1.125-1.125H4.125C3.504 4.5 3 5.004 3 5.625v12.75c0 .621.504 1.125 1.125 1.125z" /></svg>
            </button>
            <!-- The phone's "⋯": the attributes config, then the bulk items (disabled until a row is ticked). -->
            <div v-if="canManage" ref="bulkRootRef" class="relative">
              <button
                ref="bulkButtonRef"
                type="button"
                class="table-toolbar__icon-btn table-toolbar__icon"
                data-test="users-tools"
                aria-haspopup="menu"
                :aria-expanded="bulkMenuOpen ? 'true' : 'false'"
                :aria-label="t('admin.users.moreActions')"
                @click="bulkMenuOpen = !bulkMenuOpen"
              >
                <Icon name="more" size="sm" />
              </button>
              <div v-if="bulkMenuOpen" ref="bulkMenuRef" role="menu" class="pop is-open ud-pop ud-pop--right" :style="{ zIndex: bulkMenuLayer.zIndex.value }" data-test="bulk-menu">
                <div class="menu users-menu">
                  <button type="button" role="menuitem" class="menu__item" data-test="tools-attributes" @click="bulkMenuOpen = false; showAttributesModal = true">
                    <Icon name="cog" size="sm" class="menu__icon" />{{ t('admin.users.attributes.configButton') }}
                  </button>
                  <div class="menu__sep" role="separator"></div>
                  <p class="ud-pop__caption" data-test="tools-bulk-caption">
                    {{ selectedCount ? t('admin.users.bulkSelected', { count: selectedCount }) : t('admin.users.bulkNoneSelected') }}
                  </p>
                  <button type="button" role="menuitem" class="menu__item" data-test="bulk-edit-limits" :disabled="selectedCount === 0" @click="bulkMenuOpen = false; showBulkEditModal = true">{{ t('admin.users.bulkLimits.label') }}</button>
                  <button type="button" role="menuitem" class="menu__item" data-test="bulk-enable-users" :disabled="selectedCount === 0 || bulkStatusUpdating" @click="bulkMenuOpen = false; openBulkStatus('active')">{{ t('admin.users.enable') }}</button>
                  <button type="button" role="menuitem" class="menu__item" data-test="bulk-disable-users" :disabled="selectedCount === 0 || bulkStatusUpdating" @click="bulkMenuOpen = false; openBulkStatus('disabled')">{{ t('admin.users.disable') }}</button>
                  <div class="menu__sep" role="separator"></div>
                  <button type="button" role="menuitem" class="menu__item is-danger" data-test="bulk-delete-users" :disabled="selectedCount === 0 || bulkDeleting" @click="bulkMenuOpen = false; bulkDeleteIds = [...selectedIds]">{{ t('common.delete') }}</button>
                </div>
              </div>
            </div>
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <!-- From 768px the paper's first block: search, the status and the role, "Filters" for the rest. -->
        <ListToolRow
          v-if="!phone"
          ref="toolRowRef"
          :search="searchQuery"
          :placeholder="t('admin.users.searchUsersShort')"
          :label="t('admin.users.searchUsers')"
          :range="pageRange"
          :sort-hint="sortHint"
          :more-count="moreFilterCount"
          @update:search="onSearchInput"
          @clear="clearAllFilters"
        >
          <UiSegmented
            size="sm"
            :model-value="filters.status"
            :options="statusSegments"
            :aria-label="t('admin.users.columns.status')"
            data-test="status-seg"
            @update:model-value="setToolFilter('status', String($event))"
          />
          <Select
            size="sm"
            class="ud-role"
            :model-value="filters.role"
            :options="roleFilterOptions"
            :aria-label="t('admin.users.columns.role')"
            data-filter="role"
            @update:model-value="setToolFilter('role', String($event ?? ''))"
          />
          <template #more>
            <div class="ld-filter__row" data-filter="group">
              <span class="ld-filter__k">{{ t('admin.users.authorizedGroupFilter') }}</span>
              <Select
                size="sm"
                :model-value="filters.group"
                :options="groupFilterOptions"
                searchable
                creatable
                :creatable-prefix="t('admin.users.fuzzySearch')"
                :search-placeholder="t('admin.users.searchAuthorizedGroups')"
                :aria-label="t('admin.users.authorizedGroupFilter')"
                @update:model-value="setToolFilter('group', $event)"
              />
            </div>
            <div class="ld-filter__row" data-filter="apiKeyGroup">
              <span class="ld-filter__k">{{ t('admin.users.apiKeyGroupFilter') }}</span>
              <Select
                size="sm"
                :model-value="filters.apiKeyGroup"
                :options="apiKeyGroupFilterOptions"
                searchable
                :search-placeholder="t('admin.users.searchApiKeyGroups')"
                :aria-label="t('admin.users.apiKeyGroupFilter')"
                @update:model-value="setToolFilter('apiKeyGroup', $event)"
              />
            </div>
            <label v-for="attr in filterableAttributes" :key="attr.id" class="ld-filter__row" :data-filter="`attr_${attr.id}`">
              <span class="ld-filter__k">{{ attr.name }}</span>
              <Select
                v-if="attr.type === 'select' || attr.type === 'multi_select'"
                size="sm"
                :model-value="activeAttributeFilters[attr.id] ?? ''"
                :options="[{ value: '', label: t('admin.listDesk.any') }, ...(attr.options || [])]"
                :aria-label="attr.name"
                @update:model-value="setSheetAttribute(attr.id, String($event ?? ''), true)"
              />
              <input
                v-else
                :value="activeAttributeFilters[attr.id] ?? ''"
                :type="attr.type === 'number' ? 'number' : 'text'"
                class="input ld-filter__in"
                @input="typeSheetAttribute(attr.id, ($event.target as HTMLInputElement).value)"
                @change="setSheetAttribute(attr.id, ($event.target as HTMLInputElement).value, true)"
              />
            </label>
          </template>
          <template #tools>
            <button ref="columnButtonRef" type="button" class="ld-tool-icon" :aria-label="t('admin.users.columnSettings')" aria-haspopup="dialog" :aria-expanded="showColumnDropdown ? 'true' : 'false'" v-tip="t('admin.users.columnSettings')" data-test="users-columns" @click="showColumnDropdown = !showColumnDropdown">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 4.5v15m6-15v15m-10.875 0h15.75c.621 0 1.125-.504 1.125-1.125V5.625c0-.621-.504-1.125-1.125-1.125H4.125C3.504 4.5 3 5.004 3 5.625v12.75c0 .621.504 1.125 1.125 1.125z" /></svg>
            </button>
            <button v-if="canManage" type="button" class="ld-tool-icon" :aria-label="t('admin.users.attributes.configButton')" v-tip="t('admin.users.attributes.configButton')" data-test="users-attributes" @click="showAttributesModal = true">
              <Icon name="cog" size="sm" />
            </button>
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
          <PendingChangesPill :count="pending" :label="changesText" :tip="t('common.pendingChanges.tip')" @merge="applyPending" />
          <DataTable
            ref="usersTableRef"
            :scroll-label="t('admin.users.title')"
            :columns="columns"
            :data="users"
            :loading="loading"
            :row-class="userRowClass"
            row-key="id"
            clickable-rows
            selectable
            :selected-keys="selectedIds"
            :selection-label="getUserSelectionLabel"
            :row-selectable="canSelectUser"
            :actions-count="2"
            :server-side-sort="true"
            :sort="tableSort"
            :sort-storage-key="USER_SORT_STORAGE_KEY"
            @sort="handleSort"
            @row-click="onRowClick"
            @update:selected-keys="handleSelectedKeysUpdate"
          >
            <!-- From 768px two lines: the address, then the user name and the id. On a phone the frozen identity, the
                 user name under the address, both whole in the tip. -->
            <template #cell-email="{ value, row }">
              <div v-if="!phone" class="ld-c ud-identity" data-test="user-email">
                <span class="ld-c__p ld-c__p--strong">{{ value }}</span>
                <span class="ld-c__s"><template v-if="row.username">{{ row.username }}<span class="ld-sep">·</span></template><span class="ld-num">#{{ row.id }}</span></span>
              </div>
              <TableIdentityCell v-else class="users-identity" :primary="value" :secondary="row.username || undefined" data-test="user-email" />
            </template>

            <template #cell-id="{ value }">
              <span class="ld-num ld-muted">#{{ value }}</span>
            </template>

            <template #cell-username="{ value }">
              <span v-if="value" class="ud-wrap">{{ value }}</span>
              <CellEmpty v-else />
            </template>

            <!-- Notes: whole, wrapped; a long one keeps its first lines and the rest in its float (no "…"). -->
            <template #cell-notes="{ value }">
              <TruncatedTextPopover v-if="value" :text="value" enabled class="ud-notes" />
              <CellEmpty v-else />
            </template>

            <template v-for="def in attributeDefinitions.filter((d) => d.enabled)" :key="def.id" #[`cell-attr_${def.id}`]="{ row }">
              <span v-if="getAttributeValue(row, def.id)" class="ud-wrap ud-attr">{{ getAttributeValue(row, def.id) }}</span>
              <CellEmpty v-else />
            </template>

            <template #cell-role="{ value }">
              <span class="ud-role-text" :class="{ 'is-staff': value !== 'user' }">{{ t('admin.users.roles.' + value) }}</span>
            </template>

            <template #cell-groups="{ row }">
              <div v-if="allGroups.length > 0" class="ld-c">
                <span v-if="getUserGroups(row).exclusive.length > 0" class="ud-groups">
                  <button
                    type="button"
                    class="ld-link"
                    :class="{ 'is-open': expandedGroup?.userId === row.id }"
                    v-tip="getUserGroups(row).exclusive.map((g) => g.name).join('\n')"
                    :aria-expanded="expandedGroup?.userId === row.id ? 'true' : 'false'"
                    aria-haspopup="menu"
                    data-test="user-exclusive-groups"
                    @click.stop="toggleExpandedGroup(row, $event)"
                  >
                    <span class="ld-num">{{ getUserGroups(row).exclusive.length }}</span> {{ t('admin.users.exclusiveLabel') }}
                  </button>
                </span>
                <span v-if="getUserGroups(row).publicGroups.length > 0" class="ld-c__s" v-tip="getUserGroups(row).publicGroups.map((g) => g.name).join('\n')">
                  <span class="ld-num">{{ getUserGroups(row).publicGroups.length }}</span> {{ t('admin.users.publicLabel') }}
                </span>
                <CellEmpty v-if="getUserGroups(row).exclusive.length === 0 && getUserGroups(row).publicGroups.length === 0" />
              </div>
              <CellEmpty v-else />
            </template>

            <template #cell-subscriptions="{ row }">
              <div v-if="row.subscriptions && row.subscriptions.length > 0" class="flex flex-wrap gap-1.5">
                <GroupBadge
                  v-for="sub in row.subscriptions"
                  :key="sub.id"
                  :name="sub.group?.name || ''"
                  :platform="sub.group?.platform"
                  :subscription-type="sub.group?.subscription_type"
                  :rate-multiplier="sub.group?.rate_multiplier"
                  :days-remaining="sub.expires_at ? getDaysRemaining(sub.expires_at) : null"
                  :title="sub.expires_at ? formatDateTime(sub.expires_at) : ''"
                />
              </div>
              <span v-else class="ld-muted">{{ t('admin.users.noSubscription') }}</span>
            </template>

            <!-- The balance: the amount opens its history; "deposit" under it for those who may adjust it. -->
            <template #cell-balance="{ value, row }">
              <div class="ld-c ld-c--end">
                <button type="button" class="ld-link ld-c__p ld-num users-balance" :disabled="!canReadRow(row)" v-tip="canReadRow(row) ? t('admin.users.balanceHistoryTip') : undefined" data-test="user-balance" @click.stop="handleBalanceHistory(row)">${{ value.toFixed(2) }}</button>
                <button v-if="canAdjustBalanceOf(row)" type="button" class="ud-mini users-balance" data-test="user-deposit" @click.stop="handleDeposit(row)">{{ t('admin.users.deposit') }}</button>
              </div>
            </template>

            <template #cell-balance_platform_quota="{ row }">
              <button type="button" class="ld-link block text-left" v-tip="t('admin.users.platformQuota.cellColumnTooltip')" :disabled="!canReadRow(row)" @click.stop="handlePlatformQuota(row)">
                <UserPlatformQuotaCell :quotas="row.platform_quotas" />
              </button>
            </template>

            <!-- The usage columns' own sort: today or 30 days, on the current page (desc → asc → off). -->
            <template v-for="usageKey in USAGE_COLUMN_KEYS" :key="usageKey" #[`header-${usageKey}`]="{ column }">
              <div class="flex items-center gap-1.5">
                <span>{{ column.label }}</span>
                <div class="usage-sort-trigger relative">
                  <button
                    type="button"
                    class="ud-usort"
                    :class="{ 'is-on': usageSort && usageSort.key === usageKey }"
                    :aria-label="t('admin.users.sortBy')"
                    v-tip="t('admin.users.sortBy')"
                    :data-test="`usage-sort-trigger-${usageKey}`"
                    @click.stop="toggleUsageSortMenu(usageKey)"
                  >
                    <span v-if="usageSort && usageSort.key === usageKey">{{ usageSort.metric === 'today' ? t('admin.users.today') : t('admin.users.total') }}</span>
                    <svg v-if="usageSort && usageSort.key === usageKey" class="h-3.5 w-3.5" :class="{ 'rotate-180': usageSort.order === 'desc' }" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                      <path fill-rule="evenodd" d="M14.707 12.707a1 1 0 01-1.414 0L10 9.414l-3.293 3.293a1 1 0 01-1.414-1.414l4-4a1 1 0 011.414 0l4 4a1 1 0 010 1.414z" clip-rule="evenodd" />
                    </svg>
                    <svg v-else class="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3l-4 5h8l-4-5zM10 17l4-5H6l4 5z" /></svg>
                  </button>
                  <div v-if="openUsageSortMenu === usageKey" class="pop is-open ud-pop ud-pop--right ud-pop--in-head" role="menu">
                    <div class="menu users-menu">
                      <button
                        v-for="metric in (['today', 'total'] as const)"
                        :key="metric"
                        type="button"
                        role="menuitemradio"
                        class="menu__item"
                        :aria-checked="isUsageSortActive(usageKey, metric) ? 'true' : 'false'"
                        :data-test="`usage-sort-${usageKey}-${metric}`"
                        @click.stop="toggleUsageSort(usageKey, metric)"
                      >
                        <span>{{ metric === 'today' ? t('admin.users.today') : t('admin.users.total') }}</span>
                        <svg v-if="getUsageSortOrder(usageKey, metric)" class="menu__meta h-3 w-3" :class="{ 'rotate-180': getUsageSortOrder(usageKey, metric) === 'desc' }" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                          <path fill-rule="evenodd" d="M14.707 12.707a1 1 0 01-1.414 0L10 9.414l-3.293 3.293a1 1 0 01-1.414-1.414l4-4a1 1 0 011.414 0l4 4a1 1 0 010 1.414z" clip-rule="evenodd" />
                        </svg>
                      </button>
                      <div class="menu__sep" role="separator"></div>
                      <p class="ud-pop__caption">{{ t('admin.users.sortCurrentPageOnly') }}</p>
                    </div>
                  </div>
                </div>
              </div>
            </template>

            <template #cell-usage="{ row }">
              <PlatformUsageBreakdown :today="row.usage_stats?.today_actual_cost ?? 0" :total="row.usage_stats?.total_actual_cost ?? 0" :by-platform="row.usage_stats?.by_platform" />
            </template>
            <template #cell-usage_anthropic="{ row }"><PlatformCostCell :usage="getPlatformUsage(row, 'anthropic')" /></template>
            <template #cell-usage_openai="{ row }"><PlatformCostCell :usage="getPlatformUsage(row, 'openai')" /></template>
            <template #cell-usage_gemini="{ row }"><PlatformCostCell :usage="getPlatformUsage(row, 'gemini')" /></template>
            <template #cell-usage_antigravity="{ row }"><PlatformCostCell :usage="getPlatformUsage(row, 'antigravity')" /></template>

            <template #cell-concurrency="{ row }">
              <UserConcurrencyCell :current="row.current_concurrency ?? 0" :max="row.concurrency" />
            </template>

            <template #cell-status="{ value }">
              <span class="ld-state" :class="{ 'is-quiet': value === 'active' }">
                <StatusDot :tone="value === 'active' ? 'ok' : 'off'" />
                {{ value === 'active' ? t('common.active') : t('admin.users.disabled') }}
              </span>
            </template>

            <template #cell-created_at="{ value }">
              <span class="ld-num ld-muted">{{ formatListDateTime(value) }}</span>
            </template>
            <template #cell-last_used_at="{ value }">
              <span v-if="value" class="ld-num ld-muted">{{ formatListDateTime(value) }}</span>
              <CellEmpty v-else />
            </template>
            <template #cell-last_active_at="{ value }">
              <span v-if="value" class="ld-num ld-muted">{{ formatListDateTime(value) }}</span>
              <CellEmpty v-else />
            </template>

            <template #cell-actions="{ row }">
              <!-- A phone: only "⋯" in the 44px frozen column; editing and enabling lead its menu (mobile list plan). -->
              <div v-if="phone" class="users-more">
                <button
                  v-if="canReadRow(row)"
                  type="button"
                  class="action-menu-trigger ld-op users-more__btn"
                  :class="{ 'is-open': activeMenuId === row.id }"
                  :aria-label="`${t('common.more')} ${row.email}`"
                  aria-haspopup="menu"
                  :aria-expanded="activeMenuId === row.id ? 'true' : 'false'"
                  data-test="row-more"
                  @click="openActionMenu(row, $event)"
                >
                  <Icon name="more" size="sm" />
                </button>
              </div>
              <div v-else class="ld-ops">
                <button v-if="isSuperAdmin || canActOn(row)" type="button" class="ld-op" v-tip="t('common.edit')" :aria-label="`${t('common.edit')} ${row.email}`" data-test="row-edit" @click="handleEdit(row)">
                  <Icon name="edit" size="sm" />
                </button>
                <button
                  v-if="canReadRow(row)"
                  type="button"
                  class="action-menu-trigger ld-op"
                  :class="{ 'is-open': activeMenuId === row.id }"
                  v-tip="t('common.more')"
                  :aria-label="`${t('common.more')} ${row.email}`"
                  aria-haspopup="menu"
                  :aria-expanded="activeMenuId === row.id ? 'true' : 'false'"
                  data-test="row-more"
                  @click="openActionMenu(row, $event)"
                >
                  <Icon name="more" size="sm" />
                </button>
              </div>
            </template>

            <template #empty>
              <EmptyState :title="t('admin.users.noUsersYet')" :action-text="canManage ? t('admin.users.createUser') : undefined" @action="showCreateModal = true" />
            </template>
          </DataTable>
        </div>
        <!-- The page scrolls (from 1024px, the table fitting its paper): the pager is the paper's foot. -->
        <Pagination v-if="paper.pageScroll.value && usersTotal > 0" class="ld-pager" :page="pagination.page" :total="usersTotal" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>

      <template v-if="!paper.pageScroll.value && (usersTotal > 0 || loading)" #pagination>
        <Pagination :page="pagination.page" :total="usersTotal" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </TablePageLayout>

    <UserDrawer
      v-model:open="drawer.open"
      v-model:tab="drawer.tab"
      :user="drawerUser"
      :ids="rowIds"
      :groups="allGroups"
      :can-edit="!!drawerUser && (isSuperAdmin || canActOn(drawerUser))"
      :can-toggle="!!drawerUser && canActOn(drawerUser)"
      :can-adjust-balance="!!drawerUser && canAdjustBalanceOf(drawerUser)"
      :can-read="!!drawerUser && canReadRow(drawerUser)"
      @navigate="(id: number) => (drawer.id = id)"
      @saved="handleDrawerSaved"
      @full-edit="(user: AdminUser) => closeDrawerThen(() => handleEdit(user))"
      @open="onDrawerOpen"
    />

    <!-- The row's menu: the pop's material (theme/kit.css .pop, .menu), placed by its real size inside the screen. -->
    <Teleport to="body">
      <div
        v-if="activeMenuId !== null && menuPosition && menuUser"
        ref="actionMenuRef"
        role="menu"
        :aria-label="menuUser.email"
        class="action-menu-content pop is-open ud-pop ud-pop--fixed"
        :style="{ top: menuPosition.top + 'px', left: menuPosition.left + 'px', zIndex: actionMenuLayer.zIndex.value, maxHeight: menuMaxHeight ? menuMaxHeight + 'px' : undefined, overflowY: menuMaxHeight ? 'auto' : undefined }"
      >
        <div class="menu users-menu">
          <button v-if="phone && (isSuperAdmin || canActOn(menuUser))" type="button" role="menuitem" class="menu__item" data-test="menu-edit" @click="handleEdit(menuUser); closeActionMenu()">
            <Icon name="edit" size="sm" class="menu__icon" />{{ t('common.edit') }}
          </button>
          <button v-if="canActOn(menuUser)" type="button" role="menuitem" class="menu__item" data-test="menu-toggle-status" @click="handleToggleStatus(menuUser); closeActionMenu()">
            <Icon :name="menuUser.status === 'active' ? 'ban' : 'checkCircle'" size="sm" class="menu__icon" />{{ menuUser.status === 'active' ? t('admin.users.disable') : t('admin.users.enable') }}
          </button>
          <div v-if="canActOn(menuUser) || (phone && isSuperAdmin)" class="menu__sep" role="separator"></div>
          <button type="button" role="menuitem" class="menu__item" data-test="menu-api-keys" @click="handleViewApiKeys(menuUser); closeActionMenu()">
            <Icon name="key" size="sm" class="menu__icon" />{{ t('admin.users.apiKeys') }}
          </button>
          <button v-if="isSuperAdmin || canActOn(menuUser)" type="button" role="menuitem" class="menu__item" data-test="menu-groups" @click="handleAllowedGroups(menuUser); closeActionMenu()">
            <Icon name="users" size="sm" class="menu__icon" />{{ t('admin.users.groups') }}
          </button>
          <div class="menu__sep" role="separator"></div>
          <button v-if="canAdjustBalanceOf(menuUser)" type="button" role="menuitem" class="menu__item" data-test="menu-deposit" @click="handleDeposit(menuUser); closeActionMenu()">
            <Icon name="plus" size="sm" class="menu__icon" />{{ t('admin.users.deposit') }}
          </button>
          <button v-if="canAdjustBalanceOf(menuUser)" type="button" role="menuitem" class="menu__item" data-test="menu-withdraw" @click="handleWithdraw(menuUser); closeActionMenu()">
            <svg class="menu__icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M19.5 12h-15" /></svg>{{ t('admin.users.withdraw') }}
          </button>
          <button v-if="isSuperAdmin || canActOn(menuUser)" type="button" role="menuitem" class="menu__item" data-test="menu-platform-quota" @click="handlePlatformQuota(menuUser); closeActionMenu()">
            <Icon name="chartBar" size="sm" class="menu__icon" />{{ t('admin.users.platformQuota.menuItem') }}
          </button>
          <button type="button" role="menuitem" class="menu__item" data-test="menu-balance-history" @click="handleBalanceHistory(menuUser); closeActionMenu()">
            <Icon name="dollar" size="sm" class="menu__icon" />{{ t('admin.users.balanceHistory') }}
          </button>
          <template v-if="canActOn(menuUser)">
            <div class="menu__sep" role="separator"></div>
            <button type="button" role="menuitem" class="menu__item is-danger" data-test="menu-delete" @click="handleDelete(menuUser); closeActionMenu()">
              <Icon name="trash" size="sm" class="menu__icon" />{{ t('common.delete') }}
            </button>
          </template>
        </div>
      </div>
    </Teleport>

    <!-- An exclusive groups cell's menu: a click on a group replaces it. -->
    <UiMenu
      :open="!!expandedGroup"
      :anchor="expandedGroup?.anchor ?? null"
      placement="bottom-start"
      :items="expandedGroupItems"
      :aria-label="t('admin.users.clickToReplace')"
      @update:open="(open: boolean) => { if (!open) expandedGroup = null }"
      @select="onExpandedGroupPick"
    />

    <!-- From 768px the column settings: this width's columns and their "restore default columns". -->
    <UiPopover :open="showColumnDropdown && !phone" :anchor="columnButtonRef" placement="bottom-end" :aria-label="t('admin.users.columnSettings')" @update:open="showColumnDropdown = $event">
      <div class="menu users-menu ud-cols" data-test="column-menu">
        <button
          v-for="col in toggleableColumns"
          :key="col.key"
          type="button"
          class="menu__item ud-cols__item"
          :disabled="isForcedVisibleColumn(col.key)"
          :aria-pressed="isColumnVisible(col.key) ? 'true' : 'false'"
          data-test="column-setting"
          @click="toggleColumn(col.key)"
        >
          <span>{{ col.label }}</span>
          <Icon v-if="isColumnVisible(col.key)" name="check" size="sm" class="ud-cols__check" :stroke-width="2" />
        </button>
        <template v-if="!columnVisibility.atDefault.value">
          <div class="menu__sep" role="separator"></div>
          <button type="button" class="menu__item ud-cols__reset" data-test="reset-columns" @click="resetColumns">{{ t('common.table.resetColumns') }}</button>
        </template>
      </div>
    </UiPopover>

    <ConfirmDialog :show="showDeleteDialog" :title="t('admin.users.deleteUser')" :message="t('admin.users.deleteConfirm', { email: deletingUser?.email })" :danger="true" @confirm="confirmDelete" @cancel="showDeleteDialog = false" />
    <ConfirmDialog
      :show="bulkDeleteIds.length > 0"
      :title="t('admin.users.bulkDelete.title')"
      :message="t('admin.users.bulkDelete.confirm', { count: bulkDeleteIds.length })"
      :confirm-text="t('common.delete')"
      danger
      @confirm="confirmBulkDelete"
      @cancel="bulkDeleteIds = []"
    />
    <ConfirmDialog
      :show="bulkStatusTarget !== null"
      :title="bulkStatusTarget === 'disabled' ? t('admin.users.bulkStatus.disableTitle') : t('admin.users.bulkStatus.enableTitle')"
      :message="bulkStatusTarget === 'disabled' ? t('admin.users.bulkStatus.disableConfirm', { count: bulkStatusIds.length }) : t('admin.users.bulkStatus.enableConfirm', { count: bulkStatusIds.length })"
      :confirm-text="bulkStatusTarget === 'disabled' ? t('admin.users.disable') : t('admin.users.enable')"
      :danger="bulkStatusTarget === 'disabled'"
      @confirm="confirmBulkStatus"
      @cancel="closeBulkStatus"
    />
    <UserCreateModal :show="showCreateModal" @close="showCreateModal = false" @success="reloadUsers" />
    <UserEditModal :show="showEditModal" :user="editingUser" @close="closeEditModal" @success="reloadUsers" />
    <BulkEditUserModal :show="showBulkEditModal" :selected-ids="selectedIds" @close="showBulkEditModal = false" @success="handleBulkLimitsSuccess" />
    <UserPlatformQuotaModal :show="showPlatformQuotaModal" :user="platformQuotaUser" @close="closePlatformQuotaModal" @success="reloadUsers" />
    <UserApiKeysModal :show="showApiKeysModal" :user="viewingUser" @close="closeApiKeysModal" />
    <UserAllowedGroupsModal :show="showAllowedGroupsModal" :user="allowedGroupsUser" @close="closeAllowedGroupsModal" @success="reloadUsers" />
    <UserBalanceModal :show="showBalanceModal" :user="balanceUser" :operation="balanceOperation" @close="closeBalanceModal" @success="reloadUsers" />
    <UserBalanceHistoryModal :show="showBalanceHistoryModal" :user="balanceHistoryUser" @close="closeBalanceHistoryModal" @deposit="handleDepositFromHistory" @withdraw="handleWithdrawFromHistory" />
    <GroupReplaceModal :show="showGroupReplaceModal" :user="groupReplaceUser" :old-group="groupReplaceOldGroup" :all-groups="allGroups" @close="closeGroupReplaceModal" @success="reloadUsers" />
    <UserAttributesConfigModal :show="showAttributesModal" @close="handleAttributesModalClose" />
    <!-- A phone's column settings: this width's own columns and their "restore default columns". -->
    <BottomSheet :show="showColumnSheet" :title="t('common.table.columnsTitle')" test-id="column-sheet" @close="showColumnSheet = false">
      <div class="users-colsheet">
        <button
          v-for="col in toggleableColumns"
          :key="col.key"
          type="button"
          class="users-colsheet__item"
          :disabled="isForcedVisibleColumn(col.key)"
          :aria-pressed="isColumnVisible(col.key) ? 'true' : 'false'"
          data-test="column-setting"
          @click="toggleColumn(col.key)"
        >
          <span>{{ col.label }}</span>
          <Icon v-if="isColumnVisible(col.key)" name="check" size="sm" class="ud-cols__check" :stroke-width="2" />
        </button>
        <button v-if="!columnVisibility.atDefault.value" type="button" class="users-colsheet__reset" data-test="reset-columns" @click="resetColumns">
          {{ t('common.table.resetColumns') }}
        </button>
      </div>
    </BottomSheet>
  </AppLayout>
</template>

<script setup lang="ts">
import { ref, reactive, computed, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { useTableSelection } from '@/composables/useTableSelection'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import { useTableViewport } from '@/composables/useTableViewport'
import { formatDateTime, formatListDateTime } from '@/utils/format'
import { extractApiErrorMessage } from '@/utils/apiError'
import Icon from '@/components/icons/Icon.vue'
import { vTip } from '@/utils/tip'

const { t } = useI18n()
import { adminAPI } from '@/api/admin'
import type { AdminUser, AdminGroup, UserAttributeDefinition } from '@/types'
import type { BatchUserUsageStats } from '@/api/admin/dashboard'
import { useLiveTable, type LivePatches } from '@/composables/useLiveTable'
import { userUsageOrDefault } from './liveRowDefaults'
import type { PlatformQuotaItem } from '@/api/admin/users'
import type { Column } from '@/components/common/types'
import type { SelectOption } from '@/components/common/Select.vue'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiBulkBar from '@/components/ui/UiBulkBar.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import type { MenuItem } from '@/components/ui/types'
import AccountBarChips, { type BarChip } from '@/components/admin/account/table/AccountBarChips.vue'
import ListToolRow from '@/components/admin/listDesk/ListToolRow.vue'
import { usePaperList } from '@/components/admin/listDesk/usePaperList'
import '@/components/admin/listDesk/listDesk.css'
import '@/components/admin/listDesk/formDialog.css'
import UserDrawer from '@/components/admin/user/drawer/UserDrawer.vue'
import type { UserDrawerAction, UserDrawerTab } from '@/components/admin/user/drawer/userDrawer'
import DataTable from '@/components/common/DataTable.vue'
import TableIdentityCell from '@/components/common/TableIdentityCell.vue'
import TruncatedTextPopover from '@/components/common/TruncatedTextPopover.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import TableSortHint from '@/components/common/TableSortHint.vue'
import PendingChangesPill from '@/components/common/PendingChangesPill.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import Pagination from '@/components/common/Pagination.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import GroupBadge from '@/components/common/GroupBadge.vue'
import Select from '@/components/common/Select.vue'
import BottomSheet from '@/components/common/BottomSheet.vue'
import { buildApiKeyGroupFilterOptions } from './apiKeyGroupFilterOptions'
import UserAttributesConfigModal from '@/components/user/UserAttributesConfigModal.vue'
import UserConcurrencyCell from '@/components/user/UserConcurrencyCell.vue'
import PlatformUsageBreakdown from '@/components/user/PlatformUsageBreakdown.vue'
import PlatformCostCell from '@/components/user/PlatformCostCell.vue'
import UserPlatformQuotaCell from '@/components/user/UserPlatformQuotaCell.vue'
import UserCreateModal from '@/components/admin/user/UserCreateModal.vue'
import UserEditModal from '@/components/admin/user/UserEditModal.vue'
import BulkEditUserModal from '@/components/admin/user/BulkEditUserModal.vue'
import UserPlatformQuotaModal from '@/components/admin/user/UserPlatformQuotaModal.vue'
import UserApiKeysModal from '@/components/admin/user/UserApiKeysModal.vue'
import UserAllowedGroupsModal from '@/components/admin/user/UserAllowedGroupsModal.vue'
import UserBalanceModal from '@/components/admin/user/UserBalanceModal.vue'
import UserBalanceHistoryModal from '@/components/admin/user/UserBalanceHistoryModal.vue'
import GroupReplaceModal from '@/components/admin/user/GroupReplaceModal.vue'

const appStore = useAppStore()
const authStore = useAuthStore()
const { canManage, has, isSuperAdmin } = useAdminPermission('users')
// Super admins act on everyone except admins. Operators with users:manage act
// on plain users other than themselves (the backend target rule).
const canActOn = (row: AdminUser) =>
  isSuperAdmin.value ? row.role !== 'admin' : canManage.value && row.role === 'user' && row.id !== authStore.user?.id
const canSelectUser = (row: AdminUser) => isSuperAdmin.value || canActOn(row)
// Operators can only open plain users' details (never admins, operators or themselves).
const canReadRow = (row: AdminUser) => isSuperAdmin.value || row.role === 'user'
// Super admins keep deposit and withdraw on every row; operators need the row and "Adjust balance".
const canAdjustBalanceOf = (row: AdminUser) =>
  isSuperAdmin.value || (canActOn(row) && has('users.balance_adjust'))

// Generate dynamic attribute columns from enabled definitions
const attributeColumns = computed<Column[]>(() =>
  attributeDefinitions.value
    .filter(def => def.enabled)
    .map(def => ({
      key: `attr_${def.id}`,
      label: def.name,
      sortable: false
    }))
)

// Get formatted attribute value for display in table
/** The attribute's text in a row, '' when it has none (the cell then shows the empty "—"). */
const getAttributeValue = (row: LiveUser, attrId: number): string => {
  const userAttrs = row.attribute_values
  if (!userAttrs) return ''
  const value = userAttrs[attrId]
  if (!value) return ''

  // Find definition for this attribute
  const def = attributeDefinitions.value.find(d => d.id === attrId)
  if (!def) return value

  // Format based on type
  if (def.type === 'multi_select' && value) {
    try {
      const arr = JSON.parse(value)
      if (Array.isArray(arr)) {
        // Map values to labels
        return arr.map(v => {
          const opt = def.options?.find(o => o.value === v)
          return opt?.label || v
        }).join(', ')
      }
    } catch {
      return value
    }
  }

  if (def.type === 'select' && value && def.options) {
    const opt = def.options.find(o => o.value === value)
    return opt?.label || value
  }

  return value
}

// All possible columns (for column settings)
const allColumns = computed<Column[]>(() => [
  { key: 'email', label: t('admin.users.columns.user'), sortable: true },
  { key: 'id', label: t('admin.users.columns.id'), sortable: true },
  { key: 'username', label: t('admin.users.columns.username'), sortable: true },
  { key: 'notes', label: t('admin.users.columns.notes'), sortable: false },
  // Dynamic attribute columns
  ...attributeColumns.value,
  { key: 'role', label: t('admin.users.columns.role'), sortable: true },
  { key: 'groups', label: t('admin.users.columns.groups'), sortable: false },
  { key: 'subscriptions', label: t('admin.users.columns.subscriptions'), sortable: false },
  { key: 'balance', label: t('admin.users.columns.balance'), sortable: true, class: 'text-right' },
  { key: 'balance_platform_quota', label: t('admin.users.columns.balancePlatformQuota'), sortable: false },
  { key: 'usage', label: t('admin.users.columns.usage'), sortable: false },
  { key: 'usage_anthropic', label: t('admin.users.columns.usageAnthropic'), sortable: false },
  { key: 'usage_openai', label: t('admin.users.columns.usageOpenAI'), sortable: false },
  { key: 'usage_gemini', label: t('admin.users.columns.usageGemini'), sortable: false },
  { key: 'usage_antigravity', label: t('admin.users.columns.usageAntigravity'), sortable: false },
  { key: 'concurrency', label: t('admin.users.columns.concurrency'), sortable: true },
  { key: 'status', label: t('admin.users.columns.status'), sortable: true },
  { key: 'last_active_at', label: t('admin.users.columns.lastActive'), sortable: true },
  { key: 'last_used_at', label: t('admin.users.columns.lastUsed'), sortable: true },
  { key: 'created_at', label: t('admin.users.columns.created'), sortable: true },
  { key: 'actions', label: t('admin.users.columns.actions'), sortable: false }
])

// Columns that can be toggled (exclude email and actions which are always visible)
const toggleableColumns = computed(() =>
  allColumns.value.filter(col => col.key !== 'email' && col.key !== 'actions')
)

// Default hidden columns from 768px. The user name and the id are the identity cell's second line (batch 3, two-line
// cells), so their own columns start hidden; one saved setting serves the widths from 768px and keeps its own.
const DEFAULT_HIDDEN_COLUMNS = [
  'id', 'username',
  'notes', 'groups', 'subscriptions', 'usage', 'concurrency',
  'usage_anthropic', 'usage_openai', 'usage_gemini', 'usage_antigravity',
  'balance_platform_quota'
]
const REMOVED_COLUMNS = new Set(['last_login_at'])
// 强制可见列：加载时会被移出隐藏集，并在列设置 UI 上 disabled。
// 当前没有列需要强制可见 —— last_active_at 已改为可被用户隐藏。
const FORCED_VISIBLE_COLUMNS = new Set<string>()

// localStorage keys for column settings: the page's own key is the preference from 768px (mobile list plan, two
// memories); a phone has its own key and defaults.
const HIDDEN_COLUMNS_KEY = 'user-hidden-columns'
const PHONE_HIDDEN_COLUMNS_KEY = 'user-hidden-columns-phone-v1'
/** Below 768px only these show until the user changes them; the rest, attribute columns included, in the settings. */
const PHONE_DEFAULT_COLUMNS = ['balance', 'status', 'last_used_at']
// 列设置 schema 版本号。每次给 DEFAULT_HIDDEN_COLUMNS 新增列时 bump 一次，
// 并在 VERSION_NEW_HIDDEN_COLUMNS 中登记该版本新增的 key。
// 这样老用户升级后这些新列会被自动隐藏一次，而不会影响他们对其它老列的偏好。
const COLUMN_SETTINGS_VERSION_KEY = 'user-column-settings-version'
const COLUMN_SETTINGS_VERSION = 4
const VERSION_NEW_HIDDEN_COLUMNS: Record<number, string[]> = {
  2: ['usage_anthropic', 'usage_openai', 'usage_gemini', 'usage_antigravity'],
  3: ['balance_platform_quota'],
  // Batch 3: the identity cell's second line carries the user name and the id.
  4: ['id', 'username']
}
// A first visit has no saved set: the defaults already carry every version.
try {
  if (localStorage.getItem(HIDDEN_COLUMNS_KEY) === null) localStorage.setItem(COLUMN_SETTINGS_VERSION_KEY, String(COLUMN_SETTINGS_VERSION))
} catch {
  // Storage unavailable: the defaults apply.
}
/** The wide memory's version chain, run once on a saved set: 老用户升级时把未应用过的版本新增的默认隐藏列追加进去。 */
const migrateWideColumns = (hidden: Set<string>) => {
  let mutated = false
  for (const key of [...hidden]) {
    if (REMOVED_COLUMNS.has(key) || FORCED_VISIBLE_COLUMNS.has(key)) {
      hidden.delete(key)
      mutated = true
    }
  }
  const storedVersion = Number(localStorage.getItem(COLUMN_SETTINGS_VERSION_KEY) ?? '1')
  for (let v = storedVersion + 1; v <= COLUMN_SETTINGS_VERSION; v++) {
    for (const key of VERSION_NEW_HIDDEN_COLUMNS[v] ?? []) {
      if (!hidden.has(key)) {
        hidden.add(key)
        mutated = true
      }
    }
  }
  if (storedVersion < COLUMN_SETTINGS_VERSION) localStorage.setItem(COLUMN_SETTINGS_VERSION_KEY, String(COLUMN_SETTINGS_VERSION))
  return mutated
}

const { phone, desktop } = useTableViewport()
const columnVisibility = useColumnVisibility({
  keys: computed(() => toggleableColumns.value.map((col) => col.key)),
  wide: {
    storageKey: HIDDEN_COLUMNS_KEY,
    defaultHidden: DEFAULT_HIDDEN_COLUMNS,
    migrate: migrateWideColumns
  },
  narrow: { storageKey: PHONE_HIDDEN_COLUMNS_KEY, defaultVisible: PHONE_DEFAULT_COLUMNS },
  onShown: (keys) => loadShownColumns(keys)
})
/** A source skips a hidden column; once it shows again (a toggle, a reset, the other width's memory) it runs now. */
const loadShownColumns = (keys: string[]) => {
  if (keys.some((key) => key === 'usage' || key.startsWith('usage_'))) void liveUsers.refresh('usage')
  if (keys.some((key) => key.startsWith('attr_'))) void liveUsers.refresh('attributes')
  if (keys.includes('balance_platform_quota')) void liveUsers.refresh('quotas')
  if (keys.includes('subscriptions')) void reloadUsers()
  if (keys.includes('groups')) loadAllGroups()
}

// Toggle column visibility
const isForcedVisibleColumn = (key: string) => FORCED_VISIBLE_COLUMNS.has(key)
const toggleColumn = (key: string) => {
  // 强制可见列在加载时会被恢复成可见，这里阻止用户在当前会话隐藏它。
  if (FORCED_VISIBLE_COLUMNS.has(key)) return
  columnVisibility.toggle(key)
  if (key === 'subscriptions' && !isColumnVisible(key)) void reloadUsers()
}
/** This width's columns back to its defaults (the other width keeps its own). */
const resetColumns = () => columnVisibility.reset()

const isColumnVisible = columnVisibility.isVisible
const showColumnSheet = ref(false)
// The sheet belongs to a phone: crossing 768px closes it.
watch(phone, (on) => { if (!on) showColumnSheet.value = false })
// usage 主列或任意 usage_<platform> 子列可见时都需要批量拉取用量数据
// 列 key → 平台名（'usage' 主列汇总所有平台时为 null）
// 显式数组取代 Object.keys()：保证迭代顺序（决定列头排序按钮渲染顺序）
// 不会因 JS 引擎差异或 USAGE_COLUMN_PLATFORMS 属性顺序调整而静默变化。
const USAGE_COLUMN_KEYS: readonly string[] = ['usage', 'usage_anthropic', 'usage_openai', 'usage_gemini', 'usage_antigravity']
const USAGE_COLUMN_PLATFORMS: Record<string, string | null> = {
  usage: null,
  usage_anthropic: 'anthropic',
  usage_openai: 'openai',
  usage_gemini: 'gemini',
  usage_antigravity: 'antigravity'
}
const PLATFORM_USAGE_COLUMNS = USAGE_COLUMN_KEYS.filter((k) => k !== 'usage')
const hasVisibleUsageColumn = computed(
  () => isColumnVisible('usage') || PLATFORM_USAGE_COLUMNS.some((k) => isColumnVisible(k))
)
const hasVisiblePlatformQuotaColumn = computed(() => isColumnVisible('balance_platform_quota'))
const hasVisibleAttributeColumns = computed(() =>
  attributeDefinitions.value.some((def) => def.enabled && isColumnVisible(`attr_${def.id}`))
)

// Filtered columns based on visibility
const columns = computed<Column[]>(() =>
  allColumns.value.filter(col =>
    col.key === 'email' || col.key === 'actions' || isColumnVisible(col.key)
  )
)

const searchQuery = ref('')
const USER_SORT_STORAGE_KEY = 'admin-users-table-sort'
const loadInitialSortState = (): { sort_by: string; sort_order: 'asc' | 'desc' } => {
  const fallback = { sort_by: 'created_at', sort_order: 'desc' as 'asc' | 'desc' }
  const sortable = new Set(['email', 'id', 'username', 'role', 'balance', 'concurrency', 'status', 'last_used_at', 'last_active_at', 'created_at'])
  try {
    const raw = localStorage.getItem(USER_SORT_STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as { key?: string; order?: string }
    const key = typeof parsed.key === 'string' ? parsed.key : ''
    if (!sortable.has(key)) return fallback
    return {
      sort_by: key,
      sort_order: parsed.order === 'asc' ? 'asc' : 'desc'
    }
  } catch {
    return fallback
  }
}
const sortState = reactive(loadInitialSortState())
/** The page's sort, as the table shows it (it owns the sort: the headers follow this). */
const tableSort = computed(() => ({ key: sortState.sort_by, order: sortState.sort_order }))

// Groups data for the groups column and the existing "authorised group" filter (active only)
const allGroups = ref<AdminGroup[]>([])
const loadAllGroups = async () => {
  if (allGroups.value.length > 0) return
  try {
    allGroups.value = await adminAPI.groups.getAll()
  } catch (e) {
    console.error('Failed to load groups:', e)
  }
}

// Groups for the API Key group filter — includes disabled groups so admins can
// filter users whose keys are still bound to a now-disabled group.
const allGroupsForApiKeyFilter = ref<AdminGroup[]>([])
const loadAllGroupsForApiKeyFilter = async () => {
  if (allGroupsForApiKeyFilter.value.length > 0) return
  try {
    allGroupsForApiKeyFilter.value = await adminAPI.groups.getAllIncludingInactive()
  } catch (e) {
    console.error('Failed to load groups for API key filter:', e)
  }
}
// Resolve user's accessible groups: exclusive groups first, then public groups
const getUserGroups = (user: AdminUser) => {
  const exclusive: AdminGroup[] = []
  const publicGroups: AdminGroup[] = []
  for (const g of allGroups.value) {
    if (g.status !== 'active' || g.subscription_type !== 'standard') continue
    if (g.is_exclusive) {
      if (user.allowed_groups?.includes(g.id)) {
        exclusive.push(g)
      }
    } else {
      publicGroups.push(g)
    }
  }
  return { exclusive, publicGroups }
}

const roleFilterOptions = computed(() => [
  { value: '', label: t('admin.users.allRoles') },
  { value: 'admin', label: t('admin.users.admin') },
  { value: 'operator', label: t('admin.users.operator') },
  { value: 'user', label: t('admin.users.user') }
])
const statusFilterOptions = computed(() => [
  { value: '', label: t('admin.users.allStatus') },
  { value: 'active', label: t('common.active') },
  { value: 'disabled', label: t('admin.users.disabled') }
])

// Group filter options: "All Groups" + active exclusive groups (value = group name for fuzzy match)
const groupFilterOptions = computed(() => {
  const options: { value: string; label: string }[] = [
    { value: '', label: t('admin.users.allAuthorizedGroups') }
  ]
  for (const g of allGroups.value) {
    if (g.status !== 'active' || !g.is_exclusive || g.subscription_type !== 'standard') continue
    options.push({ value: g.name, label: g.name })
  }
  return options
})

// API Key group filter options: "All" + groups partitioned by type (value = group id).
// Uses allGroupsForApiKeyFilter which includes disabled groups.
const apiKeyGroupFilterOptions = computed(() =>
  buildApiKeyGroupFilterOptions(allGroupsForApiKeyFilter.value, {
    all: t('admin.users.allApiKeyGroups'),
    exclusive: t('admin.users.apiKeyGroupExclusive'),
    public: t('admin.users.apiKeyGroupPublic'),
    subscription: t('admin.users.apiKeyGroupSubscription'),
    disabled: t('admin.users.apiKeyGroupDisabled'),
  }) as SelectOption[]
)

// Filter values (role, status, and custom attributes)
const filters = reactive({
  role: '',
  status: '',
  group: '',  // group name for fuzzy match, '' = all
  apiKeyGroup: null as number | null  // group id bound to the user's API keys, null = all
})
const activeAttributeFilters = reactive<Record<number, string>>({})

// The column settings from 768px (a popover on the tool row's columns button).
const showColumnDropdown = ref(false)
const columnButtonRef = ref<HTMLElement | null>(null)

// localStorage key of the chosen filter values. Every filter now has a place of its own (the status and the role on
// the tool row, the rest in its "Filters" popover), so the old per-filter visibility setting is gone (batch 3).
const FILTER_VALUES_KEY = 'user-filter-values'

// All filterable attribute definitions (enabled attributes)
const filterableAttributes = computed(() =>
  attributeDefinitions.value.filter(def => def.enabled)
)

// Load saved filters from localStorage
const loadSavedFilters = () => {
  try {
    // Load filter values
    const savedValues = localStorage.getItem(FILTER_VALUES_KEY)
    if (savedValues) {
      const parsed = JSON.parse(savedValues)
      if (parsed.role) filters.role = parsed.role
      if (parsed.status) filters.status = parsed.status
      if (parsed.group) filters.group = parsed.group
      if (typeof parsed.apiKeyGroup === 'number') filters.apiKeyGroup = parsed.apiKeyGroup
      if (parsed.attributes) {
        Object.assign(activeAttributeFilters, parsed.attributes)
      }
    }
  } catch (e) {
    console.error('Failed to load saved filters:', e)
  }
}

// Save filters to localStorage
const saveFiltersToStorage = () => {
  try {
    // Save filter values
    const values = {
      role: filters.role,
      status: filters.status,
      group: filters.group,
      apiKeyGroup: filters.apiKeyGroup,
      attributes: activeAttributeFilters
    }
    localStorage.setItem(FILTER_VALUES_KEY, JSON.stringify(values))
  } catch (e) {
    console.error('Failed to save filters:', e)
  }
}

// Get attribute definition by ID
const getAttributeDefinition = (attrId: number): UserAttributeDefinition | undefined => {
  return attributeDefinitions.value.find(d => d.id === attrId)
}
const getPlatformUsage = (row: LiveUser, platform: string) =>
  row.usage_stats?.by_platform?.find((p) => p.platform === platform)

// 用量列前端排序：DataTable 工作在 server-side-sort 模式，所有 sortable
// 字段都会触发后端查询，而用量列数据是异步批量拉取后再合并到当前页，
// 因此采用独立的前端排序状态对当前页 users 做本地排序。
// 排序状态独立于后端 sortState 持久化；缺失数据按 0 处理（desc 沉底、asc 置顶）。
type UsageMetric = 'today' | 'total'
type UsageSortState = { key: string; metric: UsageMetric; order: 'asc' | 'desc' } | null
const USAGE_SORT_STORAGE_KEY = 'admin-users-usage-sort'
// 列头排序按钮点击后弹出的"今日/近30天"选择菜单，同时只允许一个列展开。
const openUsageSortMenu = ref<string | null>(null)

const loadInitialUsageSort = (): UsageSortState => {
  try {
    const raw = localStorage.getItem(USAGE_SORT_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<{ key: string; metric: string; order: string }>
    if (!parsed.key || !USAGE_COLUMN_KEYS.includes(parsed.key)) return null
    const metric: UsageMetric = parsed.metric === 'total' ? 'total' : 'today'
    const order: 'asc' | 'desc' = parsed.order === 'asc' ? 'asc' : 'desc'
    return { key: parsed.key, metric, order }
  } catch {
    return null
  }
}
const usageSort = ref<UsageSortState>(loadInitialUsageSort())
const persistUsageSort = () => {
  try {
    if (usageSort.value) {
      localStorage.setItem(USAGE_SORT_STORAGE_KEY, JSON.stringify(usageSort.value))
    } else {
      localStorage.removeItem(USAGE_SORT_STORAGE_KEY)
    }
  } catch (e) {
    console.error('Failed to persist usage sort:', e)
  }
}
const clearUsageSort = () => {
  if (!usageSort.value) return
  usageSort.value = null
  openUsageSortMenu.value = null
  persistUsageSort()
}

const isUsageSortActive = (key: string, metric: UsageMetric) =>
  !!usageSort.value && usageSort.value.key === key && usageSort.value.metric === metric
const getUsageSortOrder = (key: string, metric: UsageMetric): 'asc' | 'desc' | null =>
  isUsageSortActive(key, metric) ? usageSort.value!.order : null

// 三态循环：desc → asc → off。选完即关闭菜单（用户大多希望"选中即应用"，
// 想再切换 order 时重新打开菜单点同一项即可）。
const toggleUsageSort = (key: string, metric: UsageMetric) => {
  const cur = usageSort.value
  if (cur && cur.key === key && cur.metric === metric) {
    usageSort.value = cur.order === 'desc' ? { key, metric, order: 'asc' } : null
  } else {
    usageSort.value = { key, metric, order: 'desc' }
  }
  persistUsageSort()
  openUsageSortMenu.value = null
}

// 点击图标本身不触发排序，仅开关菜单；首次排序由用户在菜单内选择 metric 触发（默认 desc，详见 toggleUsageSort）。
const toggleUsageSortMenu = (key: string) => {
  openUsageSortMenu.value = openUsageSortMenu.value === key ? null : key
}

const getUsageValue = (row: LiveUser, key: string, metric: UsageMetric): number => {
  const stats = row.usage_stats
  if (!stats) return 0
  const platform = USAGE_COLUMN_PLATFORMS[key]
  if (platform === null) {
    return metric === 'today' ? stats.today_actual_cost ?? 0 : stats.total_actual_cost ?? 0
  }
  const p = stats.by_platform?.find((x) => x.platform === platform)
  if (!p) return 0
  return metric === 'today' ? p.today_actual_cost ?? 0 : p.total_actual_cost ?? 0
}

// The current-page usage sort is the live engine's local sort: it runs when the user picks it, on every later page
// and once more when a new page's usage lands; passive updates never re-order (spec 8.4a). Rows whose usage has not
// arrived count as 0; equal values keep the server's order.
const usageComparator = (s: NonNullable<UsageSortState>) => (a: LiveUser, b: LiveUser) => {
  const av = getUsageValue(a, s.key, s.metric)
  const bv = getUsageValue(b, s.key, s.metric)
  return s.order === 'asc' ? av - bv : bv - av
}


const handleSelectedKeysUpdate = (keys: Array<string | number>) => {
  const ids = keys.filter((key): key is number => typeof key === 'number')
  // Operators never select rows they cannot act on (admins, operators, themselves),
  // so bulk actions never send a target the backend refuses.
  setSelectedIds(isSuperAdmin.value ? ids : ids.filter((id) => {
    const row = users.value.find((user) => user.id === id)
    return !row || canActOn(row)
  }))
}

const getUserSelectionLabel = (user: AdminUser) =>
  t('admin.users.bulkLimits.selectUser', { email: user.email })

// User attribute definitions and values
const attributeDefinitions = ref<UserAttributeDefinition[]>([])
const pagination = reactive({
  page: 1,
  page_size: getPersistedPageSize()
})

const showCreateModal = ref(false)
const showEditModal = ref(false)
const showBulkEditModal = ref(false)
const showDeleteDialog = ref(false)
const bulkDeleteIds = ref<number[]>([])
const bulkDeleting = ref(false)
const bulkStatusTarget = ref<'active' | 'disabled' | null>(null)
const bulkStatusIds = ref<number[]>([])
const bulkStatusUpdating = ref(false)
const showApiKeysModal = ref(false)
const showAttributesModal = ref(false)
const showPlatformQuotaModal = ref(false)
const editingUser = ref<AdminUser | null>(null)
const deletingUser = ref<AdminUser | null>(null)
const viewingUser = ref<AdminUser | null>(null)
const platformQuotaUser = ref<AdminUser | null>(null)

const handlePlatformQuota = (user: AdminUser) => {
  if (!canReadRow(user)) return
  platformQuotaUser.value = user
  showPlatformQuotaModal.value = true
}

const closePlatformQuotaModal = () => {
  showPlatformQuotaModal.value = false
  platformQuotaUser.value = null
}
// The list is a live table (spec 8.5): balance, current concurrency and last activity come from the page fetched again
// with the same query every 10 s, which also counts rows that appeared or went (liveUsers.pending: the changes pill,
// taken in by liveUsers.applyPending). Usage is a 30 s partial source; platform quotas (one request per user) and
// attribute values run after each load and on refresh only. The 10 s re-fetch of the current page is also the
// membership check: under a fast-changing server-side sort a row may drift off the current page between two checks,
// and it shows dimmed until the next active load.
type LiveUser = AdminUser & {
  usage_stats?: BatchUserUsageStats
  platform_quotas?: PlatformQuotaItem[]
  attribute_values?: Record<number, string>
}
const userListFilters = () => {
  const attrFilters: Record<number, string> = {}
  for (const [attrId, value] of Object.entries(activeAttributeFilters)) {
    if (value) attrFilters[Number(attrId)] = value
  }
  return {
    role: filters.role as any,
    status: filters.status as any,
    search: searchQuery.value || undefined,
    group_name: filters.group || undefined,
    api_key_group_id: filters.apiKeyGroup ?? undefined,
    attributes: Object.keys(attrFilters).length > 0 ? attrFilters : undefined,
    // 始终请求 subscriptions：列隐藏时仍需用于 UserPlatformQuotaModal 的 active-subscription 警示 banner
    include_subscriptions: true,
    sort_by: sortState.sort_by,
    sort_order: sortState.sort_order
  }
}
// Operators only read the users they may view (not admins, other operators or themselves).
const readableIds = (ids: number[]) => {
  if (isSuperAdmin.value) return ids
  const readable = new Set(users.value.filter(canReadRow).map((user) => user.id))
  return ids.filter((id) => readable.has(id))
}
/** Page count as the server reports it, for keeping a page change in range. */
let serverPages = 0
/** The page's rows beat: the current page fetched again (the bar's live switch and "updated at"). */
const USER_BEAT_MS = 10_000
/** When the page last came back from the server (each load and each beat): the bar's "updated at". */
const syncedAt = ref<number | null>(null)
const liveUsers = useLiveTable<LiveUser>({
  getId: (user) => user.id,
  fetchPage: async (signal) => {
    const page = await adminAPI.users.list(pagination.page, pagination.page_size, userListFilters(), { signal })
    serverPages = page.pages
    syncedAt.value = Date.now()
    return page
  },
  membershipIntervalMs: USER_BEAT_MS,
  // A row whose status or role no longer matches the filter stays in place, dimmed.
  matches: (user) => (!filters.status || user.status === filters.status) && (!filters.role || user.role === filters.role),
  sources: [
    {
      name: 'usage',
      intervalMs: 30_000,
      fetch: async (ids) => {
        // Needed while a usage column shows, or while the page's own usage sort orders the rows (its column may be
        // hidden, as on a phone).
        if (!hasVisibleUsageColumn.value && !usageSort.value) return []
        const userIds = ids.map(Number)
        const { stats } = await adminAPI.dashboard.getBatchUsersUsage(userIds)
        return userIds.map((id) => [id, { usage_stats: userUsageOrDefault(id, stats?.[id]) }] as const)
      }
    },
    {
      name: 'quotas',
      intervalMs: 0,
      fetch: async (ids, signal) => {
        if (!hasVisiblePlatformQuotaColumn.value) return []
        // 无批量端点：逐个拉取，分块并发（每批 6），批间检查中止，避免大 pageSize 时请求洪峰
        const quotaIds = readableIds(ids.map(Number))
        const patches: Array<readonly [number, Partial<LiveUser>]> = []
        const CHUNK = 6
        for (let i = 0; i < quotaIds.length && !signal.aborted; i += CHUNK) {
          const chunk = quotaIds.slice(i, i + CHUNK)
          const results = await Promise.allSettled(chunk.map((id) => adminAPI.users.getPlatformQuotas(id)))
          results.forEach((r, idx) => {
            if (r.status === 'fulfilled') patches.push([chunk[idx], { platform_quotas: r.value.platform_quotas || [] }])
          })
        }
        return patches
      }
    },
    {
      name: 'attributes',
      intervalMs: 0,
      fetch: async (ids): Promise<LivePatches<LiveUser>> => {
        if (attributeDefinitions.value.length === 0 || !hasVisibleAttributeColumns.value) return []
        const attributeUserIds = readableIds(ids.map(Number))
        if (attributeUserIds.length === 0) return []
        const response = await adminAPI.userAttributes.getBatchUserAttributes(attributeUserIds)
        const values = response.attributes ?? {}
        return attributeUserIds.map((id) => [id, { attribute_values: values[id] ?? {} }] as const)
      }
    }
  ]
})
const { rows: users, loading, total: usersTotal, pending, status: liveStatus } = liveUsers
const changesText = (n: string) => t('common.pendingChanges.changes', { n })
const {
  selectedIds,
  selectedCount,
  setSelectedIds,
  clear: clearSelection,
  removeMany: removeSelectedIds
} = useTableSelection<AdminUser>({
  rows: users,
  getId: (user) => user.id
})
const usersTableRef = ref<InstanceType<typeof DataTable> | null>(null)

// The phone's tools menu ("⋯") is a sub-layer like the row menu: Escape closes it and gives focus back to its button, a dialog it
// opens closes it, a press outside closes it (handleClickOutside). It closes when the last row is unticked.
const bulkMenuOpen = ref(false)
const bulkRootRef = ref<HTMLElement | null>(null)
const bulkButtonRef = ref<HTMLButtonElement | null>(null)
const bulkMenuRef = ref<HTMLElement | null>(null)
const bulkMenuLayer = useOverlayLayer(bulkMenuOpen, {
  root: bulkMenuRef,
  modal: false,
  floor: 9999,
  onEscape: () => {
    bulkMenuOpen.value = false
    bulkButtonRef.value?.focus({ preventScroll: true })
  },
  onCovered: () => { bulkMenuOpen.value = false }
})
// The phone's "⋯" menu holds the attributes config too and stays open with nothing ticked, its bulk items disabled.
// Wider, or on leaving the phone layout, nothing ticked closes it: the wide bulk button is disabled then and could not.
watch([selectedCount, phone], ([count, isPhone]) => {
  if (count === 0 && !isPhone) bulkMenuOpen.value = false
})
const userRowClass = (row: LiveUser) => ({
  'opacity-60': liveUsers.transitioning.value || liveUsers.isDimmed(row.id),
  'is-active': drawer.open && drawer.id === row.id
})

// ---- The floating bar: "updated at", the live switch, the chosen filters as chips, the bulk bar ----
const barStamp = computed(() =>
  syncedAt.value === null
    ? null
    : { time: stampTime(new Date(syncedAt.value)), tip: t('admin.usersDesk.stampTip'), tone: liveStatus.value === 'stale' ? ('warn' as const) : undefined }
)
const setLive = (on: boolean) => (on ? liveUsers.resume() : liveUsers.pause())
const bulkOn = computed(() => canManage.value && selectedCount.value > 0)
const barChips = computed<BarChip[]>(() => filterTags.value.map((tag) => ({ key: tag.key, label: tag.label, value: tag.text })))
/** The page's rows on the tool row: "21–40 / 128". */
const pageRange = computed(() => {
  const count = users.value.length
  const from = count ? (pagination.page - 1) * pagination.page_size + 1 : 0
  return { from, to: count ? from + count - 1 : 0, total: usersTotal.value }
})
const onSearchInput = (value: string) => {
  searchQuery.value = value
  handleSearch()
}

// ---- The paper: from 1024px the page scrolls and the header sticks under the bar while the table fits ----
const tableAreaRef = ref<HTMLElement | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => usersTableRef.value?.tableWrapperEl ?? null, desktop })

// ---- The user drawer: a row opens it, the row stays marked; previous / next walk the page's rows ----
const drawer = reactive<{ open: boolean; id: number | null; tab: UserDrawerTab }>({ open: false, id: null, tab: 'overview' })
const drawerUser = computed(() => (drawer.id === null ? null : users.value.find((user) => user.id === drawer.id) ?? liveUsers.record(drawer.id) ?? null))
const rowIds = computed(() => users.value.map((user) => user.id))
const closeDrawerThen = (next: () => void) => {
  drawer.open = false
  next()
}
/** A click on a control in a row (a check box, a button, a link) is that control's, not the row's. */
let rowClickOnControl = false
const noteRowClickTarget = (event: MouseEvent) => {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [data-stop], .dt-select')
}
const onRowClick = (row: LiveUser) => {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  if (!canReadRow(row)) return
  drawer.id = row.id
  drawer.tab = 'overview'
  drawer.open = true
}
/** A quick edit saved in the drawer: the row takes the answer's fields at once, the page reloads behind it. */
const handleDrawerSaved = (patch: Partial<AdminUser> & { id: number }) => {
  liveUsers.mergeRows([[patch.id, patch as Partial<LiveUser>]])
  void reloadUsers()
}
/** The drawer's links to the page's dialogs: the drawer closes first (as the accounts page does). */
const onDrawerOpen = (action: UserDrawerAction, user: AdminUser) =>
  closeDrawerThen(() => {
    if (action === 'apiKeys') handleViewApiKeys(user)
    else if (action === 'groups') handleAllowedGroups(user)
    else if (action === 'deposit') handleDeposit(user)
    else if (action === 'withdraw') handleWithdraw(user)
    else if (action === 'quota') handlePlatformQuota(user)
    else handleBalanceHistory(user)
  })
watch(usageSort, (sort, previous) => {
  // A usage sort the user picks starts from the first row (spec 8.4a); the first run applies the stored one.
  if (previous !== undefined) paper.scrollToList(() => usersTableRef.value?.scrollToTop?.())
  liveUsers.sortBy(sort ? usageComparator(sort) : null)
}, { immediate: true })

const showLoadError = (error: any) => {
  appStore.showError(error?.response?.data?.detail || error?.message || t('admin.users.failedToLoad'))
  console.error('Error loading users:', error)
}
/** A silent reload: the rows stay on screen and are replaced in place. */
const reloadUsers = () => liveUsers.reload().catch(showLoadError)
const applyPending = () => liveUsers.applyPending().catch(showLoadError)
/** The manual refresh button. */
const refreshUsers = () => reloadUsers()
/** A filter or search change: back to the first row (the paper's head under the bar when the page scrolls), then reload. */
const applyUserFilters = () => {
  paper.scrollToList(() => usersTableRef.value?.scrollToTop())
  return reloadUsers()
}

// Action Menu State
const activeMenuId = ref<number | null>(null)
/** The user whose row menu is open. */
const menuUser = computed(() => (activeMenuId.value === null ? null : users.value.find((user) => user.id === activeMenuId.value) ?? null))
const menuPosition = ref<{ top: number; left: number } | null>(null)
// A sub-layer of the overlay stack (design spec 0.2): while open, Escape closes it before the layer or page
// below, re-renders below keep their hands off its focus, and a dialog opening above closes it.
const actionMenuRef = ref<HTMLElement | null>(null)
const actionMenuLayer = useOverlayLayer(() => activeMenuId.value !== null && !!menuPosition.value, { root: actionMenuRef, modal: false, floor: 9999, onEscape: () => closeActionMenu() })

/** Where the row's menu was opened: its "⋯" (a phone centres the menu on it) or the click (wider screens). */
let menuAnchor: { rect: DOMRect; x: number; y: number } | null = null
/** Set when the menu is taller than the room on screen: it scrolls inside itself. */
const menuMaxHeight = ref<number | null>(null)
const MENU_PADDING = 8
/** Places the open menu by its real size (a super admin's has nine items), inside the screen, after it renders. */
const placeActionMenu = () => {
  const menu = actionMenuRef.value
  const anchor = menuAnchor
  if (!menu || !anchor) return
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const room = viewportHeight - MENU_PADDING * 2
  const height = Math.min(menu.scrollHeight, room)
  const width = menu.offsetWidth
  const clampLeft = (left: number) => Math.max(MENU_PADDING, Math.min(left, viewportWidth - width - MENU_PADDING))
  let left: number
  let top: number
  if (viewportWidth < 768) {
    // 居中于按钮；优先显示在下方，放不下就在上方，都放不下就贴着视口
    left = clampLeft(anchor.rect.left + anchor.rect.width / 2 - width / 2)
    const below = anchor.rect.bottom + 4
    const above = anchor.rect.top - height - 4
    top = below + height <= viewportHeight - MENU_PADDING ? below : above >= MENU_PADDING ? above : viewportHeight - MENU_PADDING - height
  } else {
    left = clampLeft(anchor.x - width)
    top = Math.min(anchor.y, viewportHeight - MENU_PADDING - height)
  }
  menuPosition.value = { top: Math.max(MENU_PADDING, top), left }
  menuMaxHeight.value = menu.scrollHeight > room ? room : null
}

const openActionMenu = (user: AdminUser, e: MouseEvent) => {
  if (activeMenuId.value === user.id) {
    closeActionMenu()
    return
  }
  const target = e.currentTarget as HTMLElement
  if (!target) {
    closeActionMenu()
    return
  }
  const rect = target.getBoundingClientRect()
  menuAnchor = { rect, x: e.clientX || rect.right, y: e.clientY || rect.bottom }
  // Drawn first where the click was, then placed by its real height once it is there.
  menuMaxHeight.value = null
  menuPosition.value = { top: rect.bottom + 4, left: Math.max(MENU_PADDING, rect.left) }
  activeMenuId.value = user.id
  void nextTick(placeActionMenu)
}

const closeActionMenu = () => {
  activeMenuId.value = null
  menuPosition.value = null
  menuMaxHeight.value = null
  menuAnchor = null
}

// Close menu when clicking outside
const handleClickOutside = (event: MouseEvent) => {
  const target = event.target as HTMLElement
  if (!target.closest('.action-menu-trigger') && !target.closest('.action-menu-content')) {
    closeActionMenu()
  }
  if (bulkRootRef.value && !bulkRootRef.value.contains(target)) {
    bulkMenuOpen.value = false
  }
  // Close usage sort dropdown when clicking outside any usage-sort-trigger
  if (openUsageSortMenu.value !== null && !target.closest('.usage-sort-trigger')) {
    openUsageSortMenu.value = null
  }
}

// Allowed groups modal state
const showAllowedGroupsModal = ref(false)
const allowedGroupsUser = ref<AdminUser | null>(null)

// An exclusive groups cell's menu (its count opens it): a group picked there is replaced (GroupReplaceModal).
const expandedGroup = ref<{ userId: number; anchor: HTMLElement } | null>(null)
const toggleExpandedGroup = (user: AdminUser, event: MouseEvent) => {
  expandedGroup.value = expandedGroup.value?.userId === user.id ? null : { userId: user.id, anchor: event.currentTarget as HTMLElement }
}
const expandedGroupUser = computed(() => (expandedGroup.value ? users.value.find((user) => user.id === expandedGroup.value!.userId) ?? null : null))
const expandedGroupItems = computed<MenuItem[]>(() =>
  expandedGroupUser.value ? getUserGroups(expandedGroupUser.value).exclusive.map((group) => ({ key: String(group.id), label: group.name, icon: 'swap' as const })) : []
)
const onExpandedGroupPick = (item: MenuItem) => {
  const user = expandedGroupUser.value
  const group = user ? getUserGroups(user).exclusive.find((g) => String(g.id) === item.key) : undefined
  if (user && group) openGroupReplace(user, group)
}

// Group replace modal state
const showGroupReplaceModal = ref(false)
const groupReplaceUser = ref<AdminUser | null>(null)
const groupReplaceOldGroup = ref<{ id: number; name: string } | null>(null)

// Balance (Deposit/Withdraw) modal state
const showBalanceModal = ref(false)
const balanceUser = ref<AdminUser | null>(null)
const balanceOperation = ref<'add' | 'subtract'>('add')

// Balance History modal state
const showBalanceHistoryModal = ref(false)
const balanceHistoryUser = ref<AdminUser | null>(null)

// 计算剩余天数
const getDaysRemaining = (expiresAt: string): number => {
  const now = new Date()
  const expires = new Date(expiresAt)
  const diffMs = expires.getTime() - now.getTime()
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24))
}

const loadAttributeDefinitions = async () => {
  try {
    attributeDefinitions.value = await adminAPI.userAttributes.listEnabledDefinitions()
  } catch (e) {
    console.error('Failed to load attribute definitions:', e)
  }
}

// Handle attributes modal close - reload definitions and users
const handleAttributesModalClose = async () => {
  showAttributesModal.value = false
  await loadAttributeDefinitions()
  void reloadUsers()
}

const handleBulkLimitsSuccess = async () => {
  clearSelection()
  await reloadUsers()
}

let searchTimeout: ReturnType<typeof setTimeout>
const handleSearch = () => {
  clearTimeout(searchTimeout)
  searchTimeout = setTimeout(() => {
    pagination.page = 1
    void applyUserFilters()
  }, 300)
}

const handlePageChange = (page: number) => {
  // 确保页码在有效范围内
  const validPage = Math.max(1, Math.min(page, serverPages || 1))
  pagination.page = validPage
  paper.scrollToList(() => usersTableRef.value?.scrollToTop())
  void reloadUsers()
}

const handlePageSizeChange = (pageSize: number) => {
  pagination.page_size = pageSize
  pagination.page = 1
  void reloadUsers()
}

const handleSort = (key: string, order: 'asc' | 'desc') => {
  clearUsageSort()
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  void reloadUsers()
}

// Filter helpers
const getAttributeDefinitionName = (attrId: number): string => {
  const def = attributeDefinitions.value.find(d => d.id === attrId)
  return def?.name || String(attrId)
}

const updateAttributeFilter = (attrId: number, value: string) => {
  activeAttributeFilters[attrId] = value
}

// Apply filter and save to localStorage
const applyFilter = () => {
  saveFiltersToStorage()
  void applyUserFilters()
}

// ---- The filters: the tool row and its popover from 768px, a phone's sheet and tags (mobile list plan) ----
type SheetFilterKey = 'role' | 'status' | 'group' | 'apiKeyGroup'
const setSheetFilter = (key: SheetFilterKey, value: string | number | boolean | null) => {
  if (key === 'apiKeyGroup') filters.apiKeyGroup = value === '' || value === null || typeof value === 'boolean' ? null : Number(value)
  else filters[key] = value === null || typeof value === 'boolean' ? '' : String(value)
  pagination.page = 1
  applyFilter()
}
/** The tool row's filters: the same as the sheet's. */
const setToolFilter = setSheetFilter
/** The status as segments on the tool row: all, active, disabled. */
const statusSegments = computed(() => [
  { value: '', label: t('admin.listDesk.all') },
  { value: 'active', label: t('common.active') },
  { value: 'disabled', label: t('admin.users.disabled') }
])
/** How many of the popover's filters are set (the authorised group, the key group, the attributes). */
const moreFilterCount = computed(() => filterTags.value.filter((tag) => tag.key !== 'role' && tag.key !== 'status').length)
const setSheetAttribute = (attrId: number, value: string, apply: boolean) => {
  updateAttributeFilter(attrId, value)
  if (!apply) return
  clearTimeout(attributeTyping)
  pagination.page = 1
  applyFilter()
}
/** Typing in a sheet's text field keeps the text (the same field from 768px shows it) and applies it shortly after. */
let attributeTyping: ReturnType<typeof setTimeout> | undefined
const typeSheetAttribute = (attrId: number, value: string) => {
  setSheetAttribute(attrId, value, false)
  clearTimeout(attributeTyping)
  attributeTyping = setTimeout(() => {
    pagination.page = 1
    applyFilter()
  }, 300)
}
const optionLabel = (options: { value: unknown; label: string }[], value: unknown) =>
  options.find((option) => option.value === value)?.label ?? String(value)
/** The chosen filters: the "Filters n" count and the phone's removable tags. */
const filterTags = computed(() => {
  const tags: { key: string; label: string; text: string }[] = []
  if (filters.role) tags.push({ key: 'role', label: t('admin.users.columns.role'), text: optionLabel(roleFilterOptions.value, filters.role) })
  if (filters.status) tags.push({ key: 'status', label: t('admin.users.columns.status'), text: optionLabel(statusFilterOptions.value, filters.status) })
  if (filters.group) tags.push({ key: 'group', label: t('admin.users.authorizedGroupFilter'), text: filters.group })
  if (filters.apiKeyGroup !== null) tags.push({ key: 'apiKeyGroup', label: t('admin.users.apiKeyGroupFilter'), text: optionLabel(apiKeyGroupFilterOptions.value, filters.apiKeyGroup) })
  for (const [id, value] of Object.entries(activeAttributeFilters)) {
    if (!value) continue
    const def = getAttributeDefinition(Number(id))
    tags.push({ key: `attr_${id}`, label: getAttributeDefinitionName(Number(id)), text: def?.options ? optionLabel(def.options, value) : value })
  }
  return tags
})
const clearFilterValue = (key: string) => {
  if (key === 'apiKeyGroup') filters.apiKeyGroup = null
  else if (key === 'role' || key === 'status' || key === 'group') filters[key] = ''
  else if (key.startsWith('attr_')) activeAttributeFilters[Number(key.slice(5))] = ''
}
const removeFilterTag = (key: string) => {
  clearFilterValue(key)
  pagination.page = 1
  applyFilter()
}
/** The sheet's "Clear all": every chosen value goes, the filters stay where they are shown. */
const clearAllFilters = () => {
  for (const tag of filterTags.value) clearFilterValue(tag.key)
  pagination.page = 1
  applyFilter()
}
const columnLabel = (key: string) => allColumns.value.find((column) => column.key === key)?.label ?? key
/**
 * The sort, in the toolbar while its column is hidden (a phone's defaults hide "created"): the page's own usage sort
 * when it is on, else the server's.
 */
const sortHint = computed(() => {
  const usage = usageSort.value
  if (usage) {
    if (isColumnVisible(usage.key)) return null
    return { label: `${columnLabel(usage.key)} · ${usage.metric === 'today' ? t('admin.users.today') : t('admin.users.total')}`, order: usage.order }
  }
  return columns.value.some((column) => column.key === sortState.sort_by) ? null : { label: columnLabel(sortState.sort_by), order: sortState.sort_order }
})

const handleEdit = (user: AdminUser) => {
  editingUser.value = user
  showEditModal.value = true
}

const closeEditModal = () => {
  showEditModal.value = false
  editingUser.value = null
}

const handleToggleStatus = async (user: AdminUser) => {
  const newStatus = user.status === 'active' ? 'disabled' : 'active'
  try {
    // The row shows the new status at once and the field is locked: no list answer sent before the change lands
    // writes it; a failure rolls it back.
    await liveUsers.edit(user.id, 'status', newStatus, async () => {
      const updated = await adminAPI.users.toggleStatus(user.id, newStatus)
      // 更新接口的响应不含 current_concurrency、subscriptions 等列表专属字段，只回写状态相关字段。
      return { status: updated.status, updated_at: updated.updated_at }
    })
    appStore.showSuccess(
      newStatus === 'active' ? t('admin.users.userEnabled') : t('admin.users.userDisabled')
    )
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.users.failedToToggle'))
    console.error('Error toggling user status:', error)
  }
}

const handleViewApiKeys = (user: AdminUser) => {
  viewingUser.value = user
  showApiKeysModal.value = true
}

const closeApiKeysModal = () => {
  showApiKeysModal.value = false
  viewingUser.value = null
}

const handleAllowedGroups = (user: AdminUser) => {
  allowedGroupsUser.value = user
  showAllowedGroupsModal.value = true
}

const closeAllowedGroupsModal = () => {
  showAllowedGroupsModal.value = false
  allowedGroupsUser.value = null
}

const openGroupReplace = (user: AdminUser, group: { id: number; name: string }) => {
  expandedGroup.value = null
  groupReplaceUser.value = user
  groupReplaceOldGroup.value = group
  showGroupReplaceModal.value = true
}

const closeGroupReplaceModal = () => {
  showGroupReplaceModal.value = false
  groupReplaceUser.value = null
  groupReplaceOldGroup.value = null
}

const handleDelete = (user: AdminUser) => {
  deletingUser.value = user
  showDeleteDialog.value = true
}

const confirmDelete = async () => {
  if (!deletingUser.value) return
  try {
    const deletedId = deletingUser.value.id
    await adminAPI.users.delete(deletedId)
    appStore.showSuccess(t('common.success'))
    showDeleteDialog.value = false
    deletingUser.value = null
    liveUsers.remove(deletedId)
    removeSelectedIds([deletedId])
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.users.failedToDelete'))
    console.error('Error deleting user:', error)
  }
}

const confirmBulkDelete = async () => {
  const ids = bulkDeleteIds.value
  bulkDeleteIds.value = []
  bulkDeleting.value = true
  const deletedIds: number[] = []
  for (const id of ids) {
    try {
      await adminAPI.users.delete(id)
      deletedIds.push(id)
      liveUsers.remove(id) // off the page at once; the reload below follows
    } catch (error) {
      console.error('Error deleting user:', error)
    }
  }
  removeSelectedIds(deletedIds)
  if (deletedIds.length > 0) {
    appStore.showSuccess(t('admin.users.bulkDelete.success', { count: deletedIds.length }))
    pagination.page = 1
  }
  const failed = ids.length - deletedIds.length
  if (failed > 0) appStore.showError(t('admin.users.bulkDelete.failed', { count: failed }))
  await reloadUsers()
  bulkDeleting.value = false
}

// 与后端 batch-status 的单次上限一致。
const MAX_BULK_STATUS_USER_IDS = 500

const openBulkStatus = (status: 'active' | 'disabled') => {
  if (selectedIds.value.length > MAX_BULK_STATUS_USER_IDS) {
    appStore.showError(t('admin.users.bulkLimits.selectionLimit', { max: MAX_BULK_STATUS_USER_IDS }))
    return
  }
  bulkStatusIds.value = [...selectedIds.value]
  bulkStatusTarget.value = status
}

const closeBulkStatus = () => {
  bulkStatusTarget.value = null
  bulkStatusIds.value = []
}

const confirmBulkStatus = async () => {
  const status = bulkStatusTarget.value
  const ids = bulkStatusIds.value
  closeBulkStatus()
  if (!status || ids.length === 0) return
  bulkStatusUpdating.value = true
  try {
    const { affected, skipped } = await adminAPI.users.batchUpdateStatus({ user_ids: ids, status })
    appStore.showSuccess(
      status === 'disabled'
        ? t('admin.users.bulkStatus.disableSuccess', { count: affected })
        : t('admin.users.bulkStatus.enableSuccess', { count: affected })
    )
    if (skipped > 0) appStore.showInfo(t('admin.users.bulkStatus.skipped', { count: skipped }))
    clearSelection()
    await reloadUsers()
  } catch (error) {
    // 失败时保留选中，便于直接重试。
    appStore.showError(extractApiErrorMessage(error, t('admin.users.bulkStatus.failed')))
    console.error('Error updating user status in bulk:', error)
  } finally {
    bulkStatusUpdating.value = false
  }
}

const handleDeposit = (user: AdminUser) => {
  balanceUser.value = user
  balanceOperation.value = 'add'
  showBalanceModal.value = true
}

const handleWithdraw = (user: AdminUser) => {
  balanceUser.value = user
  balanceOperation.value = 'subtract'
  showBalanceModal.value = true
}

const closeBalanceModal = () => {
  showBalanceModal.value = false
  balanceUser.value = null
}

const handleBalanceHistory = (user: AdminUser) => {
  if (!canReadRow(user)) return
  balanceHistoryUser.value = user
  showBalanceHistoryModal.value = true
}

const closeBalanceHistoryModal = () => {
  showBalanceHistoryModal.value = false
  balanceHistoryUser.value = null
}

// Handle deposit from balance history modal
const handleDepositFromHistory = () => {
  if (balanceHistoryUser.value) {
    handleDeposit(balanceHistoryUser.value)
  }
}

// Handle withdraw from balance history modal
const handleWithdrawFromHistory = () => {
  if (balanceHistoryUser.value) {
    handleWithdraw(balanceHistoryUser.value)
  }
}

// 滚动时关闭菜单
const handleScroll = () => {
  closeActionMenu()
}

onMounted(async () => {
  await loadAttributeDefinitions()
  loadSavedFilters()
  void reloadUsers()
  // The groups column, the drawer and the filters' lists.
  loadAllGroups()
  loadAllGroupsForApiKeyFilter()
  document.addEventListener('click', handleClickOutside)
  window.addEventListener('scroll', handleScroll, true)
})

onUnmounted(() => {
  clearTimeout(attributeTyping)
  document.removeEventListener('click', handleClickOutside)
  window.removeEventListener('scroll', handleScroll, true)
  clearTimeout(searchTimeout)
})
</script>

<style scoped>
@reference "../../style.css";

/* A phone's "⋯": a 40px square centred in the 44px frozen column. */
.users-more {
  display: flex;
  justify-content: center;
}
.users-more__btn {
  display: inline-grid;
  width: 40px;
  height: 40px;
  place-items: center;
  border-radius: var(--radius-md);
  color: var(--color-text-secondary);
}
.users-more__btn.is-open,
.users-more__btn:hover {
  background: var(--color-bg-control-hover);
  color: var(--color-text-primary);
}
/* On touch every menu and popover list of the page (the row's, the usage sort's, the bulk one, the filter and column
   settings): 40px items, 8px apart. */
@media (pointer: coarse) {
  .users-menu {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .users-menu > button {
    min-height: 40px;
  }
  .users-sheet__input {
    min-height: 40px;
    font-size: 16px;
  }
  .users-ops {
    gap: 8px;
  }
  .users-ops > button {
    min-width: 40px;
    min-height: 40px;
  }
  /* The balance (its history) and "Deposit", 8px apart. */
  .users-balance {
    min-width: 40px;
    min-height: 40px;
  }
  /* The usage columns' own sort (today / 30 days) and its menu. */
  .usage-sort-trigger > button {
    min-width: 40px;
    min-height: 40px;
    justify-content: center;
  }
}
/* A phone's filter sheet: one field per filter, its name above it. */
.users-sheet__field {
  display: grid;
  gap: 6px;
  margin-bottom: 16px;
}
.users-sheet__k {
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
  font-weight: var(--font-weight-medium);
}
/* The chosen filters as tags on a phone, removed with their "x". */
.users-tag {
  display: inline-flex;
  max-width: 100%;
  min-height: 32px;
  align-items: center;
  gap: 2px;
  padding-left: 10px;
  border: 1px solid var(--color-line-control);
  border-radius: var(--radius-full);
  background: var(--color-bg-control);
  color: var(--color-text-primary);
  font-size: var(--font-size-small);
}
.users-tag__k {
  color: var(--color-text-secondary);
}
.users-tag__v {
  min-width: 0;
  overflow-wrap: anywhere;
}
.users-tag__x {
  display: inline-grid;
  width: 32px;
  height: 32px;
  flex: none;
  place-items: center;
  border-radius: var(--radius-full);
  color: var(--color-text-muted);
}
@media (pointer: coarse) {
  .users-tag {
    min-height: 40px;
  }
  .users-tag__x {
    width: 40px;
    height: 40px;
  }
}
/* A phone's column settings: one row per column, 44px to hit. */
.users-colsheet {
  display: grid;
  gap: 8px;
  margin: 0 -8px;
}
.users-colsheet__item,
.users-colsheet__reset {
  display: flex;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 8px;
  border-radius: var(--radius-md);
  color: var(--color-text-primary);
  font-size: var(--font-size-body);
  text-align: left;
}
.users-colsheet__item:disabled {
  color: var(--color-text-muted);
}
.users-colsheet__reset {
  color: theme('colors.primary.600');
}
:global(.dark) .users-colsheet__reset {
  color: theme('colors.primary.400');
}
/* The identity column from 768px: 240px at most (a phone has the shared clamp). */
@media (min-width: 768px) {
  .users-identity {
    max-width: 15rem;
  }
}
/* A phone's search hint is the short one: with touch, where the field is 16px, it is 14px, and on a phone, where the
   field has 151px at 390, 12px (147px; 133px in English). Only the hint shrinks: typed text stays 16px on touch, so
   the browser does not zoom in. */
@media (pointer: coarse) {
  .users-search::placeholder {
    font-size: 14px;
  }
}
@media (max-width: 767px) {
  .users-search::placeholder {
    font-size: 12px;
  }
}
/* ---- Batch 3: the tool row's role list, the bulk bar, the cells, the pops ---- */
.ud-role {
  width: 120px;
  flex: none;
}
.ud-bulk {
  display: flex;
  align-items: center;
  gap: 4px;
}
.ud-bulk__sep {
  width: 1px;
  height: 18px;
  margin: 0 4px;
  background: var(--line);
}
.ud-bulk__danger {
  color: var(--err-ink);
}
/* Below 1280px the floating bar is narrow: the bulk actions keep their words and drop their icons. */
@media (max-width: 1279px) {
  .ud-bulk .btn svg {
    display: none;
  }
}
/* The identity from 768px: the address whole (it breaks at its "@" or anywhere), at most 300px. */
.ud-identity {
  max-width: 300px;
}
.ud-wrap {
  overflow-wrap: anywhere;
}
.ud-attr {
  display: block;
  max-width: 240px;
}
.ud-notes {
  display: block;
  max-width: 260px;
  color: var(--ink-2);
  font-size: var(--fs-small);
  line-height: 18px;
  white-space: normal;
}
.ud-role-text {
  color: var(--ink-2);
  white-space: nowrap;
}
.ud-role-text.is-staff {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.ud-groups .ld-link.is-open {
  text-decoration-color: var(--ink-2);
}
/* "Deposit" under the balance: a quiet text button, its ink only. */
.ud-mini {
  padding: 0;
  border: 0;
  background: none;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  line-height: 16px;
  cursor: pointer;
}
.ud-mini:hover {
  color: var(--ink-1);
}
.ud-mini:focus-visible {
  border-radius: var(--r-ctl);
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
/* The usage columns' sort trigger in their header. */
.ud-usort {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--ink-3);
  font: inherit;
  cursor: pointer;
}
.ud-usort:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.ud-usort.is-on {
  color: var(--ink-1);
}
.ud-usort:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
/* The pops the page places itself (theme/kit.css .pop is fixed): in place under their button, or at a point. */
.ud-pop {
  min-width: 176px;
}
.ud-pop--right {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  left: auto;
}
.ud-pop--in-head {
  z-index: 230;
  min-width: 140px;
  font-size: var(--fs-small);
  font-weight: var(--fw-regular, 400);
  text-transform: none;
}
.ud-pop--fixed {
  position: fixed;
  width: 208px;
}
.ud-pop__caption {
  margin: 2px 10px 4px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
/* The column settings: a ticked column is told by its check alone (12.6-5). */
.ud-cols {
  max-height: 360px;
  overflow-y: auto;
}
.ud-cols__item {
  justify-content: space-between;
}
.ud-cols__item:disabled {
  color: var(--ink-4);
  cursor: not-allowed;
}
.ud-cols__check {
  flex: none;
  color: var(--accent);
}
.ud-cols__reset {
  color: var(--accent-ink);
}
</style>
