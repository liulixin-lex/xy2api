<template>
  <AppLayout>
    <!-- The floating bar (list page type): refresh with its switch, "create key"; the chosen filters as chips from 768px;
         the bulk bar in place of all that while keys are ticked. -->
    <PageBar
      :title="t('keys.title')"
      :stamp="stamp"
      :auto-refresh="auto"
      :refresh-interval="REFRESH_MS"
      :ring="false"
      :refreshing="loading"
      :bulk="selectedIds.length > 0"
      @update:auto-refresh="auto = $event"
      @refresh="loadApiKeys"
      @clear-bulk="selectedIds = []"
    >
      <template v-if="!phone && filterTags.length" #filters>
        <UiChip v-for="c in filterTags" :key="c.key" :label="c.label" :value="c.text" tone="accent" @remove="removeFilterTag(c.key)" />
      </template>
      <template #actions>
        <UiButton variant="primary" icon="plus" class="btn--foldable" :label="t('keys.createKey')" data-tour="keys-create-btn" data-test="keys-create" @click="showCreateModal = true" />
      </template>
      <template v-if="selectedIds.length" #bulk>
        <UiBulkBar :count="selectedIds.length" data-test="keys-bulk-bar" @clear="selectedIds = []">
          <button type="button" class="btn btn--secondary btn--sm" :disabled="loading" data-test="bulk-edit-keys" @click="showBulkEditModal = true">
            <Icon name="edit" size="sm" />{{ t('keys.bulkEdit.title') }}
          </button>
        </UiBulkBar>
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout kd-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the toolbar's phone form; the group and state in its bottom sheet, the chosen ones as
           tags, the count beside the columns and the endpoints. -->
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="filterTags.length" @clear-filters="clearAllFilters">
          <template #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ t('keys.searchPlaceholder') }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input :value="filterSearch" type="text" :placeholder="t('keys.searchPlaceholder')" class="table-toolbar__input" data-test="keys-search" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
            </label>
          </template>
          <template #sheet>
            <div class="kd-sheet__field" data-filter="group">
              <span class="kd-sheet__k">{{ t('keys.group') }}</span>
              <Select :model-value="filterGroupId" :options="groupFilterOptions" :aria-label="t('keys.group')" @update:model-value="onGroupFilterChange" />
            </div>
            <div class="kd-sheet__field" data-filter="status">
              <span class="kd-sheet__k">{{ t('common.status') }}</span>
              <Select :model-value="filterStatus" :options="statusFilterOptions" :aria-label="t('common.status')" @update:model-value="onStatusFilterChange" />
            </div>
          </template>
          <template #tags>
            <UsageFilterTags :tags="filterTags" @remove="removeFilterTag" />
          </template>
          <template #info>
            <span data-test="keys-count">{{ t('common.table.count', { n: pagination.total.toLocaleString() }) }}</span>
            <template v-if="sortHint">
              <span class="table-toolbar__sep" aria-hidden="true">·</span>
              <TableSortHint :label="sortHint.label" :order="sortHint.order" />
            </template>
          </template>
          <template #actions>
            <UsageColumnSettings variant="sheet" :columns="toggleableColumns" :is-visible="isColumnVisible" :at-default="columnsAtDefault" @toggle="toggleColumn" @reset="resetColumns" />
          </template>
        </TableToolbar>
        <EndpointPopover
          v-if="publicSettings?.api_base_url || (publicSettings?.custom_endpoints?.length ?? 0) > 0"
          class="kd-endpoints kd-endpoints--phone"
          :api-base-url="publicSettings?.api_base_url || ''"
          :custom-endpoints="publicSettings?.custom_endpoints || []"
        />
      </template>

      <template #table>
        <!-- From 768px the paper's first block: search, the group and the state, the endpoints and the columns. -->
        <ListToolRow
          v-if="!phone"
          :search="filterSearch"
          :placeholder="t('keys.searchPlaceholder')"
          :range="pageRange"
          :sort-hint="sortHint"
          @update:search="onSearchInput"
          @clear="clearAllFilters"
        >
          <!-- Round 18: the group filter is as wide as its longest choice (up to 280px; past that a name wraps at its natural
               points only), the same width whatever is chosen: an invisible list of the choices sizes it. -->
          <span class="kd-gfilter" data-test="keys-group-filter">
            <span class="kd-gfilter__sizer" aria-hidden="true"><span v-for="o in groupFilterOptions" :key="String(o.value)">{{ o.label }}</span></span>
            <Select size="sm" class="kd-filter kd-filter--group" :model-value="filterGroupId" :options="groupFilterOptions" :aria-label="t('keys.group')" data-filter="group" @update:model-value="onGroupFilterChange">
              <template #selected="{ option }"><BreakText :text="String(option?.label ?? '')" kind="name" /></template>
            </Select>
          </span>
          <Select size="sm" class="kd-filter" :model-value="filterStatus" :options="statusFilterOptions" :aria-label="t('common.status')" data-filter="status" @update:model-value="onStatusFilterChange" />
          <template #tools>
            <EndpointPopover
              v-if="publicSettings?.api_base_url || (publicSettings?.custom_endpoints?.length ?? 0) > 0"
              class="kd-endpoints"
              :api-base-url="publicSettings?.api_base_url || ''"
              :custom-endpoints="publicSettings?.custom_endpoints || []"
            />
            <UsageColumnSettings :columns="toggleableColumns" :is-visible="isColumnVisible" :at-default="columnsAtDefault" @toggle="toggleColumn" @reset="resetColumns" />
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
          <DataTable
            :head-class="paper.headClass.value"
            ref="keysTableRef"
            :scroll-label="t('keys.title')"
            :columns="columns"
            :data="apiKeys"
            :loading="loading"
            :row-class="keyRowClass"
            clickable-rows
            selectable
            row-key="id"
            :selected-keys="selectedIds"
            :selection-label="(key: ApiKey) => t('keys.bulkEdit.selectKey', { name: key.name })"
            :actions-count="phone ? 1 : 3"
            :server-side-sort="true"
            :sort="tableSort"
            @update:selected-keys="handleSelectionChange"
            @sort="handleSort"
            @row-click="onRowClick"
          >
            <template #cell-id="{ value }">
              <span class="ld-num ld-muted">#{{ value }}</span>
            </template>

            <!-- Round 14 (the owner: "the key shows twice; take it out of the name column"): the key has its own column.
                 Round 18 (G1, one field per column): the name cell is the name alone — the IP-restriction shield is a small
                 mark in the state column, and a hidden key column is not moved under the name (a phone too). A long name
                 breaks only at a space, a '-' or before a bracket (≤ 2 lines inside the column's cap). -->
            <template #cell-name="{ value }">
              <TableIdentityCell v-if="phone" :primary="value" data-test="key-name" />
              <div v-else class="ld-c kd-id" data-test="key-name">
                <BreakText :text="value" kind="name" class="ld-c__p ld-c__p--strong" />
              </div>
            </template>

            <!-- Round 14: the key is one chip that copies on a click — the masked value in the code face and a copy mark that
                 shows under the pointer; once copied the chip washes green and the mark turns to a tick, in place (the
                 width never changes), and the label says so for a screen reader. -->
            <template #cell-key="{ value, row }">
              <button
                type="button"
                class="kd-key"
                :class="{ 'is-done': copiedKeyId === row.id }"
                :aria-label="copiedKeyId === row.id ? t('keys.copied') : `${t('keys.copyToClipboard')} ${keyMask(value)}`"
                data-test="key-copy"
                @click.stop="copyToClipboard(value, row.id)"
              >
                <code class="kd-key__v">{{ keyMask(value) }}</code>
                <span class="kd-key__i" aria-hidden="true"><Icon :name="copiedKeyId === row.id ? 'check' : 'copy'" size="xs" /></span>
              </button>
            </template>

            <template #cell-group="{ row }">
              <div class="group/dropdown relative">
                <button
                  :ref="(el) => setGroupButtonRef(row.id, el)"
                  type="button"
                  class="kd-group"
                  :class="{ 'is-open': groupSelectorKeyId === row.id }"
                  v-tip="t('keys.clickToChangeGroup')"
                  :aria-label="t('keys.clickToChangeGroup')"
                  aria-haspopup="listbox"
                  data-test="key-group"
                  @click.stop="openGroupSelector(row)"
                >
                  <GroupBadge
                    v-if="row.group"
                    :name="row.group.name"
                    :platform="row.group.platform"
                    :subscription-type="row.group.subscription_type"
                    :rate-multiplier="row.group.rate_multiplier"
                    :user-rate-multiplier="userGroupRates[row.group.id]"
                    :peak-rate-enabled="row.group.peak_rate_enabled"
                    :peak-start="row.group.peak_start"
                    :peak-end="row.group.peak_end"
                    :peak-rate-multiplier="row.group.peak_rate_multiplier"
                    always-show-rate
                    :second-line="false"
                  />
                  <span v-else class="ld-muted">{{ t('keys.noGroup') }}</span>
                  <Icon name="chevronDown" size="xs" class="kd-group__i" />
                </button>
              </div>
            </template>

            <!-- Round 18 (G1): the group's peak window, which the capsule used to append on a second line; its own optional
                 column (the drawer shows it too). -->
            <template #cell-peak="{ row }">
              <span v-if="groupPeakText(row.group)" class="ld-num kd-peak" data-test="key-peak">{{ groupPeakText(row.group) }}</span>
              <CellEmpty v-else />
            </template>

            <!-- "并发" (the full name in the header's tip): a narrow right-aligned figure. -->
            <template #header-current_concurrency>
              <span v-tip="t('keys.currentConcurrency')" data-test="concurrency-head">{{ t('keys.concurrencyShort') }}</span>
            </template>
            <template #cell-current_concurrency="{ value }">
              <span class="ld-num" :class="{ 'ld-muted': !(value ?? 0) }">{{ value ?? 0 }}</span>
            </template>

            <!-- Charged today, then over the 30 days: two labelled lines (round 11, the owner's reference), one figure read
                 in two parts. Round 18 (G5): the key's quota is its own optional column. -->
            <template #cell-usage="{ row }">
              <div class="ld-c ld-c--end kd-usage">
                <span class="kd-usage__line"><span class="kd-usage__k">{{ t('keys.today') }}</span><span class="ld-num" :class="{ 'amt-paid': (usageStats[row.id]?.today_actual_cost ?? 0) > 0 }">{{ money4(usageStats[row.id]?.today_actual_cost) }}</span></span>
                <span class="kd-usage__line"><span class="kd-usage__k">{{ t('keys.total') }}</span><span class="ld-num">{{ money4(usageStats[row.id]?.total_actual_cost) }}</span></span>
              </div>
            </template>

            <template #cell-quota="{ row }">
              <span v-if="row.quota > 0" class="kd-bar kd-quota" data-test="key-quota">
                <HBar :value="row.quota_used" :max="row.quota" :warn-at="80" :tone="healthyTone(row.quota_used, row.quota)" :aria-label="t('keys.quota')" />
                <span class="ld-num">{{ usd(row.quota_used) }} / {{ usd(row.quota) }}</span>
              </span>
              <CellEmpty v-else />
            </template>

            <!-- Round 18 (G5): the rate windows as one summary line (each window's share used; the amounts and resets in its
                 tip and in the drawer), the reset under it when something is used: never more than two lines. -->
            <template #cell-rate_limit="{ row }">
              <div v-if="keyWindows(row).length" class="ld-c ld-c--end kd-wins" data-test="key-rate">
                <span v-tip="rateWindowsTip(row)" class="kd-wsum" tabindex="0">
                  <span v-for="w in keyWindows(row)" :key="w.id" class="kd-wsum__w">
                    <span class="kd-win__k ld-num">{{ w.id }}</span><span class="ld-num" :class="windowShareClass(w)">{{ windowShare(w) }}</span>
                  </span>
                </span>
                <button
                  v-if="keyWindows(row).some((w) => w.used > 0)"
                  type="button"
                  class="ld-link kd-reset"
                  v-tip="t('keys.resetRateLimitUsage')"
                  @click.stop="confirmResetRateLimitFromTable(row)"
                >{{ t('keys.resetUsage') }}</button>
              </div>
              <CellEmpty v-else />
            </template>

            <!-- Round 18 (D10): times as the time over the day, as the other lists. -->
            <template #cell-expires_at="{ value }">
              <div v-if="value" class="ld-c" :class="new Date(value) < now ? 'kd-expired' : 'ld-muted'">
                <span class="ld-num">{{ timeOf(value) }}</span>
                <span class="ld-c__s ld-num kd-day">{{ dayOf(value) }}</span>
              </div>
              <span v-else class="ld-muted">{{ t('keys.noExpiration') }}</span>
            </template>

            <!-- The state, and the IP-restriction shield as its small mark (round 18: out of the name). -->
            <template #cell-status="{ value, row }">
              <span class="kd-state">
                <span class="ld-state" :class="{ 'is-quiet': value === 'active' }" data-test="key-status">
                  <StatusDot :tone="keyStatusTone(value)" />{{ t('keys.status.' + value) }}
                </span>
                <Icon v-if="row.ip_whitelist?.length > 0 || row.ip_blacklist?.length > 0" v-tip="t('keys.ipRestrictionEnabled')" name="shield" size="xs" class="kd-shield" :aria-label="t('keys.ipRestrictionEnabled')" data-test="key-ip-shield" />
              </span>
            </template>

            <!-- Round 18 (G1): the last use's time only; its IP is the IP column, hidden or not. -->
            <template #cell-last_used_at="{ value }">
              <div v-if="value" class="ld-c ld-muted">
                <span class="ld-num">{{ timeOf(value) }}</span>
                <span class="ld-c__s ld-num kd-day">{{ dayOf(value) }}</span>
              </div>
              <CellEmpty v-else />
            </template>

            <template #cell-last_used_ip="{ value }">
              <span v-if="value" class="ld-num ld-muted">{{ value }}</span>
              <CellEmpty v-else />
            </template>

            <template #cell-created_at="{ value }">
              <div class="ld-c ld-muted">
                <span class="ld-num">{{ timeOf(value) }}</span>
                <span class="ld-c__s ld-num kd-day">{{ dayOf(value) }}</span>
              </div>
            </template>

            <!-- From 768px: use the key and edit, each its icon over its word (round 11, the owner's reference), then "⋯"
                 (CC Switch, enable or disable, delete): the rare ones, so the glyph alone with its name in the tip (round 11
                 D2: the word under "⋯" only repeated it). A phone: "⋯" alone. -->
            <template #cell-actions="{ row }">
              <div class="ld-ops" :class="{ 'kd-ops': !phone }">
                <template v-if="!phone">
                  <button type="button" class="ld-op kd-op" :aria-label="`${t('keys.useKey')} ${row.name}`" data-test="row-use" @click.stop="openUseKeyModal(row)">
                    <Icon name="terminal" size="sm" /><span class="kd-op__t" aria-hidden="true">{{ t('keys.useKeyShort') }}</span>
                  </button>
                  <button type="button" class="ld-op kd-op" :aria-label="`${t('common.edit')} ${row.name}`" data-test="row-edit" @click.stop="editKey(row)">
                    <Icon name="edit" size="sm" /><span class="kd-op__t" aria-hidden="true">{{ t('common.edit') }}</span>
                  </button>
                </template>
                <button
                  type="button"
                  class="ld-op"
                  :class="{ 'is-open': rowMenu.id === row.id, 'kd-op kd-op--glyph': !phone }"
                  v-tip="t('common.more')"
                  :aria-label="`${t('common.more')} ${row.name}`"
                  aria-haspopup="menu"
                  :aria-expanded="rowMenu.id === row.id ? 'true' : 'false'"
                  data-test="row-more"
                  @click.stop="openRowMenu(row, $event)"
                >
                  <Icon name="more" size="sm" />
                </button>
              </div>
            </template>

            <template #empty>
              <div class="empty kd-empty">
                <p class="empty__t">{{ t('keys.noKeysYet') }}</p>
                <UiButton variant="secondary" icon="plus" :label="t('keys.createKey')" @click="showCreateModal = true" />
              </div>
            </template>
          </DataTable>
        </div>
        <Pagination v-if="paper.pageScroll.value && pagination.total > 0" class="ld-pager" :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
        <UiMenu v-model:open="rowMenuOpen" :anchor="rowMenu.anchor" :items="rowMenuItems" @select="onRowMenu" />
      </template>

      <template v-if="!paper.pageScroll.value && pagination.total > 0" #pagination>
        <Pagination :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </TablePageLayout>

    <KeyDrawer
      :row="drawerRow"
      :stats="drawerRow ? (usageStats[drawerRow.id] ?? null) : null"
      :list="apiKeys.map((k) => k.id)"
      :index="drawerIndex"
      :copied="drawerRow != null && copiedKeyId === drawerRow.id"
      :hide-ccs="!!publicSettings?.hide_ccs_import_button"
      :reset-text="formatResetTime"
      @close="drawerId = null"
      @step="stepDrawer"
      @copy="(k: ApiKey) => copyToClipboard(k.key, k.id)"
      @use="openUseKeyModal"
      @ccs="importToCcswitch"
      @edit="editKey"
      @toggle="toggleKeyStatus"
      @delete="confirmDelete"
      @reset-quota="(k: ApiKey) => { selectedKey = k; confirmResetQuota() }"
      @reset-rate="confirmResetRateLimitFromTable"
    />

    <!-- Create/Edit Modal -->
    <BaseDialog
      :show="showCreateModal || showEditModal"
      :title="showEditModal ? t('keys.editKey') : t('keys.createKey')"
      width="wide"
      @close="closeModals"
    >
      <form id="key-form" @submit.prevent="handleSubmit" class="fd space-y-5">
        <div class="fd-row">
          <label class="input-label">{{ t('keys.nameLabel') }}</label>
          <input
            v-model="formData.name"
            type="text"
            required
            class="input"
            :placeholder="t('keys.namePlaceholder')"
            data-tour="key-form-name"
          />
        </div>

        <fieldset v-if="!showEditModal" data-tour="key-form-provider">
          <legend class="input-label">{{ t('keys.providerLabel') }}</legend>
          <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label
              v-for="provider in createProviderOptions"
              :key="provider.value"
              class="kd-pick relative min-w-0"
              :class="provider.count === 0 ? 'cursor-not-allowed' : 'cursor-pointer'"
              :data-pf="KEY_GROUP_PROVIDER_TONE[provider.value]"
            >
              <input
                type="radio"
                name="key-provider"
                :value="provider.value"
                :checked="createProvider === provider.value"
                :disabled="provider.count === 0"
                class="peer sr-only"
                @change="selectCreateProvider(provider.value)"
              />
              <span
                class="kd-provider flex h-full flex-col items-center gap-2 px-2 py-3 text-center"
                :class="provider.count > 0 && 'is-live'"
              >
                <span class="flex h-8 items-center justify-center gap-1.5" aria-hidden="true">
                  <span
                    v-for="platform in KEY_GROUP_PROVIDER_ICONS[provider.value]"
                    :key="platform"
                    class="kd-provider__icon flex h-8 w-8 items-center justify-center"
                    :data-pf="platform"
                  >
                    <PlatformIcon :platform="platform" size="lg" />
                  </span>
                </span>
                <span class="kd-provider__name text-sm font-semibold">{{ provider.label }}</span>
              </span>
              <span
                v-if="createProvider === provider.value"
                class="kd-provider__check absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full"
                aria-hidden="true"
              >
                <Icon name="check" size="xs" :stroke-width="3" />
              </span>
            </label>
          </div>
          <p class="mt-2 text-xs leading-5 text-gray-500 dark:text-gray-400" aria-live="polite">
            {{ groups.length === 0 ? t('common.noGroupsAvailable') : t(`keys.providerHints.${createProvider}`) }}
          </p>
        </fieldset>

        <div class="fd-row">
          <label class="input-label" for="key-form-group">{{ t('keys.groupLabel') }}</label>
          <Select
            :key="showEditModal ? 'edit' : createProvider"
            id="key-form-group"
            :aria-label="t('keys.groupLabel')"
            v-model="formData.group_id"
            :options="formGroupOptions"
            :placeholder="t('keys.selectGroup')"
            :empty-text="t('common.noGroupsAvailable')"
            :searchable="true"
            :search-placeholder="t('keys.searchGroup')"
            match-trigger-width
            data-tour="key-form-group"
          >
            <template #selected="{ option }">
              <span v-if="option" class="flex min-w-0 items-center gap-1.5">
                <GroupBadge
                  :name="(option as unknown as GroupOption).label"
                  :platform="(option as unknown as GroupOption).platform"
                  :subscription-type="(option as unknown as GroupOption).subscriptionType"
                  :rate-multiplier="(option as unknown as GroupOption).rate"
                  :user-rate-multiplier="(option as unknown as GroupOption).userRate"
                  :peak-rate-enabled="(option as unknown as GroupOption).peakRateEnabled"
                  :peak-start="(option as unknown as GroupOption).peakStart"
                  :peak-end="(option as unknown as GroupOption).peakEnd"
                  :peak-rate-multiplier="(option as unknown as GroupOption).peakRateMultiplier"
                  class="min-w-0"
                />
                <ExclusiveGroupTag v-if="(option as unknown as GroupOption).exclusive" />
              </span>
              <span v-else class="text-gray-400">{{ t('keys.selectGroup') }}</span>
            </template>
            <template #option="{ option, selected }">
              <GroupOptionItem
                :name="(option as unknown as GroupOption).label"
                :platform="(option as unknown as GroupOption).platform"
                :subscription-type="(option as unknown as GroupOption).subscriptionType"
                :rate-multiplier="(option as unknown as GroupOption).rate"
                :user-rate-multiplier="(option as unknown as GroupOption).userRate"
                :peak-rate-enabled="(option as unknown as GroupOption).peakRateEnabled"
                :peak-start="(option as unknown as GroupOption).peakStart"
                :peak-end="(option as unknown as GroupOption).peakEnd"
                :peak-rate-multiplier="(option as unknown as GroupOption).peakRateMultiplier"
                :description="(option as unknown as GroupOption).description"
                :exclusive="(option as unknown as GroupOption).exclusive"
                compact-description
                :selected="selected"
              />
            </template>
          </Select>
        </div>

        <div v-if="showAnthropicCacheTTL" class="fd-row" data-test="anthropic-cache-ttl-field">
          <label class="input-label" for="key-form-cache-ttl">{{ t('keys.cacheTTL.label') }}</label>
          <Select
            id="key-form-cache-ttl"
            v-model="formData.anthropic_cache_ttl_mode"
            :aria-label="t('keys.cacheTTL.label')"
            :options="cacheTTLOptions"
            match-trigger-width
          />
        </div>

        <!-- Custom Key Section (only for create) -->
        <div v-if="!showEditModal" class="space-y-3">
          <div class="fd-row fd-row--switch">
            <label class="input-label">{{ t('keys.customKeyLabel') }}</label>
            <UiSwitch v-model="formData.use_custom_key" :aria-label="t('keys.customKeyLabel')" />
          </div>
          <div v-if="formData.use_custom_key" class="fd-indent">
            <input
              v-model="formData.custom_key"
              type="text"
              class="input font-mono"
              :placeholder="t('keys.customKeyPlaceholder')"
              :class="{ 'border-red-500 dark:border-red-500': customKeyError }"
            />
            <p v-if="customKeyError" class="mt-1 text-sm text-red-500">{{ customKeyError }}</p>
            <p v-else class="input-hint">{{ t('keys.customKeyHint') }}</p>
          </div>
        </div>

        <div v-if="showEditModal" class="fd-row">
          <label class="input-label">{{ t('keys.statusLabel') }}</label>
          <Select
            v-model="formData.status"
            :options="statusOptions"
            :placeholder="t('keys.selectStatus')"
          />
        </div>

        <!-- IP Restriction Section -->
        <div class="space-y-3">
          <div class="fd-row fd-row--switch">
            <label class="input-label">{{ t('keys.ipRestriction') }}</label>
            <UiSwitch v-model="formData.enable_ip_restriction" :aria-label="t('keys.ipRestriction')" />
          </div>

          <div v-if="formData.enable_ip_restriction" class="space-y-4 pt-2">
            <div class="fd-row">
              <label class="input-label">{{ t('keys.ipWhitelist') }}</label>
              <textarea
                v-model="formData.ip_whitelist"
                rows="3"
                class="input font-mono text-sm"
                :placeholder="t('keys.ipWhitelistPlaceholder')"
              />
              <p class="input-hint">{{ t('keys.ipWhitelistHint') }}</p>
            </div>

            <div class="fd-row">
              <label class="input-label">{{ t('keys.ipBlacklist') }}</label>
              <textarea
                v-model="formData.ip_blacklist"
                rows="3"
                class="input font-mono text-sm"
                :placeholder="t('keys.ipBlacklistPlaceholder')"
              />
              <p class="input-hint">{{ t('keys.ipBlacklistHint') }}</p>
            </div>
          </div>
        </div>

        <!-- Quota Limit Section -->
        <div class="fd-row">
          <label class="input-label">{{ t('keys.quotaLimit') }}</label>
          <!-- Switch commented out - always show input, 0 = unlimited
          <div class="flex items-center justify-between">
            <label class="input-label mb-0">{{ t('keys.quotaLimit') }}</label>
            <UiSwitch v-model="formData.enable_quota" :aria-label="t('keys.quotaLimit')" />
          </div>
          -->

          <div class="space-y-4">
            <div>
              <div class="relative">
                <span class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
                <input
                  v-model.number="formData.quota"
                  type="number"
                  step="0.01"
                  min="0"
                  class="input pl-7"
                  :placeholder="t('keys.quotaAmountPlaceholder')"
                />
              </div>
              <p class="input-hint">{{ t('keys.quotaAmountHint') }}</p>
            </div>

            <!-- Quota used display (only in edit mode) -->
            <div v-if="showEditModal && selectedKey && selectedKey.quota > 0" class="fd-row">
              <label class="input-label">{{ t('keys.quotaUsed') }}</label>
              <div class="flex items-center gap-2">
                <div class="flex-1 rounded-lg bg-gray-100 px-3 py-2 dark:bg-dark-700">
                  <span class="font-medium text-gray-900 dark:text-fg-primary">
                    ${{ selectedKey.quota_used?.toFixed(4) || '0.0000' }}
                  </span>
                  <span class="mx-2 text-gray-400">/</span>
                  <span class="text-gray-500 dark:text-gray-400">
                    ${{ selectedKey.quota?.toFixed(2) || '0.00' }}
                  </span>
                </div>
                <button
                  type="button"
                  @click="confirmResetQuota"
                  class="btn btn-secondary text-sm"
                  :title="t('keys.resetQuotaUsed')"
                >
                  {{ t('keys.reset') }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Rate Limit Section -->
        <div class="space-y-3">
          <div class="fd-row fd-row--switch">
            <label class="input-label">{{ t('keys.rateLimitSection') }}</label>
            <UiSwitch v-model="formData.enable_rate_limit" :aria-label="t('keys.rateLimitSection')" />
          </div>

          <div v-if="formData.enable_rate_limit" class="space-y-4 pt-2">
            <p class="input-hint fd-indent -mt-2">{{ t('keys.rateLimitHint') }}</p>
            <!-- 5-Hour Limit -->
            <div class="fd-row">
              <label class="input-label">{{ t('keys.rateLimit5h') }}</label>
              <div class="relative">
                <span class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
                <input
                  v-model.number="formData.rate_limit_5h"
                  type="number"
                  step="0.01"
                  min="0"
                  class="input pl-7"
                  :placeholder="'0'"
                />
              </div>
              <!-- Usage info (edit mode only) -->
              <div v-if="showEditModal && selectedKey && selectedKey.rate_limit_5h > 0" class="mt-2">
                <div class="flex items-center gap-2">
                  <div class="flex-1 rounded-lg bg-gray-100 px-3 py-2 dark:bg-dark-700 text-sm">
                    <span :class="[
                      'font-medium',
                      selectedKey.usage_5h >= selectedKey.rate_limit_5h ? 'text-red-500' :
                      selectedKey.usage_5h >= selectedKey.rate_limit_5h * 0.8 ? 'text-yellow-500' :
                      'text-gray-900 dark:text-fg-primary'
                    ]">
                      ${{ selectedKey.usage_5h?.toFixed(4) || '0.0000' }}
                    </span>
                    <span class="mx-2 text-gray-400">/</span>
                    <span class="text-gray-500 dark:text-gray-400">
                      ${{ selectedKey.rate_limit_5h?.toFixed(2) || '0.00' }}
                    </span>
                  </div>
                </div>
                <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-dark-600">
                  <div
                    :class="[
                      'h-full rounded-full',
                      selectedKey.usage_5h >= selectedKey.rate_limit_5h ? 'bg-red-500' :
                      selectedKey.usage_5h >= selectedKey.rate_limit_5h * 0.8 ? 'bg-yellow-500' :
                      'bg-green-500'
                    ]"
                    :style="{ width: Math.min((selectedKey.usage_5h / selectedKey.rate_limit_5h) * 100, 100) + '%' }"
                  />
                </div>
              </div>
            </div>

            <!-- Daily Limit -->
            <div class="fd-row">
              <label class="input-label">{{ t('keys.rateLimit1d') }}</label>
              <div class="relative">
                <span class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
                <input
                  v-model.number="formData.rate_limit_1d"
                  type="number"
                  step="0.01"
                  min="0"
                  class="input pl-7"
                  :placeholder="'0'"
                />
              </div>
              <!-- Usage info (edit mode only) -->
              <div v-if="showEditModal && selectedKey && selectedKey.rate_limit_1d > 0" class="mt-2">
                <div class="flex items-center gap-2">
                  <div class="flex-1 rounded-lg bg-gray-100 px-3 py-2 dark:bg-dark-700 text-sm">
                    <span :class="[
                      'font-medium',
                      selectedKey.usage_1d >= selectedKey.rate_limit_1d ? 'text-red-500' :
                      selectedKey.usage_1d >= selectedKey.rate_limit_1d * 0.8 ? 'text-yellow-500' :
                      'text-gray-900 dark:text-fg-primary'
                    ]">
                      ${{ selectedKey.usage_1d?.toFixed(4) || '0.0000' }}
                    </span>
                    <span class="mx-2 text-gray-400">/</span>
                    <span class="text-gray-500 dark:text-gray-400">
                      ${{ selectedKey.rate_limit_1d?.toFixed(2) || '0.00' }}
                    </span>
                  </div>
                </div>
                <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-dark-600">
                  <div
                    :class="[
                      'h-full rounded-full',
                      selectedKey.usage_1d >= selectedKey.rate_limit_1d ? 'bg-red-500' :
                      selectedKey.usage_1d >= selectedKey.rate_limit_1d * 0.8 ? 'bg-yellow-500' :
                      'bg-green-500'
                    ]"
                    :style="{ width: Math.min((selectedKey.usage_1d / selectedKey.rate_limit_1d) * 100, 100) + '%' }"
                  />
                </div>
              </div>
            </div>

            <!-- 7-Day Limit -->
            <div class="fd-row">
              <label class="input-label">{{ t('keys.rateLimit7d') }}</label>
              <div class="relative">
                <span class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
                <input
                  v-model.number="formData.rate_limit_7d"
                  type="number"
                  step="0.01"
                  min="0"
                  class="input pl-7"
                  :placeholder="'0'"
                />
              </div>
              <!-- Usage info (edit mode only) -->
              <div v-if="showEditModal && selectedKey && selectedKey.rate_limit_7d > 0" class="mt-2">
                <div class="flex items-center gap-2">
                  <div class="flex-1 rounded-lg bg-gray-100 px-3 py-2 dark:bg-dark-700 text-sm">
                    <span :class="[
                      'font-medium',
                      selectedKey.usage_7d >= selectedKey.rate_limit_7d ? 'text-red-500' :
                      selectedKey.usage_7d >= selectedKey.rate_limit_7d * 0.8 ? 'text-yellow-500' :
                      'text-gray-900 dark:text-fg-primary'
                    ]">
                      ${{ selectedKey.usage_7d?.toFixed(4) || '0.0000' }}
                    </span>
                    <span class="mx-2 text-gray-400">/</span>
                    <span class="text-gray-500 dark:text-gray-400">
                      ${{ selectedKey.rate_limit_7d?.toFixed(2) || '0.00' }}
                    </span>
                  </div>
                </div>
                <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-dark-600">
                  <div
                    :class="[
                      'h-full rounded-full',
                      selectedKey.usage_7d >= selectedKey.rate_limit_7d ? 'bg-red-500' :
                      selectedKey.usage_7d >= selectedKey.rate_limit_7d * 0.8 ? 'bg-yellow-500' :
                      'bg-green-500'
                    ]"
                    :style="{ width: Math.min((selectedKey.usage_7d / selectedKey.rate_limit_7d) * 100, 100) + '%' }"
                  />
                </div>
              </div>
            </div>

            <!-- Reset Rate Limit button (edit mode only) -->
            <div v-if="showEditModal && selectedKey && (selectedKey.rate_limit_5h > 0 || selectedKey.rate_limit_1d > 0 || selectedKey.rate_limit_7d > 0)" class="fd-indent">
              <button
                type="button"
                @click="confirmResetRateLimit"
                class="btn btn-secondary text-sm"
              >
                {{ t('keys.resetRateLimitUsage') }}
              </button>
            </div>
          </div>
        </div>

        <!-- Expiration Section -->
        <div class="space-y-3">
          <div class="fd-row fd-row--switch">
            <label class="input-label">{{ t('keys.expiration') }}</label>
            <UiSwitch v-model="formData.enable_expiration" :aria-label="t('keys.expiration')" />
          </div>

          <div v-if="formData.enable_expiration" class="space-y-4 pt-2">
            <!-- Quick select buttons (for both create and edit mode) -->
            <div class="fd-indent flex flex-wrap gap-2">
              <button
                v-for="days in ['7', '30', '90']"
                :key="days"
                type="button"
                @click="setExpirationDays(parseInt(days))"
                :class="[
                  'rounded-lg px-3 py-1.5 text-sm',
                  formData.expiration_preset === days
                    ? 'bg-primary-100 text-primary-700 dark:bg-primary-900/30 dark:text-primary-400'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-dark-700 dark:text-gray-400 dark:hover:bg-dark-600'
                ]"
              >
                {{ showEditModal ? t('keys.extendDays', { days }) : t('keys.expiresInDays', { days }) }}
              </button>
              <button
                type="button"
                @click="formData.expiration_preset = 'custom'"
                :class="[
                  'rounded-lg px-3 py-1.5 text-sm',
                  formData.expiration_preset === 'custom'
                    ? 'bg-primary-100 text-primary-700 dark:bg-primary-900/30 dark:text-primary-400'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-dark-700 dark:text-gray-400 dark:hover:bg-dark-600'
                ]"
              >
                {{ t('keys.customDate') }}
              </button>
            </div>

            <!-- Date picker (always show for precise adjustment) -->
            <div class="fd-row">
              <label class="input-label">{{ t('keys.expirationDate') }}</label>
              <input
                v-model="formData.expiration_date"
                type="datetime-local"
                class="input"
              />
              <p class="input-hint">{{ t('keys.expirationDateHint') }}</p>
            </div>

            <!-- Current expiration display (only in edit mode) -->
            <div v-if="showEditModal && selectedKey?.expires_at" class="fd-row">
              <span class="input-label">{{ t('keys.currentExpiration') }}</span>
              <span class="fd-value">{{ formatDateTime(selectedKey.expires_at) }}</span>
            </div>
          </div>
        </div>
      </form>
      <template #footer>
        <div class="flex justify-end gap-3">
          <button @click="closeModals" type="button" class="btn btn--secondary">
            {{ t('common.cancel') }}
          </button>
          <button
            form="key-form"
            type="submit"
            :disabled="submitting"
            class="btn btn--primary"
            data-tour="key-form-submit"
          >
            <svg
              v-if="submitting"
              class="-ml-1 mr-2 h-4 w-4 animate-spin"
              fill="none"
              viewBox="0 0 24 24"
            >
              <circle
                class="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                stroke-width="4"
              ></circle>
              <path
                class="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              ></path>
            </svg>
            {{
              submitting
                ? t('keys.saving')
                : showEditModal
                  ? t('common.update')
                  : t('common.create')
            }}
          </button>
        </div>
      </template>
    </BaseDialog>

    <BulkEditKeysModal
      :show="showBulkEditModal"
      :selected-keys="selectedApiKeys"
      :groups="groups"
      @close="showBulkEditModal = false"
      @updated="handleBulkUpdated"
    />

    <!-- Delete Confirmation Dialog -->
    <ConfirmDialog
      :show="showDeleteDialog"
      :title="t('keys.deleteKey')"
      :message="t('keys.deleteConfirmMessage', { name: selectedKey?.name })"
      :confirm-text="t('common.delete')"
      :cancel-text="t('common.cancel')"
      :danger="true"
      @confirm="handleDelete"
      @cancel="showDeleteDialog = false"
    />

    <!-- Reset Quota Confirmation Dialog -->
    <ConfirmDialog
      :show="showResetQuotaDialog"
      :title="t('keys.resetQuotaTitle')"
      :message="t('keys.resetQuotaConfirmMessage', { name: selectedKey?.name, used: selectedKey?.quota_used?.toFixed(4) })"
      :confirm-text="t('keys.reset')"
      :cancel-text="t('common.cancel')"
      :danger="true"
      @confirm="resetQuotaUsed"
      @cancel="showResetQuotaDialog = false"
    />

    <!-- Reset Rate Limit Confirmation Dialog -->
    <ConfirmDialog
      :show="showResetRateLimitDialog"
      :title="t('keys.resetRateLimitTitle')"
      :message="t('keys.resetRateLimitConfirmMessage', { name: selectedKey?.name })"
      :confirm-text="t('keys.reset')"
      :cancel-text="t('common.cancel')"
      :danger="true"
      @confirm="resetRateLimitUsage"
      @cancel="showResetRateLimitDialog = false"
    />

    <!-- Use Key Modal -->
    <UseKeyModal
      :show="showUseKeyModal"
      :api-key="selectedKey?.key || ''"
      :base-url="publicSettings?.api_base_url || ''"
      :platform="selectedKey?.group?.platform || null"
      :claude-code-only="selectedKey?.group?.claude_code_only || false"
      :allow-messages-dispatch="selectedKey?.group?.allow_messages_dispatch || false"
      @close="closeUseKeyModal"
    />

    <!-- CC Switch import panel: review or edit the provider before CC Switch opens -->
    <CcSwitchImportDialog
      :show="showCcsImport"
      :api-key="ccsImportKey"
      :base-url="ccsImportBaseUrl"
      :site-name="ccsImportSiteName"
      :custom-endpoints="publicSettings?.custom_endpoints || []"
      @close="closeCcsImport"
      @import="handleCcsImport"
    />

    <!-- Group Selector Dropdown (Teleported to body to avoid overflow clipping) -->
    <Teleport to="body">
      <div
        v-if="groupSelectorKeyId !== null && dropdownPosition"
        ref="dropdownRef"
        class="pop is-open kd-gpop"
        data-test="key-group-pop"
        style="pointer-events: auto !important;"
        :style="{
          top: dropdownPosition.top !== undefined ? dropdownPosition.top + 'px' : undefined,
          bottom: dropdownPosition.bottom !== undefined ? dropdownPosition.bottom + 'px' : undefined,
          left: dropdownPosition.left + 'px',
          zIndex: groupSelectorLayer.zIndex.value
        }"
      >
        <!-- Search box -->
        <label class="kd-gpop__search">
          <Icon name="search" size="sm" class="kd-gpop__si" />
          <input v-model="groupSearchQuery" type="text" class="kd-gpop__in" :placeholder="t('keys.searchGroup')" :aria-label="t('keys.searchGroup')" @click.stop />
        </label>
        <!-- Group list -->
        <div class="kd-gpop__list" role="listbox" :aria-label="t('keys.selectGroup')">
          <button
            v-for="option in filteredGroupOptions"
            :key="option.value ?? 'null'"
            @click="changeGroup(selectedKeyForGroup!, option.value)"
            type="button"
            role="option"
            class="kd-gpop__opt"
            :aria-selected="selectedKeyForGroup?.group_id === option.value || (!selectedKeyForGroup?.group_id && option.value === null) ? 'true' : 'false'"
            :title="option.description || undefined"
          >
            <GroupOptionItem
              :name="option.label"
              :platform="option.platform"
              :subscription-type="option.subscriptionType"
              :rate-multiplier="option.rate"
              :user-rate-multiplier="option.userRate"
              :peak-rate-enabled="option.peakRateEnabled"
              :peak-start="option.peakStart"
              :peak-end="option.peakEnd"
              :peak-rate-multiplier="option.peakRateMultiplier"
              :description="option.description"
              :exclusive="option.exclusive"
              :selected="
                selectedKeyForGroup?.group_id === option.value ||
                (!selectedKeyForGroup?.group_id && option.value === null)
              "
            />
          </button>
          <!-- Empty state when search has no results -->
          <div v-if="filteredGroupOptions.length === 0" class="kd-gpop__none">
            {{ t('keys.noGroupFound') }}
          </div>
        </div>
      </div>
    </Teleport>
  </AppLayout>
</template>

<script setup lang="ts">
	import { ref, reactive, computed, watch, onMounted, onUnmounted, toRaw, type ComponentPublicInstance } from 'vue'
	import { useRoute, useRouter } from 'vue-router'
	import { useOverlayLayer } from '@/composables/useOverlayLayer'
	import { useRootClass, ROOT_LAYER_OPEN } from '@/utils/rootClass'
	import { useI18n } from 'vue-i18n'
	import { useAppStore } from '@/stores/app'
	import { useOnboardingStore } from '@/stores/onboarding'
	import { useClipboard } from '@/composables/useClipboard'
import { COPY_FEEDBACK_MS } from '@/utils/copyFeedback'
import { vTip } from '@/utils/tip'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'

const { t } = useI18n()
// The actions freeze from 1024px only: below, frozen, they would take a third of the table or more.
const { desktop, phone } = useTableViewport()
const route = useRoute()
const router = useRouter()
import { keysAPI, authAPI, usageAPI, userGroupsAPI } from '@/api'
import AppLayout from '@/components/layout/AppLayout.vue'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import UiBulkBar from '@/components/ui/UiBulkBar.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import type { MenuItem } from '@/components/ui/types'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import UsageColumnSettings from '@/components/admin/usage/UsageColumnSettings.vue'
import UsageFilterTags, { type UsageFilterTag } from '@/components/admin/usage/UsageFilterTags.vue'
import TableSortHint from '@/components/common/TableSortHint.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import { HBar } from '@/components/viz'
import KeyDrawer from '@/components/user/keys/KeyDrawer.vue'
import { keyMask, keyStatusTone, keyWindows, type KeyWindow } from '@/components/user/keys/keyRows'
import BreakText from '@/components/common/BreakText.vue'
import { formatPeakRateWindow, serverTimezoneLabel } from '@/utils/peak-rate'
import type { TipCard } from '@/utils/tip'
import { hhmm } from '@/components/admin/insight/insightTime'
import '@/components/desk/list/listDesk.css'
import '@/components/desk/list/formDialog.css'
import '@/components/user/usage/userUsage.css'
import '@/components/user/keys/keysDesk.css'
import TableIdentityCell from '@/components/common/TableIdentityCell.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import { useTableViewport } from '@/composables/useTableViewport'
import { sameValue } from '@/composables/useLiveTable'
import BulkEditKeysModal from '@/components/keys/BulkEditKeysModal.vue'
	import DataTable from '@/components/common/DataTable.vue'
	import Pagination from '@/components/common/Pagination.vue'
	import BaseDialog from '@/components/common/BaseDialog.vue'
	import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
	import Select from '@/components/common/Select.vue'
	import Icon from '@/components/icons/Icon.vue'
	import UseKeyModal from '@/components/keys/UseKeyModal.vue'
	import EndpointPopover from '@/components/keys/EndpointPopover.vue'
	import CcSwitchImportDialog from '@/components/keys/CcSwitchImportDialog.vue'
	import GroupBadge from '@/components/common/GroupBadge.vue'
	import GroupOptionItem from '@/components/common/GroupOptionItem.vue'
	import ExclusiveGroupTag from '@/components/common/ExclusiveGroupTag.vue'
	import type { ApiKey, Group, PublicSettings, SubscriptionType, GroupPlatform, UpdateApiKeyRequest, AnthropicCacheTTLMode } from '@/types'
import type { Column } from '@/components/common/types'
import type { BatchApiKeyUsageStats } from '@/api/usage'
import { formatDateTime, formatListDateTime } from '@/utils/format'
import PlatformIcon from '@/components/common/PlatformIcon.vue'
import { groupSupportsAnthropicCacheTTL } from '@/utils/anthropicCacheTTL'
import { KEY_GROUP_PROVIDERS, KEY_GROUP_PROVIDER_ICONS, KEY_GROUP_PROVIDER_TONE, getKeyGroupProvider, type KeyGroupProvider } from '@/utils/keyGroupProviders'
import {
  CC_SWITCH_USAGE_SCRIPT,
  buildCcSwitchImportDeeplink,
  type CcSwitchImportOptions
} from '@/utils/ccswitchImport'

// Helper to format date for datetime-local input
const formatDateTimeLocal = (isoDate: string): string => {
  const date = new Date(isoDate)
  const pad = (n: number) => n.toString().padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

interface GroupOption {
  value: number
  label: string
  description: string | null
  rate: number
  userRate: number | null
  peakRateEnabled: boolean
  peakStart: string
  peakEnd: string
  peakRateMultiplier: number
  subscriptionType: SubscriptionType
  platform: GroupPlatform
  exclusive: boolean
}

const appStore = useAppStore()
const onboardingStore = useOnboardingStore()
const { copyToClipboard: clipboardCopy } = useClipboard()

/*
 * Round 18 (the owner's decision 9; G1 one field per column, G2 widths by content, G3 figures right-aligned): by default
 * 名称 | API 密钥 | 分组 | 并发 | 用量 | 过期时间 | 状态 | 创建时间 | 操作 — the group is its capsule (icon, name, rate pocket:
 * one field) without the peak window it used to append, the usage is today over 30 days without the quota bar.
 * Optional: ID, 高峰 (the group's peak window), 密钥额度, 速率限制, 上次使用, 最近 IP. No column takes the table's spare
 * width (the name was `flex`): DataTable spreads it as gaps and a blank before the actions.
 */
const allColumns = computed<Column[]>(() => [
  // A long name wraps inside 130px at its spaces, '-' and brackets only (BreakText): the rows are two lines tall already
  // (the usage, the times), so a name on two lines costs no height, and the default columns fit 1536 without a scroll.
  { key: 'name', label: t('common.name'), sortable: true, wrap: 130 },
  { key: 'id', label: t('keys.id'), sortable: true },
  { key: 'key', label: t('keys.apiKey'), sortable: false },
  { key: 'group', label: t('keys.group'), sortable: true },
  { key: 'peak', label: t('keys.peakColumn'), sortable: false },
  // The full name stays the column's name (the column settings, the sort hint); the header says "并发" with it in a tip.
  { key: 'current_concurrency', label: t('keys.currentConcurrency'), sortable: true, align: 'right' },
  { key: 'usage', label: t('keys.usage'), sortable: false, align: 'right' },
  { key: 'quota', label: t('keys.quotaColumn'), sortable: false, align: 'right' },
  { key: 'rate_limit', label: t('keys.rateLimitColumn'), sortable: false, align: 'right' },
  { key: 'expires_at', label: t('keys.expiresAt'), sortable: true },
  { key: 'status', label: t('common.status'), sortable: true },
  { key: 'last_used_at', label: t('keys.lastUsedAt'), sortable: true },
  { key: 'last_used_ip', label: t('keys.lastUsedIP'), sortable: false },
  { key: 'created_at', label: t('keys.created'), sortable: true },
  { key: 'actions', label: t('common.actions'), sortable: false }
])

const ALWAYS_VISIBLE_COLUMNS = new Set(['name', 'actions'])
const DEFAULT_HIDDEN_COLUMNS = ['id', 'peak', 'quota', 'rate_limit', 'last_used_at', 'last_used_ip']
const HIDDEN_COLUMNS_KEY = 'api-key-hidden-columns'
const COLUMN_SETTINGS_VERSION_KEY = 'api-key-column-settings-version'
const COLUMN_SETTINGS_VERSION = 6
const VERSION_NEW_HIDDEN_COLUMNS: Record<number, string[]> = {
  2: ['last_used_ip'],
  3: ['id'],
  // Batch 4: the masked key and its copy sat under the name (undone in 5).
  4: ['key'],
  // Round 18: the group's peak window and the key's quota leave the group and usage cells for columns of their own,
  // hidden by default — a visible group or usage column stays visible as its default part (the capsule; today / 30 days).
  6: ['peak', 'quota']
}
/** Columns a version brings back into view. Round 14: the key leaves the name column for its own column again, so
 *  everyone who had it hidden by version 4's default sees it once more (it can still be hidden). */
const VERSION_NEW_SHOWN_COLUMNS: Record<number, string[]> = {
  5: ['key']
}

const toggleableColumns = computed(() =>
  allColumns.value.filter((col) => !ALWAYS_VISIBLE_COLUMNS.has(col.key))
)

const hiddenColumns = reactive<Set<string>>(new Set())

const saveColumnsToStorage = () => {
  try {
    localStorage.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify([...hiddenColumns]))
    localStorage.setItem(COLUMN_SETTINGS_VERSION_KEY, String(COLUMN_SETTINGS_VERSION))
  } catch (error) {
    console.error('Failed to save API key table columns:', error)
  }
}

const loadSavedColumns = () => {
  hiddenColumns.clear()
  try {
    const saved = localStorage.getItem(HIDDEN_COLUMNS_KEY)
    if (saved) {
      const parsed = JSON.parse(saved) as string[]
      const validColumnKeys = new Set(allColumns.value.map((col) => col.key))
      parsed
        .filter((key) =>
          typeof key === 'string' &&
          validColumnKeys.has(key) &&
          !ALWAYS_VISIBLE_COLUMNS.has(key)
        )
        .forEach((key) => hiddenColumns.add(key))
      const storedVersion = Number(localStorage.getItem(COLUMN_SETTINGS_VERSION_KEY) ?? '1')
      if (storedVersion < COLUMN_SETTINGS_VERSION) {
        for (let v = storedVersion + 1; v <= COLUMN_SETTINGS_VERSION; v++) {
          for (const key of VERSION_NEW_HIDDEN_COLUMNS[v] ?? []) {
            if (validColumnKeys.has(key) && !ALWAYS_VISIBLE_COLUMNS.has(key)) {
              hiddenColumns.add(key)
            }
          }
          for (const key of VERSION_NEW_SHOWN_COLUMNS[v] ?? []) hiddenColumns.delete(key)
        }
        saveColumnsToStorage()
      } else {
        localStorage.setItem(COLUMN_SETTINGS_VERSION_KEY, String(COLUMN_SETTINGS_VERSION))
      }
    } else {
      DEFAULT_HIDDEN_COLUMNS.forEach((key) => hiddenColumns.add(key))
      localStorage.setItem(COLUMN_SETTINGS_VERSION_KEY, String(COLUMN_SETTINGS_VERSION))
    }
  } catch (error) {
    console.error('Failed to load API key table columns:', error)
    DEFAULT_HIDDEN_COLUMNS.forEach((key) => hiddenColumns.add(key))
  }
}

const toggleColumn = (key: string) => {
  if (ALWAYS_VISIBLE_COLUMNS.has(key)) return
  if (hiddenColumns.has(key)) {
    hiddenColumns.delete(key)
  } else {
    hiddenColumns.add(key)
  }
  saveColumnsToStorage()
}

const isColumnVisible = (key: string) => !hiddenColumns.has(key)
const columnsAtDefault = computed(() => hiddenColumns.size === DEFAULT_HIDDEN_COLUMNS.length && DEFAULT_HIDDEN_COLUMNS.every((key) => hiddenColumns.has(key)))
const resetColumns = () => {
  hiddenColumns.clear()
  DEFAULT_HIDDEN_COLUMNS.forEach((key) => hiddenColumns.add(key))
  saveColumnsToStorage()
}

const columns = computed<Column[]>(() =>
  allColumns.value.filter((col) => ALWAYS_VISIBLE_COLUMNS.has(col.key) || !hiddenColumns.has(col.key))
)

const apiKeys = ref<ApiKey[]>([])
const cacheTTLOptions = computed(() => (['inherit', 'off', '5m', '1h'] as const).map((value) => ({
  value, label: t(`keys.cacheTTL.${value}`)
})))
const selectedIds = ref<number[]>([])
const showBulkEditModal = ref(false)
const selectedApiKeys = computed(() => apiKeys.value.filter((key) => selectedIds.value.includes(key.id)))

const handleSelectionChange = (ids: Array<string | number>) => {
  const visibleIds = new Set(apiKeys.value.map((key) => key.id))
  const next = [...new Set(ids.map(Number))].filter((id) => visibleIds.has(id))
  // Round 20: the same selection stays the same array (a refresh checks it; a new one re-rendered the table).
  if (!sameValue(next, selectedIds.value)) selectedIds.value = next
}

const handleBulkUpdated = (succeededIds: number[]) => {
  const succeeded = new Set(succeededIds)
  selectedIds.value = selectedIds.value.filter((id) => !succeeded.has(id))
  loadApiKeys()
}

const groups = ref<Group[]>([])
const loading = ref(false)
const submitting = ref(false)
const now = ref(new Date())
let resetTimer: ReturnType<typeof setInterval> | null = null
const usageStats = ref<Record<string, BatchApiKeyUsageStats>>({})
const userGroupRates = ref<Record<number, number>>({})

const pagination = ref({
  page: 1,
  page_size: getPersistedPageSize(),
  total: 0,
  pages: 0
})
const sortState = ref({
  sort_by: 'created_at',
  sort_order: 'desc' as 'asc' | 'desc'
})
// The table's arrows follow the sort the list is requested with, also while its column is hidden.
const tableSort = computed(() => ({ key: sortState.value.sort_by, order: sortState.value.sort_order }))

// Filter state
const filterSearch = ref('')
const filterStatus = ref('')
const filterGroupId = ref<string | number>('')

const showCreateModal = ref(false)
const showEditModal = ref(false)
const showDeleteDialog = ref(false)
const showResetQuotaDialog = ref(false)
const showResetRateLimitDialog = ref(false)
const showUseKeyModal = ref(false)
const showCcsImport = ref(false)
const ccsImportKey = ref<ApiKey | null>(null)
const selectedKey = ref<ApiKey | null>(null)
const copiedKeyId = ref<number | null>(null)
const groupSelectorKeyId = ref<number | null>(null)
// Starts from the settings the app already holds (the backend puts them in the page), so the endpoints sit in the
// toolbar from the first frame instead of arriving with the fresh copy and wrapping the row under the table's top
// (round 11: 980t load shift); the fresh copy still replaces them.
const publicSettings = ref<PublicSettings | null>(appStore.cachedPublicSettings ? { ...appStore.cachedPublicSettings } : null)
const dropdownRef = ref<HTMLElement | null>(null)
	// A sub-layer of the overlay stack (design spec 0.2): while open, Escape closes it before the layer or page
	// below, re-renders below keep their hands off its focus, and a dialog opening above closes it.
	const groupSelectorLayer = useOverlayLayer(() => groupSelectorKeyId.value !== null && !!dropdownPosition.value, { root: dropdownRef, modal: false, floor: 100000020, onEscape: () => { groupSelectorKeyId.value = null; dropdownPosition.value = null } })
const dropdownPosition = ref<{ top?: number; bottom?: number; left: number } | null>(null)
// The group picker in <body> is a layer above the page (theme/phone.css).
useRootClass(ROOT_LAYER_OPEN, () => groupSelectorKeyId.value !== null && !!dropdownPosition.value)
const groupButtonRefs = ref<Map<number, HTMLElement>>(new Map())
let abortController: AbortController | null = null

// Get the currently selected key for group change
const selectedKeyForGroup = computed(() => {
  if (groupSelectorKeyId.value === null) return null
  return apiKeys.value.find((k) => k.id === groupSelectorKeyId.value) || null
})

const setGroupButtonRef = (keyId: number, el: Element | ComponentPublicInstance | null) => {
  if (el instanceof HTMLElement) {
    groupButtonRefs.value.set(keyId, el)
  } else {
    groupButtonRefs.value.delete(keyId)
  }
}

const formData = ref({
  name: '',
  group_id: null as number | null,
  anthropic_cache_ttl_mode: 'inherit' as AnthropicCacheTTLMode,
  status: 'active' as 'active' | 'inactive',
  use_custom_key: false,
  custom_key: '',
  enable_ip_restriction: false,
  ip_whitelist: '',
  ip_blacklist: '',
  // Quota settings (empty = unlimited)
  enable_quota: false,
  quota: null as number | null,
  // Rate limit settings
  enable_rate_limit: false,
  rate_limit_5h: null as number | null,
  rate_limit_1d: null as number | null,
  rate_limit_7d: null as number | null,
  enable_expiration: false,
  expiration_preset: '30' as '7' | '30' | '90' | 'custom',
  expiration_date: ''
})

const showAnthropicCacheTTL = computed(() => groupSupportsAnthropicCacheTTL(
  groups.value.find((group) => group.id === formData.value.group_id) ??
  (selectedKey.value?.group_id === formData.value.group_id ? selectedKey.value?.group : undefined)
))

// 自定义Key验证
const customKeyError = computed(() => {
  if (!formData.value.use_custom_key || !formData.value.custom_key) {
    return ''
  }
  const key = formData.value.custom_key
  if (key.length < 16) {
    return t('keys.customKeyTooShort')
  }
  // 检查字符：只允许字母、数字、下划线、连字符
  if (!/^[a-zA-Z0-9_-]+$/.test(key)) {
    return t('keys.customKeyInvalidChars')
  }
  return ''
})

const statusOptions = computed(() => [
  { value: 'active', label: t('common.active') },
  { value: 'inactive', label: t('common.inactive') }
])

const shouldSubmitEditStatus = (key: ApiKey, status: 'active' | 'inactive') => {
  if (key.status === 'quota_exhausted' || key.status === 'expired') {
    return status === 'active'
  }
  return true
}

// Filter dropdown options
const groupFilterOptions = computed(() => [
  { value: '', label: t('keys.allGroups') },
  { value: 0, label: t('keys.noGroup') },
  ...groups.value.map((g) => ({ value: g.id, label: g.name }))
])

const statusFilterOptions = computed(() => [
  { value: '', label: t('keys.allStatus') },
  { value: 'active', label: t('keys.status.active') },
  { value: 'inactive', label: t('keys.status.inactive') },
  { value: 'quota_exhausted', label: t('keys.status.quota_exhausted') },
  { value: 'expired', label: t('keys.status.expired') }
])

const onFilterChange = () => {
  selectedIds.value = []
  pagination.value.page = 1
  loadApiKeys()
}

const onGroupFilterChange = (value: string | number | boolean | null) => {
  filterGroupId.value = value as string | number
  onFilterChange()
}

const onStatusFilterChange = (value: string | number | boolean | null) => {
  filterStatus.value = value as string
  onFilterChange()
}

// Convert groups to Select options format with rate multiplier and subscription type
const groupOptions = computed(() =>
  groups.value.map((group) => ({
    value: group.id,
    label: group.name,
    description: group.description,
    rate: group.rate_multiplier,
    userRate: userGroupRates.value[group.id] ?? null,
    peakRateEnabled: group.peak_rate_enabled,
    peakStart: group.peak_start,
    peakEnd: group.peak_end,
    peakRateMultiplier: group.peak_rate_multiplier,
    subscriptionType: group.subscription_type,
    platform: group.platform,
    // 后台关闭“向用户显示专属标识”时不标专属
    exclusive: group.is_exclusive && group.show_exclusive_badge !== false
  }))
)

const createProvider = ref<KeyGroupProvider>('anthropic')
const createProviderOptions = computed(() => KEY_GROUP_PROVIDERS.map((value) => ({
  value,
  label: t(`keys.providers.${value}`),
  count: groups.value.filter((group) => getKeyGroupProvider(group.platform) === value).length
})))

const formGroupOptions = computed(() => showEditModal.value
  ? groupOptions.value
  : groupOptions.value.filter((group) => getKeyGroupProvider(group.platform) === createProvider.value)
)

const selectCreateProvider = (provider: KeyGroupProvider) => {
  if (createProvider.value === provider) return
  createProvider.value = provider
  formData.value.group_id = null
}

// Also handles groups arriving after the create dialog has already opened.
watch([showCreateModal, createProviderOptions], ([isOpen, providers], [wasOpen]) => {
  if (!isOpen) return
  if (!wasOpen || !providers.some((provider) => provider.value === createProvider.value && provider.count > 0)) {
    selectCreateProvider(providers.find((provider) => provider.count > 0)?.value ?? 'anthropic')
  }
  if (!formGroupOptions.value.some((group) => group.value === formData.value.group_id)) {
    formData.value.group_id = null
  }
})

// Group dropdown search
const groupSearchQuery = ref('')
const filteredGroupOptions = computed(() => {
  const query = groupSearchQuery.value.trim().toLowerCase()
  if (!query) return groupOptions.value
  return groupOptions.value.filter((opt) => {
    return opt.label.toLowerCase().includes(query) ||
      (opt.description && opt.description.toLowerCase().includes(query))
  })
})

// Timers that outlive a click; cleared on unmount so none fires after the page has gone.
let copiedTimer: ReturnType<typeof setTimeout> | undefined
let ccsFocusTimer: ReturnType<typeof setTimeout> | undefined

/** The key's copy button (and the drawer's) answer in place for a moment; no toast. */
const copyToClipboard = async (text: string, keyId: number) => {
  const success = await clipboardCopy(text)
  if (success) {
    copiedKeyId.value = keyId
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copiedTimer = undefined
      if (copiedKeyId.value === keyId) copiedKeyId.value = null
    }, COPY_FEEDBACK_MS)
  }
}

const isAbortError = (error: unknown) => {
  if (!error || typeof error !== 'object') return false
  const { name, code } = error as { name?: string; code?: string }
  return name === 'AbortError' || code === 'ERR_CANCELED'
}

/*
 * Round 20 (p2 §3.5, the keys page's automatic refresh: 55–73 ms tasks at 6x CPU on a phone): a refresh changes only
 * what changed. Each key whose record is the same as the one on screen keeps its object, and the page keeps its array
 * when no record changed, so the table re-renders only the rows that changed (DataTableRow skips a row whose props are
 * the same). The usage figures are written key by key, only where they changed: a row reads its own key's figures, so
 * it re-renders for its own (replacing the whole map re-rendered every row). The first load writes everything, as before.
 */
const keepRecords = (next: ApiKey[]) => {
  const before = apiKeys.value.map((key) => toRaw(key))
  const byId = new Map(before.map((key) => [key.id, key]))
  const kept = next.map((key) => {
    const old = byId.get(key.id)
    return old && sameValue(old, key) ? old : key
  })
  if (kept.length !== before.length || kept.some((key, i) => key !== before[i])) apiKeys.value = kept
}
const keepStats = (next: Record<string, BatchApiKeyUsageStats>) => {
  const shown = usageStats.value
  for (const id of Object.keys(shown)) if (!(id in next)) delete shown[id]
  for (const [id, stats] of Object.entries(next)) if (!sameValue(shown[id], stats)) shown[id] = stats
}

const loadApiKeys = async () => {
  abortController?.abort()
  const controller = new AbortController()
  abortController = controller
  const { signal } = controller
  loading.value = true
  try {
    // Build filters
    const filters: {
      search?: string
      status?: string
      group_id?: number | string
      sort_by?: string
      sort_order?: 'asc' | 'desc'
    } = {}
    if (filterSearch.value) filters.search = filterSearch.value
    if (filterStatus.value) filters.status = filterStatus.value
    if (filterGroupId.value !== '') filters.group_id = filterGroupId.value
    filters.sort_by = sortState.value.sort_by
    filters.sort_order = sortState.value.sort_order

    const response = await keysAPI.list(pagination.value.page, pagination.value.page_size, filters, {
      signal
    })
    if (signal.aborted) return
    keepRecords(response.items)
    handleSelectionChange(selectedIds.value)
    pagination.value.total = response.total
    pagination.value.pages = response.pages

    // Load usage stats for all API keys in the list
    if (response.items.length > 0) {
      const keyIds = response.items.map((k) => k.id)
      try {
        const usageResponse = await usageAPI.getDashboardApiKeysUsage(keyIds, { signal })
        if (signal.aborted) return
        keepStats(usageResponse.stats)
      } catch (e) {
        if (!isAbortError(e)) {
          console.error('Failed to load usage stats:', e)
        }
      }
    }
  } catch (error) {
    if (isAbortError(error)) {
      return
    }
    appStore.showError(t('keys.failedToLoad'))
  } finally {
    if (abortController === controller) {
      loading.value = false
    }
  }
}

const loadGroups = async () => {
  try {
    groups.value = await userGroupsAPI.getAvailable()
  } catch (error) {
    console.error('Failed to load groups:', error)
  }
}

const loadUserGroupRates = async () => {
  try {
    userGroupRates.value = await userGroupsAPI.getUserGroupRates()
  } catch (error) {
    console.error('Failed to load user group rates:', error)
  }
}

const loadPublicSettings = async () => {
  try {
    publicSettings.value = await authAPI.getPublicSettings()
  } catch (error) {
    console.error('Failed to load public settings:', error)
  }
}

const openUseKeyModal = (key: ApiKey) => {
  selectedKey.value = key
  showUseKeyModal.value = true
}

const closeUseKeyModal = () => {
  showUseKeyModal.value = false
  selectedKey.value = null
}

const handlePageChange = (page: number) => {
  selectedIds.value = []
  pagination.value.page = page
  loadApiKeys()
}

const handlePageSizeChange = (pageSize: number) => {
  selectedIds.value = []
  pagination.value.page_size = pageSize
  pagination.value.page = 1
  loadApiKeys()
}

const handleSort = (key: string, order: 'asc' | 'desc') => {
  selectedIds.value = []
  sortState.value.sort_by = key
  sortState.value.sort_order = order
  pagination.value.page = 1
  loadApiKeys()
}

const editKey = (key: ApiKey) => {
  selectedKey.value = key
  const hasIPRestriction = (key.ip_whitelist?.length > 0) || (key.ip_blacklist?.length > 0)
  const hasExpiration = !!key.expires_at
  formData.value = {
    name: key.name,
    group_id: key.group_id,
    anthropic_cache_ttl_mode: key.anthropic_cache_ttl_mode ?? 'off',
    status: key.status === 'quota_exhausted' || key.status === 'expired' ? 'inactive' : key.status,
    use_custom_key: false,
    custom_key: '',
    enable_ip_restriction: hasIPRestriction,
    ip_whitelist: (key.ip_whitelist || []).join('\n'),
    ip_blacklist: (key.ip_blacklist || []).join('\n'),
    enable_quota: key.quota > 0,
    quota: key.quota > 0 ? key.quota : null,
    enable_rate_limit: (key.rate_limit_5h > 0) || (key.rate_limit_1d > 0) || (key.rate_limit_7d > 0),
    rate_limit_5h: key.rate_limit_5h || null,
    rate_limit_1d: key.rate_limit_1d || null,
    rate_limit_7d: key.rate_limit_7d || null,
    enable_expiration: hasExpiration,
    expiration_preset: 'custom',
    expiration_date: key.expires_at ? formatDateTimeLocal(key.expires_at) : ''
  }
  showEditModal.value = true
}

const toggleKeyStatus = async (key: ApiKey) => {
  const newStatus = key.status === 'active' ? 'inactive' : 'active'
  try {
    await keysAPI.toggleStatus(key.id, newStatus)
    appStore.showSuccess(
      newStatus === 'active' ? t('keys.keyEnabledSuccess') : t('keys.keyDisabledSuccess')
    )
    loadApiKeys()
  } catch (error) {
    appStore.showError(t('keys.failedToUpdateStatus'))
  }
}

const openGroupSelector = (key: ApiKey) => {
  if (groupSelectorKeyId.value === key.id) {
    groupSelectorKeyId.value = null
    dropdownPosition.value = null
  } else {
    const buttonEl = groupButtonRefs.value.get(key.id)
    if (buttonEl) {
      const rect = buttonEl.getBoundingClientRect()
      const dropdownEstHeight = 400 // estimated max dropdown height
      const dropdownEstWidth = Math.min(380, window.innerWidth - 16)
      const spaceBelow = window.innerHeight - rect.bottom
      const spaceAbove = rect.top
      // 夹取 left，避免窄屏下浮层超出视口右缘
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - dropdownEstWidth - 8))

      if (spaceBelow < dropdownEstHeight && spaceAbove > spaceBelow) {
        // Not enough space below, pop upward
        dropdownPosition.value = {
          bottom: window.innerHeight - rect.top + 4,
          left
        }
      } else {
        // Default: pop downward
        dropdownPosition.value = {
          top: rect.bottom + 4,
          left
        }
      }
    }
    groupSelectorKeyId.value = key.id
    groupSearchQuery.value = ''
  }
}

const changeGroup = async (key: ApiKey, newGroupId: number | null) => {
  groupSelectorKeyId.value = null
  dropdownPosition.value = null
  if (key.group_id === newGroupId) return

  try {
    await keysAPI.update(key.id, { group_id: newGroupId })
    appStore.showSuccess(t('keys.groupChangedSuccess'))
    loadApiKeys()
  } catch (error) {
    appStore.showError(t('keys.failedToChangeGroup'))
  }
}

const closeGroupSelector = (event: MouseEvent) => {
  const target = event.target as HTMLElement
  // Check if click is inside the dropdown or the trigger button
  if (!target.closest('.group\\/dropdown') && !dropdownRef.value?.contains(target)) {
    groupSelectorKeyId.value = null
    dropdownPosition.value = null
  }
}

const confirmDelete = (key: ApiKey) => {
  selectedKey.value = key
  showDeleteDialog.value = true
}

const handleSubmit = async () => {
  // Validate group_id is required
  if (formData.value.group_id === null) {
    appStore.showError(t('keys.groupRequired'))
    return
  }

  // Validate custom key if enabled
  if (!showEditModal.value && formData.value.use_custom_key) {
    if (!formData.value.custom_key) {
      appStore.showError(t('keys.customKeyRequired'))
      return
    }
    if (customKeyError.value) {
      appStore.showError(customKeyError.value)
      return
    }
  }

  // Parse IP lists only if IP restriction is enabled
  const parseIPList = (text: string): string[] =>
    text.split('\n').map(ip => ip.trim()).filter(ip => ip.length > 0)
  const ipWhitelist = formData.value.enable_ip_restriction ? parseIPList(formData.value.ip_whitelist) : []
  const ipBlacklist = formData.value.enable_ip_restriction ? parseIPList(formData.value.ip_blacklist) : []

  // Calculate quota value (null/empty/0 = unlimited, stored as 0)
  const quota = formData.value.quota && formData.value.quota > 0 ? formData.value.quota : 0

  // Calculate expiration
  let expiresInDays: number | undefined
  let expiresAt: string | null | undefined
  if (formData.value.enable_expiration && formData.value.expiration_date) {
    if (!showEditModal.value) {
      // Create mode: calculate days from date
      const expDate = new Date(formData.value.expiration_date)
      const now = new Date()
      const diffDays = Math.ceil((expDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
      expiresInDays = diffDays > 0 ? diffDays : 1
    } else {
      // Edit mode: use custom date directly
      expiresAt = new Date(formData.value.expiration_date).toISOString()
    }
  } else if (showEditModal.value) {
    // Edit mode: if expiration disabled or date cleared, send empty string to clear
    expiresAt = ''
  }

  // Calculate rate limit values (send 0 when toggle is off)
  const rateLimitData = formData.value.enable_rate_limit ? {
    rate_limit_5h: formData.value.rate_limit_5h && formData.value.rate_limit_5h > 0 ? formData.value.rate_limit_5h : 0,
    rate_limit_1d: formData.value.rate_limit_1d && formData.value.rate_limit_1d > 0 ? formData.value.rate_limit_1d : 0,
    rate_limit_7d: formData.value.rate_limit_7d && formData.value.rate_limit_7d > 0 ? formData.value.rate_limit_7d : 0,
  } : { rate_limit_5h: 0, rate_limit_1d: 0, rate_limit_7d: 0 }

  submitting.value = true
  try {
    if (showEditModal.value && selectedKey.value) {
      const updates: UpdateApiKeyRequest = {
        name: formData.value.name,
        group_id: formData.value.group_id,
        ip_whitelist: ipWhitelist,
        ip_blacklist: ipBlacklist,
        quota: quota,
        expires_at: expiresAt,
        rate_limit_5h: rateLimitData.rate_limit_5h,
        rate_limit_1d: rateLimitData.rate_limit_1d,
        rate_limit_7d: rateLimitData.rate_limit_7d,
      }
      if (formData.value.anthropic_cache_ttl_mode !== (selectedKey.value.anthropic_cache_ttl_mode ?? 'off')) {
        updates.anthropic_cache_ttl_mode = formData.value.anthropic_cache_ttl_mode
      }
      if (shouldSubmitEditStatus(selectedKey.value, formData.value.status)) {
        updates.status = formData.value.status
      }
      await keysAPI.update(selectedKey.value.id, updates)
      appStore.showSuccess(t('keys.keyUpdatedSuccess'))
    } else {
      const customKey = formData.value.use_custom_key ? formData.value.custom_key : undefined
      await keysAPI.create(
        formData.value.name,
        formData.value.group_id,
        customKey,
        ipWhitelist,
        ipBlacklist,
        quota,
        expiresInDays,
        rateLimitData,
        formData.value.anthropic_cache_ttl_mode
      )
      appStore.showSuccess(t('keys.keyCreatedSuccess'))
      // Only advance tour if active, on submit step, and creation succeeded
      if (onboardingStore.isCurrentStep('[data-tour="key-form-submit"]')) {
        onboardingStore.nextStep(500)
      }
    }
    closeModals()
    loadApiKeys()
  } catch (error: any) {
    const errorMsg = error.response?.data?.detail || t('keys.failedToSave')
    appStore.showError(errorMsg)
    // Don't advance tour on error
  } finally {
    submitting.value = false
  }
}

/**
 * 处理删除 API Key 的操作
 * 优化：错误处理改进，优先显示后端返回的具体错误消息（如权限不足等），
 * 若后端未返回消息则显示默认的国际化文本
 */
const handleDelete = async () => {
  if (!selectedKey.value) return

  try {
    await keysAPI.delete(selectedKey.value.id)
    appStore.showSuccess(t('keys.keyDeletedSuccess'))
    showDeleteDialog.value = false
    loadApiKeys()
  } catch (error: any) {
    // 优先使用后端返回的错误消息，提供更具体的错误信息给用户
    const errorMsg = error?.message || t('keys.failedToDelete')
    appStore.showError(errorMsg)
  }
}

const closeModals = () => {
  showCreateModal.value = false
  showEditModal.value = false
  selectedKey.value = null
  formData.value = {
    name: '',
    group_id: null,
    anthropic_cache_ttl_mode: 'inherit',
    status: 'active',
    use_custom_key: false,
    custom_key: '',
    enable_ip_restriction: false,
    ip_whitelist: '',
    ip_blacklist: '',
    enable_quota: false,
    quota: null,
    enable_rate_limit: false,
    rate_limit_5h: null,
    rate_limit_1d: null,
    rate_limit_7d: null,
    enable_expiration: false,
    expiration_preset: '30',
    expiration_date: ''
  }
}

// Show reset quota confirmation dialog
const confirmResetQuota = () => {
  showResetQuotaDialog.value = true
}

// Set expiration date based on quick select days
const setExpirationDays = (days: number) => {
  formData.value.expiration_preset = days.toString() as '7' | '30' | '90'
  const expDate = new Date()
  expDate.setDate(expDate.getDate() + days)
  formData.value.expiration_date = formatDateTimeLocal(expDate.toISOString())
}

// Reset quota used for an API key
const resetQuotaUsed = async () => {
  const key = selectedKey.value
  if (!key) return
  showResetQuotaDialog.value = false
  try {
    const updatedKey = await keysAPI.update(key.id, { reset_quota: true })
    appStore.showSuccess(t('keys.quotaResetSuccess'))
    key.quota_used = updatedKey.quota_used
    if (key.status !== updatedKey.status) {
      key.status = updatedKey.status
      if (selectedKey.value?.id === key.id) {
        formData.value.status = updatedKey.status === 'active' ? 'active' : 'inactive'
      }
    }
  } catch (error: any) {
    const errorMsg = error.response?.data?.detail || t('keys.failedToResetQuota')
    appStore.showError(errorMsg)
  }
}

// Show reset rate limit confirmation dialog (from edit modal)
const confirmResetRateLimit = () => {
  showResetRateLimitDialog.value = true
}

// Show reset rate limit confirmation dialog (from table row)
const confirmResetRateLimitFromTable = (row: ApiKey) => {
  selectedKey.value = row
  showResetRateLimitDialog.value = true
}

// Reset rate limit usage for an API key
const resetRateLimitUsage = async () => {
  if (!selectedKey.value) return
  showResetRateLimitDialog.value = false
  try {
    await keysAPI.update(selectedKey.value.id, { reset_rate_limit_usage: true })
    appStore.showSuccess(t('keys.rateLimitResetSuccess'))
    // Refresh key data
    await loadApiKeys()
    // Update the editing key with fresh data
    const refreshedKey = apiKeys.value.find(k => k.id === selectedKey.value!.id)
    if (refreshedKey) {
      selectedKey.value = refreshedKey
    }
  } catch (error: any) {
    const errorMsg = error.response?.data?.detail || t('keys.failedToResetRateLimit')
    appStore.showError(errorMsg)
  }
}

const ccsImportBaseUrl = computed(() => publicSettings.value?.api_base_url || window.location.origin)
const ccsImportSiteName = computed(() => (publicSettings.value?.site_name || 'xy2api').trim() || 'xy2api')

const importToCcswitch = (row: ApiKey) => {
  ccsImportKey.value = row
  showCcsImport.value = true
}

const executeCcsImport = (row: ApiKey, options: CcSwitchImportOptions) => {
  const deeplink = buildCcSwitchImportDeeplink({
    baseUrl: ccsImportBaseUrl.value,
    platform: row.group?.platform || 'anthropic',
    clientType: options.clientType,
    providerName: options.providerName,
    endpoint: options.endpoint,
    model: options.model,
    apiKey: row.key,
    usageScript: CC_SWITCH_USAGE_SCRIPT
  })

  try {
    window.open(deeplink, '_self')

    // Check if the protocol handler worked by detecting if we're still focused
    clearTimeout(ccsFocusTimer)
    ccsFocusTimer = setTimeout(() => {
      ccsFocusTimer = undefined
      if (document.hasFocus()) {
        // Still focused means the protocol handler likely failed
        appStore.showError(t('keys.ccSwitchNotInstalled'))
      }
    }, 100)
  } catch (error) {
    appStore.showError(t('keys.ccSwitchNotInstalled'))
  }
}

const handleCcsImport = (options: CcSwitchImportOptions) => {
  const row = ccsImportKey.value
  // The Import button stays clickable while the dialog fades out; a double
  // click or a click right after Esc must not open CC Switch again.
  if (!showCcsImport.value || !row) return
  closeCcsImport()
  executeCcsImport(row, options)
}

// Keep the key while the dialog fades out so its body does not collapse
// mid-transition; the next open replaces it.
const closeCcsImport = () => {
  showCcsImport.value = false
}

function formatResetTime(resetAt: string | null): string {
  if (!resetAt) return ''
  const diff = new Date(resetAt).getTime() - now.value.getTime()
  if (diff <= 0) return t('keys.resetNow')
  const days = Math.floor(diff / 86400000)
  const hours = Math.floor((diff % 86400000) / 3600000)
  const mins = Math.floor((diff % 3600000) / 60000)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${mins}m`
  return `${mins}m`
}

/* ---------------- list page type: bar, filters, paper, drawer, row menu ---------------- */
const REFRESH_MS = 30_000
const loadedAt = ref<string | null>(null)
watch(loading, (on) => {
  if (!on) loadedAt.value = new Date().toISOString()
})
const stamp = computed(() => (loadedAt.value ? hhmm(loadedAt.value) : null))
const auto = ref(false)
let autoTimer: ReturnType<typeof setInterval> | undefined
watch(auto, (on) => {
  clearInterval(autoTimer)
  if (on) autoTimer = setInterval(() => document.visibilityState === 'visible' && loadApiKeys(), REFRESH_MS)
})

let searchTimer: ReturnType<typeof setTimeout> | undefined
const onSearchInput = (value: string) => {
  filterSearch.value = value
  clearTimeout(searchTimer)
  searchTimer = setTimeout(onFilterChange, 300)
}
const optionText = (options: { value: unknown; label: string }[], value: unknown) => options.find((o) => o.value === value)?.label ?? String(value)
/** The chosen filters: chips on the bar from 768px, tags under the phone toolbar. */
const filterTags = computed<UsageFilterTag[]>(() => {
  const out: UsageFilterTag[] = []
  if (filterSearch.value) out.push({ key: 'search', label: t('common.search'), text: filterSearch.value })
  if (filterGroupId.value !== '') out.push({ key: 'group', label: t('keys.group'), text: optionText(groupFilterOptions.value, filterGroupId.value) })
  if (filterStatus.value) out.push({ key: 'status', label: t('common.status'), text: optionText(statusFilterOptions.value, filterStatus.value) })
  return out
})
const removeFilterTag = (key: string) => {
  if (key === 'search') filterSearch.value = ''
  if (key === 'group') filterGroupId.value = ''
  if (key === 'status') filterStatus.value = ''
  onFilterChange()
}
const clearAllFilters = () => {
  filterSearch.value = ''
  filterGroupId.value = ''
  filterStatus.value = ''
  onFilterChange()
}
const pageRange = computed(() => {
  const { page, page_size: size, total } = pagination.value
  return { from: total ? (page - 1) * size + 1 : 0, to: Math.min(page * size, total), total }
})
/** The sort while its column is hidden. */
const sortHint = computed(() => {
  const col = allColumns.value.find((c) => c.key === sortState.value.sort_by)
  if (!col || isColumnVisible(col.key) || ALWAYS_VISIBLE_COLUMNS.has(col.key)) return null
  return { label: col.label, order: sortState.value.sort_order }
})

const tableAreaRef = ref<HTMLElement | null>(null)
const keysTableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => keysTableRef.value?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(columns.value) })

/** A quota or window bar under 80% fills in the status green (as before the redesign); from 80% HBar's amber, then red. */
const healthyTone = (used: number, limit: number) => (limit > 0 && used / limit < 0.8 ? ('ok' as const) : null)
const money4 = (n: number | null | undefined) => `$${(Number.isFinite(n) ? (n as number) : 0).toFixed(4)}`
const usdFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const usd = (n: number | null | undefined) => `$${usdFmt.format(Number.isFinite(n) ? (n as number) : 0)}`

/** The list writes this year's time without its year (formatListDateTime): the time on the first line, the day under it. */
const timeOf = (value: string) => formatListDateTime(value).split(' ').pop() ?? ''
const dayOf = (value: string) => formatListDateTime(value).split(' ').slice(0, -1).join(' ')

/** The group's peak window as the capsule wrote it ("20:00-23:00 ×1.2 (UTC+08:00)"), or '' without one. */
const groupPeakText = (group: ApiKey['group']) =>
  formatPeakRateWindow(group, serverTimezoneLabel(appStore.cachedPublicSettings?.server_utc_offset))

/** A rate window's share used, whole percent ("24%"); at or over the limit amber, then red, as its bar was. */
const windowShare = (w: KeyWindow) => `${Math.round(w.limit > 0 ? (w.used / w.limit) * 100 : 0)}%`
const windowShareClass = (w: KeyWindow) => {
  const share = w.limit > 0 ? w.used / w.limit : 0
  return share >= 1 ? 'kd-share--err' : share >= 0.8 ? 'kd-share--warn' : undefined
}
/** The summary's tip: each window's amounts and when it resets (the drawer has the same with bars). */
const rateWindowsTip = (row: ApiKey): TipCard => ({
  title: t('keys.rateLimitColumn'),
  rows: keyWindows(row).map((w) => [w.id, `${usd(w.used)} / ${usd(w.limit)}`, w.resetAt ? formatResetTime(w.resetAt) : ''])
})

/* The drawer: a row click (not on its controls) opens it; J / K walk the page. */
const drawerId = ref<number | null>(null)
const drawerRow = computed(() => (drawerId.value == null ? null : (apiKeys.value.find((k) => k.id === drawerId.value) ?? null)))
const drawerIndex = computed(() => (drawerId.value == null ? -1 : apiKeys.value.findIndex((k) => k.id === drawerId.value)))
let rowClickOnControl = false
const noteRowClickTarget = (event: MouseEvent) => {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [data-stop], .dt-select')
}
const onRowClick = (row: ApiKey) => {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  drawerId.value = row.id
}
const stepDrawer = (dir: -1 | 1) => {
  const next = apiKeys.value[drawerIndex.value + dir]
  if (next) drawerId.value = next.id
}
const keyRowClass = (row: ApiKey) => (drawerId.value === row.id ? 'is-active' : undefined)

/* The row's "⋯": CC Switch, enable or disable, delete (a phone: use and edit first). The pick (reported before
   the close) acts on the row held from the opening, not on the open id. */
const rowMenu = reactive<{ id: number | null; anchor: HTMLElement | null; row: ApiKey | null }>({ id: null, anchor: null, row: null })
const rowMenuOpen = computed({
  get: () => rowMenu.id !== null,
  set: (v: boolean) => {
    if (!v) rowMenu.id = null
  }
})
const rowMenuKey = computed(() => apiKeys.value.find((k) => k.id === rowMenu.id) ?? null)
const rowMenuItems = computed<MenuItem[]>(() => {
  const k = rowMenuKey.value
  if (!k) return []
  return [
    ...(phone.value
      ? [
          { key: 'use', label: t('keys.useKey'), icon: 'terminal' as const },
          { key: 'edit', label: t('common.edit'), icon: 'edit' as const }
        ]
      : []),
    ...(!publicSettings.value?.hide_ccs_import_button ? [{ key: 'ccs', label: t('keys.importToCcSwitch'), icon: 'upload' as const }] : []),
    { key: 'toggle', label: k.status === 'active' ? t('keys.disable') : t('keys.enable'), icon: k.status === 'active' ? ('ban' as const) : ('checkCircle' as const) },
    { key: 'delete', label: t('common.delete'), icon: 'trash' as const, danger: true, separator: true }
  ]
})
const openRowMenu = (row: ApiKey, event: MouseEvent) => {
  if (rowMenu.id === row.id) {
    rowMenu.id = null
    return
  }
  rowMenu.anchor = event.currentTarget as HTMLElement
  rowMenu.row = row
  rowMenu.id = row.id
}
const onRowMenu = (item: MenuItem) => {
  const k = rowMenuKey.value ?? rowMenu.row
  rowMenu.id = null
  rowMenu.row = null
  if (!k) return
  if (item.key === 'use') openUseKeyModal(k)
  else if (item.key === 'edit') editKey(k)
  else if (item.key === 'ccs') importToCcswitch(k)
  else if (item.key === 'toggle') void toggleKeyStatus(k)
  else if (item.key === 'delete') confirmDelete(k)
}

/** The dashboard's "create key" lands here with ?create=1: the form opens, the address drops the flag. */
const openCreateFromRoute = () => {
  if (route.query.create !== '1') return
  showCreateModal.value = true
  const query = { ...route.query }
  delete query.create
  void router.replace({ query })
}

onMounted(() => {
  openCreateFromRoute()
  loadSavedColumns()
  loadApiKeys()
  loadGroups()
  loadUserGroupRates()
  loadPublicSettings()
  document.addEventListener('click', closeGroupSelector)
  resetTimer = setInterval(() => { now.value = new Date() }, 60000)
})

onUnmounted(() => {
  clearInterval(autoTimer)
  clearTimeout(searchTimer)
  clearTimeout(copiedTimer)
  clearTimeout(ccsFocusTimer)
  document.removeEventListener('click', closeGroupSelector)
  if (resetTimer) clearInterval(resetTimer)
})
</script>
