<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): "updated at", refresh, create; the chosen filters as chips. -->
    <PageBar :stamp="barStamp">
      <template v-if="!phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeBarChip" />
      </template>
      <template #actions>
        <UiButton icon-only icon="refresh" variant="ghost" :label="t('common.refresh')" :loading="loading" data-test="channel-refresh" @click="loadChannels" />
        <UiButton v-if="canManage" variant="primary" icon="plus" class="btn--foldable" :label="t('admin.channels.createChannel')" data-test="channel-create" @click="openCreateDialog" />
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="sheetChips.length" @clear-filters="removeBarChip('status')">
          <template #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ t('admin.channels.searchChannels') }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input :value="searchQuery" type="text" :placeholder="t('admin.channels.searchChannels')" class="table-toolbar__input" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
            </label>
          </template>
          <template #sheet>
            <div class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.channels.columns.status') }}</span>
              <Select :model-value="filters.status" :options="statusFilterOptions" :aria-label="t('admin.channels.columns.status')" @update:model-value="setStatusFilter(String($event ?? ''))" />
            </div>
          </template>
          <template #tags>
            <UiChip v-for="chip in sheetChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeBarChip(chip.key)" />
          </template>
          <template #actions>
            <ListColumnSettings :columns="descriptionColumn" :is-visible="columnVisibility.isVisible" :at-default="columnVisibility.atDefault.value" test-id="channel-columns" @toggle="columnVisibility.toggle" @reset="columnVisibility.reset" />
          </template>
          <template #info>
            <span>{{ t('common.table.count', { n: pagination.total.toLocaleString() }) }}</span>
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <ListToolRow
          v-if="!phone"
          :search="searchQuery"
          :placeholder="t('admin.channels.searchChannels')"
          :range="pageRange"
          @update:search="onSearchInput"
        >
          <UiSegmented :model-value="filters.status" size="sm" class="seg--tone" :options="statusSegments" :aria-label="t('admin.channels.columns.status')" data-test="channel-status-filter" @update:model-value="setStatusFilter" />
          <template #tools>
            <ListColumnSettings :columns="descriptionColumn" :is-visible="columnVisibility.isVisible" :at-default="columnVisibility.atDefault.value" test-id="channel-columns" @toggle="columnVisibility.toggle" @reset="columnVisibility.reset" />
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table ld-table--first-line relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
        <DataTable
          :head-class="paper.headClass.value"
          ref="dataTableRef"
          :scroll-label="t('admin.channels.title')"
          :columns="columns"
          :data="channels"
          :loading="loading"
          row-key="id"
          clickable-rows
          :row-class="channelRowClass"
          :server-side-sort="true"
          :sticky-actions-column="!phone"
          default-sort-key="created_at"
          default-sort-order="desc"
          @sort="handleSort"
          @row-click="onRowClick"
        >
          <template #cell-name="{ value }">
            <span class="cv-name"><BreakText :text="value" kind="name" /></span>
          </template>

          <template #cell-platforms="{ row }">
            <!-- Round 10: each platform word in its own colour (theme/accents.css data-pf), as the groups and accounts pages -->
            <span v-if="channelPlatformIds(row).length" class="cv-plats"><template v-for="(pf, i) in channelPlatformIds(row)" :key="pf"><span v-if="i" class="ld-sep">·</span><span class="cv-pf" :data-pf="pf">{{ platformWord(pf) }}</span></template></span>
            <CellEmpty v-else />
          </template>

          <template #cell-status="{ row }">
            <!-- The label is the switch's 40px touch area (a click on it clicks the switch). -->
            <label class="cv-switch">
              <UiSwitch
                :model-value="row.status === 'active'"
                :disabled="!canToggleStatus(row)"
                class="disabled:cursor-not-allowed disabled:opacity-50"
                @update:model-value="toggleChannelStatus(row)"
              />
              <span class="cv-switch__w" :class="{ 'ld-muted': row.status !== 'active' }">{{ row.status === 'active' ? t('admin.channels.statusActive') : t('admin.channels.statusDisabled') }}</span>
            </label>
          </template>

          <template #cell-group_count="{ row }">
            <span class="ld-num" :class="{ 'ld-muted': !(row.group_ids || []).length }" v-tip="groupNames(row) || undefined">{{ (row.group_ids || []).length }}</span>
          </template>

          <template #cell-description="{ row }">
            <span v-if="row.description" class="cv-desc">{{ row.description }}</span>
            <CellEmpty v-else />
          </template>

          <!-- Round 18 (G1): the pricing entries and the models they price, a column each -->
          <template #cell-pricing_count="{ row }">
            <span class="ld-num" :class="{ 'ld-muted': !(row.model_pricing || []).length }">{{ (row.model_pricing || []).length }}</span>
          </template>

          <template #cell-model_count="{ row }">
            <span class="ld-num" :class="{ 'ld-muted': !pricedModels(row) }">{{ pricedModels(row) }}</span>
          </template>

          <template #cell-created_at="{ value }">
            <span v-if="formatDate(value)" class="ld-num ld-muted">{{ formatDate(value) }}</span>
            <CellEmpty v-else />
          </template>

          <!-- From 768px: edit and "⋯"; a phone: "⋯" alone in the frozen 44px column (its first item edit). -->
          <template #cell-actions="{ row }">
            <div v-if="phone" class="ld-more">
              <button v-if="rowMenuItems.length" type="button" class="ld-more__btn" :class="{ 'is-open': rowMenu.row?.id === row.id }" :aria-label="`${t('common.more')} ${row.name}`" aria-haspopup="menu" data-test="row-more" @click.stop="openRowMenu(row, $event)">
                <Icon name="more" size="sm" />
              </button>
            </div>
            <div v-else class="ld-ops">
              <button v-if="canManage" type="button" class="ld-op" :aria-label="`${t('common.edit')} ${row.name}`" v-tip="t('common.edit')" data-test="row-edit" @click.stop="openEditDialog(row)">
                <Icon name="edit" size="sm" />
              </button>
              <button v-if="rowMenuItems.length" type="button" class="ld-op" :class="{ 'is-open': rowMenu.row?.id === row.id }" :aria-label="`${t('common.more')} ${row.name}`" aria-haspopup="menu" v-tip="t('common.more')" data-test="row-more" @click.stop="openRowMenu(row, $event)">
                <Icon name="more" size="sm" />
              </button>
            </div>
          </template>

          <template #empty>

            <p class="tbl-empty" data-test="table-empty">{{ t('admin.channels.noChannelsYet') }}</p>
          </template>
        </DataTable>
        </div>
        <Pagination v-if="paper.pageScroll.value && pagination.total > 0" class="ld-pager" :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>

      <template v-if="!paper.pageScroll.value && (pagination.total > 0 || loading)" #pagination>
        <Pagination :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </TablePageLayout>

    <UiMenu :open="rowMenu.row !== null" :anchor="rowMenu.anchor" :items="rowMenuItems" :aria-label="t('common.more')" @update:open="!$event && closeRowMenu()" @select="runRowItem" />

    <ChannelDrawer
      v-model:open="drawer.open"
      v-model:tab="drawer.tab"
      :channel="drawerChannel"
      :ids="rowIds"
      :groups="allGroups"
      :can-manage="canManage"
      :can-delete="canManage && has('users.balance_adjust')"
      :can-toggle-status="!!drawerChannel && canToggleStatus(drawerChannel)"
      @navigate="(id: number) => (drawer.id = id)"
      @full-edit="(channel: Channel) => closeDrawerThen(() => openEditDialog(channel))"
      @delete="(channel: Channel) => closeDrawerThen(() => handleDelete(channel))"
      @saved="mergeChannel"
    />

    <!-- Create/Edit Dialog -->
    <BaseDialog
      :show="showDialog"
      :title="editingChannel ? t('admin.channels.editChannel', 'Edit Channel') : t('admin.channels.createChannel', 'Create Channel')"
      width="extra-wide"
      @close="closeDialog"
    >
      <div class="channel-dialog-body">
        <!-- Tab Bar -->
        <div class="cv-tabs" role="tablist" :aria-label="editingChannel ? t('admin.channels.editChannel') : t('admin.channels.createChannel')">
          <!-- Basic Settings Tab -->
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'basic' ? 'true' : 'false'"
            @click="activeTab = 'basic'"
            class="cv-tab"
            :class="{ 'is-on': activeTab === 'basic' }"
          >
            {{ t('admin.channels.form.basicSettings') }}
          </button>
          <!-- Platform Tabs (only enabled) -->
          <button
            v-for="section in form.platforms.filter(s => s.enabled)"
            :key="section.platform"
            type="button"
            role="tab"
            :aria-selected="activeTab === section.platform ? 'true' : 'false'"
            @click="activeTab = section.platform"
            class="cv-tab"
            :class="{ 'is-on': activeTab === section.platform }"
          >
            <PlatformIcon :platform="section.platform" size="xs" />
            <span>{{ t('admin.groups.platforms.' + section.platform, catalogPlatformLabel(section.platform)) }}</span>
          </button>
        </div>

        <!-- Tab Content -->
        <form id="channel-form" @submit.prevent="handleSubmit" class="fd fd--wide flex-1 overflow-y-auto pt-4">
          <!-- Basic Settings Tab -->
          <div v-show="activeTab === 'basic'" v-swap-in="activeTab" class="space-y-5">
            <!-- Name -->
            <div class="fd-row">
              <label class="input-label">{{ t('admin.channels.form.name', 'Name') }} <span class="text-red-500">*</span></label>
              <input
                v-model="form.name"
                type="text"
                required
                class="input"
                :placeholder="t('admin.channels.form.namePlaceholder', 'Enter channel name')"
              />
            </div>

            <!-- Description -->
            <div class="fd-row">
              <label class="input-label">{{ t('admin.channels.form.description', 'Description') }}</label>
              <textarea
                v-model="form.description"
                rows="2"
                class="input"
                :placeholder="t('admin.channels.form.descriptionPlaceholder', 'Optional description')"
              ></textarea>
            </div>

            <!-- Status (edit only) -->
            <div class="fd-row" v-if="editingChannel">
              <label class="input-label">{{ t('admin.channels.form.status', 'Status') }}</label>
              <Select v-model="form.status" :options="statusEditOptions" />
            </div>

            <!-- Model Restriction -->
            <div class="fd-row">
              <label class="input-label">
                {{ t('admin.channels.form.restrictModels', 'Restrict Models') }}
                <UiHint :text="t('admin.channels.form.restrictModelsHint', 'When enabled, only models in the pricing list are allowed. Others will be rejected.')" />
              </label>
              <div class="cv-inline">
                <UiSwitch v-model="form.restrict_models" />
              </div>
            </div>

            <!-- Billing Basis -->
            <div class="fd-row">
              <label class="input-label">
                {{ t('admin.channels.form.billingModelSource', 'Billing Basis') }}
                <UiHint :text="t('admin.channels.form.billingModelSourceHint', 'Controls which model name is used for pricing lookup')" />
              </label>
              <Select v-model="form.billing_model_source" :options="billingModelSourceOptions" :aria-label="t('admin.channels.form.billingModelSource')" />
            </div>

            <!-- Platform Management -->
            <div class="fd-row">
              <label class="input-label">{{ t('admin.channels.form.platformConfig') }}</label>
              <div class="cv-chips">
                <label
                  v-for="p in platformOrder"
                  :key="p"
                  class="cv-chip"
                  :class="{ 'is-on': activePlatforms.includes(p) }"
                >
                  <input
                    type="checkbox"
                    :checked="activePlatforms.includes(p)"
                    class="ld-check"
                    @change="togglePlatform(p)"
                  />
                  <PlatformIcon :platform="p" size="xs" />
                  <span>{{ t('admin.groups.platforms.' + p, catalogPlatformLabel(p)) }}</span>
                </label>
              </div>
            </div>

            <!-- Apply Pricing to Account Stats (toggle only in basic settings) -->
            <div class="fd-row cv-rule">
              <label class="input-label">
                {{ t('admin.channels.form.applyPricingToAccountStats') }}
                <UiHint :text="t('admin.channels.form.applyPricingToAccountStatsDesc')" />
              </label>
              <div class="cv-inline">
                <UiSwitch
                  :disabled="pricingLocked"
                  :model-value="form.apply_pricing_to_account_stats"
                  @update:model-value="form.apply_pricing_to_account_stats = $event"
                />
              </div>
            </div>
          </div>

          <!-- Platform Tab Content -->
          <div
            v-for="(section, sIdx) in form.platforms"
            :key="'tab-' + section.platform"
            v-show="section.enabled && activeTab === section.platform"
            v-swap-in="activeTab"
            class="space-y-4"
          >
            <!-- Groups -->
            <div class="fd-row">
              <label class="input-label">
                {{ t('admin.channels.form.groups', 'Associated Groups') }} <span class="cv-req">*</span>
                <span v-if="section.group_ids.length > 0" class="cv-count">
                  {{ t('admin.channels.form.selectedCount', { count: section.group_ids.length }) }}
                </span>
              </label>
              <div class="cv-box">
                <div v-if="groupsLoading" class="py-2 text-center text-xs text-gray-500">
                  {{ t('common.loading', 'Loading...') }}
                </div>
                <div v-else-if="getGroupsForPlatform(section.platform).length === 0" class="py-2 text-center text-xs text-gray-500">
                  {{ t('admin.channels.form.noGroupsAvailable', 'No groups available') }}
                </div>
                <div v-else class="cv-chips">
                  <label
                    v-for="group in getGroupsForPlatform(section.platform)"
                    :key="group.id"
                    class="cv-chip cv-chip--sm"
                    :class="{ 'is-on': section.group_ids.includes(group.id), 'is-taken': isGroupInOtherChannel(group.id, section.platform) }"
                  >
                    <input
                      type="checkbox"
                      :checked="section.group_ids.includes(group.id)"
                      :disabled="isGroupInOtherChannel(group.id, section.platform) || !has('users.balance_adjust')"
                      class="ld-check"
                      @change="toggleGroupInSection(sIdx, group.id)"
                    />
                    <span class="cv-chip__name">{{ group.name }}</span>
                    <span class="cv-chip__meta">×{{ group.rate_multiplier }}</span>
                    <span class="cv-chip__meta">{{ group.account_count || 0 }}</span>
                    <span
                      v-if="isGroupInOtherChannel(group.id, section.platform)"
                      class="cv-chip__meta"
                    >{{ getGroupInOtherChannelLabel(group.id) }}</span>
                  </label>
                </div>
              </div>
            </div>

            <!-- Web Search Emulation (Anthropic only, hidden when global disabled) -->
            <div v-if="section.platform === 'anthropic' && webSearchGlobalEnabled" class="fd-row cv-rule">
              <label class="input-label">{{ t('admin.channels.form.webSearchEmulation') }}</label>
              <div class="cv-inline">
                <UiSwitch v-model="section.web_search_emulation" />
                <p class="cv-warn">{{ t('admin.channels.form.webSearchEmulationHint') }}</p>
              </div>
            </div>

            <!-- Codex Image Generation Bridge (OpenAI only) -->
            <div v-if="section.platform === 'openai'" class="fd-row cv-rule">
              <label class="input-label">{{ t('admin.channels.form.codexImageGenerationBridge') }}</label>
              <div class="cv-inline">
                <UiSwitch v-model="section.codex_image_generation_bridge" />
                <p class="cv-warn">{{ t('admin.channels.form.codexImageGenerationBridgeHint') }}</p>
              </div>
            </div>

            <!-- Bedrock CC Compatibility (Anthropic only) -->
            <div v-if="section.platform === 'anthropic'" class="fd-row cv-rule">
              <label class="input-label">{{ t('admin.channels.form.bedrockCCCompat') }}</label>
              <div class="cv-inline">
                <UiSwitch v-model="section.bedrock_cc_compat" />
                <p class="cv-warn">{{ t('admin.channels.form.bedrockCCCompatHint') }}</p>
              </div>
            </div>

            <!-- Model Mapping -->
            <div class="cv-block">
              <div class="cv-block__head">
                <span class="cv-block__title">{{ t('admin.channels.form.modelMapping', 'Model Mapping') }}</span>
                <button type="button" @click="addMappingEntry(sIdx)" class="btn btn--ghost btn--sm">
                  <Icon name="plus" size="sm" />{{ t('common.add', 'Add') }}
                </button>
              </div>
              <div
                v-if="Object.keys(section.model_mapping).length === 0"
                class="cv-empty"
              >
                {{ t('admin.channels.form.noMappingRules', 'No mapping rules. Click "Add" to create one.') }}
              </div>
              <div v-else class="space-y-1">
                <div
                  v-for="(_, srcModel) in section.model_mapping"
                  :key="srcModel"
                  class="flex items-center gap-2"
                >
                  <input
                    :value="srcModel"
                    type="text"
                    class="input flex-1 text-xs"
                    :placeholder="t('admin.channels.form.mappingSource', 'Source model')"
                    @change="renameMappingKey(sIdx, srcModel, ($event.target as HTMLInputElement).value)"
                  />
                  <span class="text-gray-400 text-xs">→</span>
                  <input
                    :value="section.model_mapping[srcModel]"
                    type="text"
                    class="input flex-1 text-xs"
                    :placeholder="t('admin.channels.form.mappingTarget', 'Target model')"
                    @input="section.model_mapping[srcModel] = ($event.target as HTMLInputElement).value"
                  />
                  <button
                    type="button"
                    @click="removeMappingEntry(sIdx, srcModel)"
                    class="ld-op"
                    :aria-label="t('common.delete')"
                  >
                    <Icon name="trash" size="sm" />
                  </button>
                </div>
              </div>
            </div>

            <!-- Model Pricing -->
            <fieldset :disabled="pricingLocked" :inert="pricingLocked" class="cv-block">
              <div class="cv-block__head">
                <span class="cv-block__title">{{ t('admin.channels.form.modelPricing', 'Model Pricing') }}</span>
                <div class="flex items-center gap-2">
                  <button
                    v-if="supportsPricingModelSync(section.platform)"
                    type="button"
                    @click="syncLatestModels(sIdx)"
                    :disabled="!!syncingPlatform"
                    class="btn btn--ghost btn--sm"
                  >
                    {{ syncingPlatform === section.platform ? t('admin.channels.form.syncingModels') : t('admin.channels.form.syncLatestModels') }}
                  </button>
                  <button type="button" @click="addPricingEntry(sIdx)" class="btn btn--ghost btn--sm">
                    <Icon name="plus" size="sm" />{{ t('common.add', 'Add') }}
                  </button>
                </div>
              </div>
              <div
                v-if="section.model_pricing.length === 0"
                class="cv-empty"
              >
                {{ t('admin.channels.form.noPricingRules', 'No pricing rules yet. Click "Add" to create one.') }}
              </div>
              <div v-else class="space-y-2">
                <PricingEntryCard
                  v-for="(entry, idx) in section.model_pricing"
                  :key="idx"
                  :entry="entry"
                  :platform="section.platform"
                  enable-time-pricing
                  enable-tier-multipliers
                  @update="updatePricingEntry(sIdx, idx, $event)"
                  @remove="removePricingEntry(sIdx, idx)"
                />
              </div>
            </fieldset>

            <!-- Account Stats Pricing Rules (per-platform, always visible) -->
            <fieldset :disabled="pricingLocked" :inert="pricingLocked" data-testid="account-stats-pricing" class="cv-block space-y-3">
              <div class="cv-block__head">
                <span class="cv-block__title">{{ t('admin.channels.form.accountStatsPricingRules') }}</span>
                <button
                  type="button"
                  @click="addAccountStatsRule(sIdx)"
                  class="btn btn--ghost btn--sm"
                >
                  <Icon name="plus" size="sm" />{{ t('admin.channels.form.addRule') }}
                </button>
              </div>

              <!-- Filter rules for this platform's groups -->
              <p
                v-if="section.account_stats_pricing_rules.length === 0"
                class="cv-empty"
              >
                {{ t('admin.channels.form.noRulesConfigured') }}
              </p>

              <div
                v-for="(rule, ruleIndex) in section.account_stats_pricing_rules"
                :key="ruleIndex"
                class="cv-card space-y-3"
              >
                <div class="flex items-center justify-between gap-3">
                  <input
                    v-model="rule.name"
                    :placeholder="t('admin.channels.form.ruleName')"
                    :aria-label="t('admin.channels.form.ruleName')"
                    class="input cv-rule-name"
                  />
                  <button type="button" @click="removeAccountStatsRule(sIdx, ruleIndex)" class="btn btn--ghost btn--sm ld-bulk__danger">
                    {{ t('common.delete') }}
                  </button>
                </div>

                <div>
                  <span class="cv-sub-k">{{ t('admin.channels.form.ruleGroups') }}</span>
                  <div class="cv-chips mt-1">
                    <label
                      v-for="gid in section.group_ids"
                      :key="gid"
                      class="cv-chip cv-chip--sm"
                      :class="{ 'is-on': rule.group_ids.includes(gid) }"
                    >
                      <input type="checkbox" :checked="rule.group_ids.includes(gid)" class="ld-check" @change="rule.group_ids.includes(gid) ? rule.group_ids.splice(rule.group_ids.indexOf(gid), 1) : rule.group_ids.push(gid)" />
                      <span class="cv-chip__name">{{ getGroupNameById(gid) }}</span>
                    </label>
                  </div>
                  <p v-if="section.group_ids.length === 0" class="mt-1 text-xs text-gray-400">
                    {{ t('admin.channels.form.noGroupsInChannel') }}
                  </p>
                </div>

                <div>
                  <span class="cv-sub-k">{{ t('admin.channels.form.ruleAccounts') }}<UiHint :text="t('admin.channels.form.ruleAccountsHint')" /></span>
                  <!-- Selected account chips -->
                  <div class="mt-1 flex flex-wrap gap-1">
                    <span
                      v-for="accountId in rule.account_ids"
                      :key="accountId"
                      class="cv-chip cv-chip--sm is-on"
                    >
                      <span class="cv-chip__name">{{ getRuleAccountLabel(accountId) }}</span>
                      <button type="button" @click="removeRuleAccount(rule, accountId)" class="cv-chip__x" :aria-label="t('common.remove')">
                        <Icon name="x" size="xs" />
                      </button>
                    </span>
                  </div>
                  <!-- Account search input -->
                  <div class="relative mt-1 rule-account-search-container">
                    <input
                      v-model="ruleAccountSearchKeyword[`${section.platform}-${ruleIndex}`]"
                      type="text"
                      class="input text-sm"
                      :placeholder="t('admin.channels.form.searchAccountPlaceholder')"
                      @input="onRuleAccountSearchInput(section.platform, ruleIndex)"
                      @focus="onRuleAccountSearchFocus(section.platform, ruleIndex)"
                    />
                    <!-- Search results dropdown -->
                    <div
                      v-if="showRuleAccountDropdown[`${section.platform}-${ruleIndex}`] && (ruleAccountSearchResults[`${section.platform}-${ruleIndex}`]?.length ?? 0) > 0"
                      class="cv-pick"
                    >
                      <button
                        v-for="account in ruleAccountSearchResults[`${section.platform}-${ruleIndex}`]"
                        :key="account.id"
                        type="button"
                        @click="selectRuleAccount(rule, account, section.platform, ruleIndex)"
                        class="cv-pick__opt"
                        :disabled="rule.account_ids.includes(account.id)"
                      >
                        <span class="cv-chip__name">{{ account.name }}</span>
                        <span class="ld-muted ld-num">#{{ account.id }}</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <div class="mb-1 flex items-center justify-between">
                    <span class="cv-sub-k">{{ t('admin.channels.form.ruleModelPricing') }}</span>
                    <button type="button" @click="addRulePricingEntry(sIdx, ruleIndex)" class="btn btn--ghost btn--sm">
                      <Icon name="plus" size="sm" />{{ t('common.add') }}
                    </button>
                  </div>
                  <div v-if="rule.pricing.length === 0" class="cv-empty">
                    {{ t('admin.channels.form.noPricingRules') }}
                  </div>
                  <div v-else class="space-y-2">
                    <PricingEntryCard
                      v-for="(entry, pIdx) in rule.pricing"
                      :key="pIdx"
                      :entry="entry"
                      :platform="section.platform"
                      @update="rule.pricing.splice(pIdx, 1, $event)"
                      @remove="removeRulePricingEntry(sIdx, ruleIndex, pIdx)"
                    />
                  </div>
                </div>
              </div>
            </fieldset>
          </div>
        </form>
      </div>

      <template #footer>
        <div class="flex justify-end gap-3">
          <button @click="closeDialog" type="button" class="btn btn--secondary">
            {{ t('common.cancel', 'Cancel') }}
          </button>
          <button
            type="submit"
            form="channel-form"
            :disabled="submitting"
            class="btn btn--primary"
          >
            {{ submitting
              ? t('common.submitting', 'Submitting...')
              : editingChannel
                ? t('common.update', 'Update')
                : t('common.create', 'Create')
            }}
          </button>
        </div>
      </template>
    </BaseDialog>

    <!-- Delete Confirmation -->
    <ConfirmDialog
      :show="showDeleteDialog"
      :title="t('admin.channels.deleteChannel', 'Delete Channel')"
      :message="deleteConfirmMessage"
      :confirm-text="t('common.delete', 'Delete')"
      :cancel-text="t('common.cancel', 'Cancel')"
      :danger="true"
      @confirm="confirmDelete"
      @cancel="showDeleteDialog = false"
    />
  </AppLayout>
</template>

<script setup lang="ts">
import { vSwapIn } from '@/utils/swapIn'
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { extractApiErrorCode, extractApiErrorMessage } from '@/utils/apiError'
import { adminAPI } from '@/api/admin'
import type { Channel, ChannelModelPricing, CreateChannelRequest, UpdateChannelRequest, AccountStatsPricingRule } from '@/api/admin/channels'
import type { PricingFormEntry } from '@/components/admin/channel/types'
import { apiIntervalsToForm, apiTimePricingToForm, createDefaultTimePricingForm, findModelConflict, formIntervalsToAPI, formReasoningEffortMultipliersToAPI, formTimePricingToAPI, tierMultipliersToAPI, tierMultiplierError, mTokToPerToken, perTokenToMTok, validateIntervals, validateReasoningEffortMultipliers, validateTimePricing } from '@/components/admin/channel/types'
import type { AdminGroup, GroupPlatform } from '@/types'
import type { Column } from '@/components/common/types'
import { platformLabel as catalogPlatformLabel } from '@/utils/platformColors'
import { listPlatformIds, supportsPricingModelSync } from '@/constants/platformCatalog'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import { stampTime } from '@/components/layout/shellBar'
import AccountBarChips, { type BarChip } from '@/components/desk/AccountBarChips.vue'
import ChannelDrawer, { type ChannelDrawerTab } from '@/components/admin/channel/drawer/ChannelDrawer.vue'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import '@/components/desk/list/formDialog.css'
import UiHint from '@/components/ui/UiHint.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { categoryTone } from '@/utils/categoryTone'
import UiChip from '@/components/ui/UiChip.vue'
import type { MenuItem } from '@/components/ui/types'
import { vTip } from '@/utils/tip'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import Select from '@/components/common/Select.vue'
import Icon from '@/components/icons/Icon.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import CellEmpty from '@/components/common/CellEmpty.vue'
import BreakText from '@/components/common/BreakText.vue'
import { formatListDateTime } from '@/utils/format'
import { useTableViewport } from '@/composables/useTableViewport'
import PlatformIcon from '@/components/common/PlatformIcon.vue'
import PricingEntryCard from '@/components/admin/channel/PricingEntryCard.vue'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { useKeyedDebouncedSearch } from '@/composables/useKeyedDebouncedSearch'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { useAdminAccessStore } from '@/stores/adminAccess'

const { t } = useI18n()
const { phone, desktop } = useTableViewport()
const appStore = useAppStore()
const { canManage, has } = useAdminPermission('channels')
const adminAccess = useAdminAccessStore()

// Web Search global enabled state (loaded once on mount)
const webSearchGlobalEnabled = ref(false)
async function loadWebSearchGlobalState() {
  if (adminAccess.isOperator) {
    await adminAccess.ensureLoaded()
    webSearchGlobalEnabled.value = adminAccess.settings?.web_search_emulation_enabled === true
    return
  }
  try {
    const cfg = await adminAPI.settings.getWebSearchEmulationConfig()
    webSearchGlobalEnabled.value = cfg?.enabled === true && (cfg?.providers?.length ?? 0) > 0
  } catch (err: unknown) {
    console.warn('Failed to load web search global state:', err)
    webSearchGlobalEnabled.value = false
  }
}

// ── Form-level pricing rule type (per-platform) ──
interface FormPricingRule {
  name: string
  group_ids: number[]
  account_ids: number[]
  pricing: PricingFormEntry[]
}

// ── Platform Section type ──
interface PlatformSection {
  platform: GroupPlatform
  enabled: boolean
  collapsed: boolean
  group_ids: number[]
  model_mapping: Record<string, string>
  model_pricing: PricingFormEntry[]
  web_search_emulation: boolean
  codex_image_generation_bridge: boolean
  bedrock_cc_compat: boolean
  account_stats_pricing_rules: FormPricingRule[]
}

// ── Table columns ──
const descriptionColumn = computed(() => [{ key: 'description', label: t('admin.channels.columns.description') }])
const columnVisibility = useColumnVisibility({
  keys: computed(() => ['description']),
  wide: { storageKey: 'admin-channels-hidden-columns' },
  narrow: { storageKey: 'admin-channels-hidden-columns-phone', defaultHidden: ['description'] }
})
const columns = computed<Column[]>(() => [
  // Round 18 (G1, G2): one field a column, each as wide as its content — the name, its description (wrapping inside
  // 320px), the platforms (from the groups and prices), the counts right-aligned
  // (G3): groups (named in the tip), pricing entries and the models they price.
  { key: 'name', label: t('admin.channels.columns.name', 'Name'), sortable: true, wrap: 200 },
  ...(columnVisibility.isVisible('description') ? [{ ...descriptionColumn.value[0], sortable: false, wrap: 320 }] : []),
  { key: 'platforms', label: t('admin.channelsDesk.platforms'), sortable: false },
  { key: 'group_count', label: t('admin.channels.columns.groups', 'Groups'), sortable: false, align: 'right' },
  { key: 'pricing_count', label: t('admin.channels.columns.pricingEntries'), sortable: false, align: 'right' },
  { key: 'model_count', label: t('admin.channels.columns.models'), sortable: false, align: 'right' },
  { key: 'status', label: t('admin.channels.columns.status', 'Status'), sortable: true },
  { key: 'created_at', label: t('admin.channels.columns.createdAt', 'Created'), sortable: true },
  { key: 'actions', label: t('admin.channels.columns.actions', 'Actions'), sortable: false }
])

const statusFilterOptions = computed(() => [
  { value: '', label: t('admin.channels.allStatus', 'All Status') },
  { value: 'active', label: t('admin.channels.statusActive', 'Active') },
  { value: 'disabled', label: t('admin.channels.statusDisabled', 'Disabled') }
])

const statusEditOptions = computed(() => [
  { value: 'active', label: t('admin.channels.statusActive', 'Active') },
  { value: 'disabled', label: t('admin.channels.statusDisabled', 'Disabled') }
])

const billingModelSourceOptions = computed(() => [
  { value: 'channel_mapped', label: t('admin.channels.form.billingModelSourceChannelMapped', 'Bill by channel-mapped model') },
  { value: 'requested', label: t('admin.channels.form.billingModelSourceRequested', 'Bill by requested model') },
  { value: 'upstream', label: t('admin.channels.form.billingModelSourceUpstream', 'Bill by final upstream model') },
  { value: 'response_model', label: t('admin.channels.form.billingModelSourceResponse', 'Bill by upstream response model') }
])

// ── State ──
const channels = ref<Channel[]>([])
const loading = ref(false)
const searchQuery = ref('')
const filters = reactive({ status: '' })
const pagination = reactive({
  page: 1,
  page_size: getPersistedPageSize(),
  total: 0
})
const sortState = reactive({
  sort_by: 'created_at',
  sort_order: 'desc' as 'asc' | 'desc'
})

// Dialog state
const showDialog = ref(false)
const editingChannel = ref<Channel | null>(null)
const submitting = ref(false)
const showDeleteDialog = ref(false)
const deletingChannel = ref<Channel | null>(null)
const activeTab = ref<string>('basic')

// Groups
const allGroups = ref<AdminGroup[]>([])
const groupsLoading = ref(false)

// All channels for group-conflict detection (independent of current page)
const allChannelsForConflict = ref<Channel[]>([])

// Form data
const form = reactive({
  name: '',
  description: '',
  status: 'active',
  restrict_models: false,
  billing_model_source: 'channel_mapped' as string,
  platforms: [] as PlatformSection[],
  apply_pricing_to_account_stats: false,
})

let abortController: AbortController | null = null

// ── Platform config ──
// 平台清单中的全部具体平台（展示顺序）。
const platformOrder = computed<GroupPlatform[]>(() => listPlatformIds())
// Composite pricing/mapping may target every concrete schedulable provider.
const compositePlatforms = platformOrder

// ── Helpers ──
/** The list's date (item 18): this year's without the year ("11-20"), an earlier one with it ("2025-03-04"); no time. */
function formatDate(value: string): string {
  return formatListDateTime(value).split(' ')[0]
}

// ── Platform section helpers ──
const activePlatforms = computed(() => form.platforms.filter(s => s.enabled).map(s => s.platform))

function addPlatformSection(platform: GroupPlatform) {
  form.platforms.push({
    platform,
    enabled: true,
    collapsed: false,
    group_ids: [],
    model_mapping: {},
    model_pricing: [],
    web_search_emulation: false,
    codex_image_generation_bridge: false,
    bedrock_cc_compat: false,
    account_stats_pricing_rules: [],
  })
}

function togglePlatform(platform: GroupPlatform) {
  const section = form.platforms.find(s => s.platform === platform)
  if (section) {
    section.enabled = !section.enabled
    if (!section.enabled && activeTab.value === platform) {
      activeTab.value = 'basic'
    }
  } else {
    addPlatformSection(platform)
  }
}

function getGroupsForPlatform(platform: GroupPlatform): AdminGroup[] {
  return allGroups.value.filter(
    g => g.platform === platform || (g.platform === 'composite' && compositePlatforms.value.includes(platform))
  )
}

// ── Group helpers ──
const groupToChannelMap = computed(() => {
  const map = new Map<number, Channel>()
  for (const ch of allChannelsForConflict.value) {
    if (editingChannel.value && ch.id === editingChannel.value.id) continue
    for (const gid of ch.group_ids || []) {
      map.set(gid, ch)
    }
  }
  return map
})

function isGroupInOtherChannel(groupId: number, _platform: string): boolean {
  return groupToChannelMap.value.has(groupId)
}

function getGroupChannelName(groupId: number): string {
  return groupToChannelMap.value.get(groupId)?.name || ''
}

function getGroupInOtherChannelLabel(groupId: number): string {
  const name = getGroupChannelName(groupId)
  return t('admin.channels.form.inOtherChannel', { name }, `In "${name}"`)
}

const deleteConfirmMessage = computed(() => {
  const name = deletingChannel.value?.name || ''
  return t(
    'admin.channels.deleteConfirm',
    { name },
    `Are you sure you want to delete channel "${name}"? This action cannot be undone.`
  )
})

function toggleGroupInSection(sectionIdx: number, groupId: number) {
  const section = form.platforms[sectionIdx]
  const idx = section.group_ids.indexOf(groupId)
  if (idx >= 0) {
    section.group_ids.splice(idx, 1)
  } else {
    section.group_ids.push(groupId)
  }
}

// ── Pricing helpers ──
function addPricingEntry(sectionIdx: number) {
  form.platforms[sectionIdx].model_pricing.push({
    models: [],
    billing_mode: 'token',
    input_price: null,
    output_price: null,
    cache_write_price: null,
    cache_write_1h_price: null,
    cache_read_price: null,
    fast_multiplier: null,
    flex_multiplier: null,
    reasoning_effort_multipliers: null,
    image_input_price: null,
    image_output_price: null,
    per_request_price: null,
    intervals: [],
    time_pricing: createDefaultTimePricingForm()
  })
}

const syncingPlatform = ref<string | null>(null)

async function syncLatestModels(sectionIdx: number) {
  const section = form.platforms[sectionIdx]
  if (!section || syncingPlatform.value || !supportsPricingModelSync(section.platform)) return
  const platform = section.platform
  syncingPlatform.value = platform
  try {
    const result = await adminAPI.channels.syncPricingModels(platform)
    // Collect all model names already present in this platform's pricing entries
    const existingModels = new Set<string>()
    for (const entry of section.model_pricing) {
      for (const m of entry.models) existingModels.add(m)
    }
    const newModels = result.models.filter(m => !existingModels.has(m))
    if (newModels.length === 0) {
      appStore.showSuccess(t('admin.channels.form.syncModelsAlreadyUpToDate'))
      return
    }
    // Add new models as a single new pricing entry (user fills in prices)
    section.model_pricing.push({
      models: newModels,
      billing_mode: 'token',
      input_price: null,
      output_price: null,
      cache_write_price: null,
      cache_write_1h_price: null,
      cache_read_price: null,
      fast_multiplier: null,
      flex_multiplier: null,
      reasoning_effort_multipliers: null,
      image_input_price: null,
      image_output_price: null,
      per_request_price: null,
      intervals: [],
      time_pricing: createDefaultTimePricingForm()
    })
    appStore.showSuccess(t('admin.channels.form.syncModelsSuccess', { count: newModels.length }))
  } catch (error) {
    appStore.showError(extractApiErrorMessage(error, t('admin.channels.form.syncModelsError')))
  } finally {
    syncingPlatform.value = null
  }
}

function updatePricingEntry(sectionIdx: number, idx: number, updated: PricingFormEntry) {
  form.platforms[sectionIdx].model_pricing.splice(idx, 1, updated)
}

function removePricingEntry(sectionIdx: number, idx: number) {
  form.platforms[sectionIdx].model_pricing.splice(idx, 1)
}

// ── Model Mapping helpers ──
function addMappingEntry(sectionIdx: number) {
  const mapping = form.platforms[sectionIdx].model_mapping
  let key = ''
  let i = 1
  while (key === '' || key in mapping) {
    key = `model-${i}`
    i++
  }
  mapping[key] = ''
}

function removeMappingEntry(sectionIdx: number, key: string) {
  delete form.platforms[sectionIdx].model_mapping[key]
}

function renameMappingKey(sectionIdx: number, oldKey: string, newKey: string) {
  newKey = newKey.trim()
  if (!newKey || newKey === oldKey) return
  const mapping = form.platforms[sectionIdx].model_mapping
  if (newKey in mapping) return
  const value = mapping[oldKey]
  delete mapping[oldKey]
  mapping[newKey] = value
}

// ── Account Stats Pricing helpers ──
function addAccountStatsRule(sectionIdx: number) {
  form.platforms[sectionIdx].account_stats_pricing_rules.push({
    name: '',
    group_ids: [],
    account_ids: [],
    pricing: []
  })
}

function addRulePricingEntry(sectionIdx: number, ruleIndex: number) {
  form.platforms[sectionIdx].account_stats_pricing_rules[ruleIndex].pricing.push({
    models: [],
    billing_mode: 'token',
    input_price: null,
    output_price: null,
    cache_write_price: null,
    cache_write_1h_price: null,
    cache_read_price: null,
    image_input_price: null,
    image_output_price: null,
    per_request_price: null,
    intervals: [],
    time_pricing: createDefaultTimePricingForm()
  })
}

function removeAccountStatsRule(sectionIdx: number, ruleIndex: number) {
  form.platforms[sectionIdx].account_stats_pricing_rules.splice(ruleIndex, 1)
  // Clear all search state since indices shift after removal
  ruleAccountSearchRunner.clearAll()
  clearAllRuleAccountSearchState()
}

function removeRulePricingEntry(sectionIdx: number, ruleIndex: number, pricingIndex: number) {
  form.platforms[sectionIdx].account_stats_pricing_rules[ruleIndex].pricing.splice(pricingIndex, 1)
}

function getGroupNameById(groupId: number): string {
  const group = allGroups.value.find(g => g.id === groupId)
  return group ? group.name : `#${groupId}`
}

// ── Account search for pricing rules ──
interface SimpleAccount { id: number; name: string; platform: string }

const ruleAccountSearchKeyword = ref<Record<string, string>>({})
const ruleAccountSearchResults = ref<Record<string, SimpleAccount[]>>({})
const showRuleAccountDropdown = ref<Record<string, boolean>>({})
// Cache: account ID → name, populated when search results are selected
const ruleAccountNameCache = ref<Record<number, string>>({})

const ruleAccountSearchRunner = useKeyedDebouncedSearch<SimpleAccount[]>({
  delay: 300,
  search: async (keyword, { key, signal }) => {
    const platform = key.split('-')[0]
    const res = await adminAPI.accounts.list(1, 20, { platform, search: keyword }, { signal })
    return res.items.map(a => ({ id: a.id, name: a.name, platform: a.platform }))
  },
  onSuccess: (key, result) => { ruleAccountSearchResults.value[key] = result },
  onError: (key) => { ruleAccountSearchResults.value[key] = [] },
})

function onRuleAccountSearchInput(platform: string, ruleIndex: number) {
  const key = `${platform}-${ruleIndex}`
  showRuleAccountDropdown.value[key] = true
  ruleAccountSearchRunner.trigger(key, ruleAccountSearchKeyword.value[key] || '')
}

function onRuleAccountSearchFocus(platform: string, ruleIndex: number) {
  const key = `${platform}-${ruleIndex}`
  showRuleAccountDropdown.value[key] = true
  if (!ruleAccountSearchResults.value[key]?.length) {
    ruleAccountSearchRunner.trigger(key, ruleAccountSearchKeyword.value[key] || '')
  }
}

function selectRuleAccount(
  rule: { account_ids: number[] },
  account: SimpleAccount,
  platform: string,
  ruleIndex: number,
) {
  if (!rule.account_ids.includes(account.id)) {
    rule.account_ids.push(account.id)
    ruleAccountNameCache.value[account.id] = account.name
  }
  const key = `${platform}-${ruleIndex}`
  ruleAccountSearchKeyword.value[key] = ''
  showRuleAccountDropdown.value[key] = false
}

function removeRuleAccount(rule: { account_ids: number[] }, accountId: number) {
  const idx = rule.account_ids.indexOf(accountId)
  if (idx !== -1) rule.account_ids.splice(idx, 1)
}

function getRuleAccountLabel(accountId: number): string {
  const name = ruleAccountNameCache.value[accountId]
  return name ? `${name} #${accountId}` : `#${accountId}`
}

function handleRuleAccountClickOutside(event: MouseEvent) {
  const target = event.target as HTMLElement
  if (!target.closest('.rule-account-search-container')) {
    Object.keys(showRuleAccountDropdown.value).forEach(key => {
      showRuleAccountDropdown.value[key] = false
    })
  }
}

function clearAllRuleAccountSearchState() {
  ruleAccountSearchKeyword.value = {}
  ruleAccountSearchResults.value = {}
  showRuleAccountDropdown.value = {}
}

function accountStatsRulesToAPI(): AccountStatsPricingRule[] {
  const rules: AccountStatsPricingRule[] = []
  for (const section of form.platforms) {
    if (!section.enabled) continue
    for (const rule of section.account_stats_pricing_rules) {
      rules.push({
        name: rule.name,
        group_ids: rule.group_ids,
        account_ids: rule.account_ids,
        pricing: rule.pricing
          .filter(p => p.models.length > 0)
          .map(p => ({
            platform: section.platform,
            models: p.models,
            billing_mode: p.billing_mode,
            input_price: mTokToPerToken(p.input_price),
            output_price: mTokToPerToken(p.output_price),
            cache_write_price: mTokToPerToken(p.cache_write_price),
            cache_write_1h_price: mTokToPerToken(p.cache_write_1h_price),
            cache_read_price: mTokToPerToken(p.cache_read_price),
            reasoning_effort_multipliers: formReasoningEffortMultipliersToAPI(p.reasoning_effort_multipliers),
            image_input_price: mTokToPerToken(p.image_input_price),
            image_output_price: mTokToPerToken(p.image_output_price),
            per_request_price: p.per_request_price != null && p.per_request_price !== '' ? Number(p.per_request_price) : null,
            intervals: formIntervalsToAPI(p.intervals || []),
            time_pricing: null
          }))
      })
    }
  }
  return rules
}

// ── Form ↔ API conversion ──
function formToAPI(): { group_ids: number[], model_pricing: ChannelModelPricing[], model_mapping: Record<string, Record<string, string>>, features_config: Record<string, unknown> } {
  const group_ids: number[] = []
  const model_pricing: ChannelModelPricing[] = []
  const model_mapping: Record<string, Record<string, string>> = {}
  // Preserve existing features_config fields not managed by the form
  const featuresConfig: Record<string, unknown> = editingChannel.value?.features_config
    ? { ...editingChannel.value.features_config }
    : {}

  for (const section of form.platforms) {
    if (!section.enabled) continue
    group_ids.push(...section.group_ids)

    // Model mapping per platform
    if (Object.keys(section.model_mapping).length > 0) {
      model_mapping[section.platform] = { ...section.model_mapping }
    }

    // Model pricing with platform tag
    for (const entry of section.model_pricing) {
      if (entry.models.length === 0) continue
      model_pricing.push({
        platform: section.platform,
        models: entry.models,
        billing_mode: entry.billing_mode,
        input_price: mTokToPerToken(entry.input_price),
        output_price: mTokToPerToken(entry.output_price),
        cache_write_price: mTokToPerToken(entry.cache_write_price),
        cache_write_1h_price: mTokToPerToken(entry.cache_write_1h_price),
        cache_read_price: mTokToPerToken(entry.cache_read_price),
        id: entry.id,
        ...tierMultipliersToAPI(entry),
        reasoning_effort_multipliers: formReasoningEffortMultipliersToAPI(entry.reasoning_effort_multipliers),
        image_input_price: mTokToPerToken(entry.image_input_price),
        image_output_price: mTokToPerToken(entry.image_output_price),
        per_request_price: entry.per_request_price != null && entry.per_request_price !== '' ? Number(entry.per_request_price) : null,
        intervals: formIntervalsToAPI(entry.intervals || []),
        time_pricing: formTimePricingToAPI(entry.time_pricing)
      })
    }
  }
  const uniqueGroupIds = Array.from(new Set(group_ids))

  // Collect web_search_emulation (only anthropic platform supports it)
  // Always write the key so that disabling in the UI correctly sets platform to false,
  // rather than leaving a stale true value from the cloned features_config.
  const wsEmulation: Record<string, boolean> = {}
  for (const section of form.platforms) {
    if (!section.enabled) continue
    if (section.platform === 'anthropic') {
      wsEmulation[section.platform] = !!section.web_search_emulation
    }
  }
  if (Object.keys(wsEmulation).length > 0) {
    featuresConfig.web_search_emulation = wsEmulation
  } else {
    delete featuresConfig.web_search_emulation
  }

  const codexImageGenerationBridge: Record<string, boolean> = {}
  for (const section of form.platforms) {
    if (!section.enabled) continue
    if (section.platform === 'openai') {
      codexImageGenerationBridge[section.platform] = !!section.codex_image_generation_bridge
    }
  }
  if (Object.keys(codexImageGenerationBridge).length > 0) {
    featuresConfig.codex_image_generation_bridge = codexImageGenerationBridge
  } else {
    delete featuresConfig.codex_image_generation_bridge
  }

  const bedrockCCCompat: Record<string, boolean> = {}
  for (const section of form.platforms) {
    if (!section.enabled) continue
    if (section.platform === 'anthropic') {
      bedrockCCCompat[section.platform] = !!section.bedrock_cc_compat
    }
  }
  if (Object.keys(bedrockCCCompat).length > 0) {
    featuresConfig.bedrock_cc_compat = bedrockCCCompat
  } else {
    delete featuresConfig.bedrock_cc_compat
  }

  return { group_ids: uniqueGroupIds, model_pricing, model_mapping, features_config: featuresConfig }
}

function apiToForm(channel: Channel): PlatformSection[] {
  // Build a map: groupID → platform
  const groupPlatformMap = new Map<number, GroupPlatform>()
  for (const g of allGroups.value) {
    groupPlatformMap.set(g.id, g.platform)
  }

  // Determine which platforms are active (from groups + pricing + mapping)
  const activePlatforms = new Set<GroupPlatform>()
  for (const gid of channel.group_ids || []) {
    const p = groupPlatformMap.get(gid)
    if (p === 'composite') {
      compositePlatforms.value.forEach(platform => activePlatforms.add(platform))
    } else if (p) {
      activePlatforms.add(p)
    }
  }
  for (const p of channel.model_pricing || []) {
    if (p.platform) activePlatforms.add(p.platform as GroupPlatform)
  }
  for (const p of Object.keys(channel.model_mapping || {})) {
    if (platformOrder.value.includes(p as GroupPlatform)) activePlatforms.add(p as GroupPlatform)
  }

  // Build sections in platform order
  const sections: PlatformSection[] = []
  for (const platform of platformOrder.value) {
    if (!activePlatforms.has(platform)) continue

    const groupIds = (channel.group_ids || []).filter(gid => {
      const groupPlatform = groupPlatformMap.get(gid)
      return groupPlatform === platform ||
        (groupPlatform === 'composite' && compositePlatforms.value.includes(platform))
    })
    const mapping = (channel.model_mapping || {})[platform] || {}
    const pricing = (channel.model_pricing || [])
      .filter(p => (p.platform || 'anthropic') === platform)
      .map(p => ({
        models: p.models || [],
        billing_mode: p.billing_mode,
        input_price: perTokenToMTok(p.input_price),
        output_price: perTokenToMTok(p.output_price),
        cache_write_price: perTokenToMTok(p.cache_write_price),
        cache_write_1h_price: perTokenToMTok(p.cache_write_1h_price),
        cache_read_price: perTokenToMTok(p.cache_read_price),
        id: p.id,
        ...tierMultipliersToAPI(p),
        reasoning_effort_multipliers: p.reasoning_effort_multipliers ? { ...p.reasoning_effort_multipliers } : null,
        image_input_price: perTokenToMTok(p.image_input_price),
        image_output_price: perTokenToMTok(p.image_output_price),
        per_request_price: p.per_request_price,
        intervals: apiIntervalsToForm(p.intervals || []),
        time_pricing: apiTimePricingToForm(p.time_pricing)
      } as PricingFormEntry))

    // Read web_search_emulation from features_config
    const fc = channel.features_config
    const wsEmulation = fc?.web_search_emulation as Record<string, boolean> | undefined
    const webSearchEnabled = wsEmulation?.[platform] === true
    const codexImageGenerationBridge = fc?.codex_image_generation_bridge as Record<string, boolean> | undefined
    const codexImageGenerationBridgeEnabled = codexImageGenerationBridge?.[platform] === true
    const bedrockCCCompatEnabled = fc?.bedrock_cc_compat === true

    sections.push({
      platform,
      enabled: true,
      collapsed: false,
      group_ids: groupIds,
      model_mapping: { ...mapping },
      model_pricing: pricing,
      web_search_emulation: webSearchEnabled,
      codex_image_generation_bridge: codexImageGenerationBridgeEnabled,
      bedrock_cc_compat: bedrockCCCompatEnabled,
      account_stats_pricing_rules: [],
    })
  }

  return sections
}

// ── Load data ──
async function loadChannels() {
  if (abortController) abortController.abort()
  const ctrl = new AbortController()
  abortController = ctrl
  loading.value = true

  try {
    const response = await adminAPI.channels.list(pagination.page, pagination.page_size, {
      status: filters.status || undefined,
      search: searchQuery.value || undefined,
      sort_by: sortState.sort_by,
      sort_order: sortState.sort_order
    }, { signal: ctrl.signal })

    if (ctrl.signal.aborted || abortController !== ctrl) return
    channels.value = response.items || []
    pagination.total = response.total
    syncedAt.value = Date.now()
  } catch (error: unknown) {
    const e = error as { name?: string; code?: string }
    if (e?.name === 'AbortError' || e?.code === 'ERR_CANCELED') return
    appStore.showError(extractApiErrorMessage(error, t('admin.channels.loadError', 'Failed to load channels')))
  } finally {
    if (abortController === ctrl) {
      loading.value = false
      abortController = null
    }
  }
}

async function loadGroups() {
  groupsLoading.value = true
  try {
    allGroups.value = await adminAPI.groups.getAll()
  } catch (error) {
    console.error('Error loading groups:', error)
  } finally {
    groupsLoading.value = false
  }
}

async function loadAllChannelsForConflict() {
  try {
    const response = await adminAPI.channels.list(1, 1000)
    allChannelsForConflict.value = response.items || []
  } catch (error) {
    // Fallback to current page data
    allChannelsForConflict.value = channels.value
  }
}

let searchTimeout: ReturnType<typeof setTimeout>
function handleSearch() {
  clearTimeout(searchTimeout)
  searchTimeout = setTimeout(() => {
    pagination.page = 1
    scrollToList()
    loadChannels()
  }, 300)
}

function handlePageChange(page: number) {
  pagination.page = page
  scrollToList()
  loadChannels()
}

function handlePageSizeChange(pageSize: number) {
  pagination.page_size = pageSize
  pagination.page = 1
  loadChannels()
}

function handleSort(key: string, order: 'asc' | 'desc') {
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  loadChannels()
}

// ---- The floating bar: "updated at" (each list read), the chosen filters as chips ----
const syncedAt = ref<number | null>(null)
const barStamp = computed(() => (syncedAt.value === null ? null : stampTime(new Date(syncedAt.value))))
const barChips = computed<BarChip[]>(() => {
  const chips: BarChip[] = []
  if (filters.status) chips.push({ key: 'status', label: t('admin.channels.columns.status'), value: statusFilterOptions.value.find((option) => option.value === filters.status)?.label ?? filters.status })
  if (searchQuery.value.trim()) chips.push({ key: 'search', label: t('admin.proxiesDesk.searchChip'), value: searchQuery.value.trim() })
  return chips
})
/** A phone's chosen filters, under its toolbar (its search shows in the field itself). */
const sheetChips = computed(() => barChips.value.filter((chip) => chip.key !== 'search'))
const applyFilters = () => {
  pagination.page = 1
  scrollToList()
  loadChannels()
}
const removeBarChip = (key: string) => {
  if (key === 'search') searchQuery.value = ''
  else filters.status = ''
  applyFilters()
}
const setStatusFilter = (value: string) => {
  if (filters.status === value) return
  filters.status = value
  applyFilters()
}
const onSearchInput = (value: string) => {
  searchQuery.value = value
  handleSearch()
}
const statusSegments = computed(() => statusFilterOptions.value.map((option) => ({ value: option.value, label: option.value ? option.label : t('admin.proxiesDesk.all'), tone: categoryTone('recordState', option.value) })))
const pageRange = computed(() => {
  const count = channels.value.length
  const from = count ? (pagination.page - 1) * pagination.page_size + 1 : 0
  return { from, to: count ? from + count - 1 : 0, total: pagination.total }
})

// ---- The cells ----
const groupById = computed(() => new Map(allGroups.value.map((group) => [group.id, group])))
/** The platforms a channel prices or groups, in the catalogue's order. */
const channelPlatformIds = (channel: Channel) => {
  const set = new Set<string>()
  for (const id of channel.group_ids || []) {
    const platform = groupById.value.get(id)?.platform
    if (platform) set.add(platform)
  }
  for (const entry of channel.model_pricing || []) if (entry.platform) set.add(entry.platform)
  return platformOrder.value.filter((platform) => set.has(platform))
}
const platformWord = (platform: string) => t('admin.groups.platforms.' + platform, catalogPlatformLabel(platform))
const groupNames = (channel: Channel) => (channel.group_ids || []).map((id) => groupById.value.get(id)?.name ?? `#${id}`).join('\n')
const pricedModels = (channel: Channel) => (channel.model_pricing || []).reduce((sum, entry) => sum + (entry.models?.length ?? 0), 0)

// ---- The paper: from 1024px the page scrolls and the header sticks under the bar while the table fits ----
const tableAreaRef = ref<HTMLElement | null>(null)
const dataTableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => dataTableRef.value?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(columns.value) })
const scrollToList = () => paper.scrollToList(() => dataTableRef.value?.scrollToTop?.())

// ---- The drawer: a row opens it, the row stays marked ----
const drawer = reactive<{ open: boolean; id: number | null; tab: ChannelDrawerTab }>({ open: false, id: null, tab: 'overview' })
const drawerChannel = computed(() => (drawer.id === null ? null : channels.value.find((channel) => channel.id === drawer.id) ?? null))
const rowIds = computed(() => channels.value.map((channel) => channel.id))
watch(drawerChannel, (channel) => {
  if (!channel && drawer.open) drawer.open = false
})
const closeDrawerThen = (next: () => void) => {
  drawer.open = false
  next()
}
const mergeChannel = (next: Channel) => {
  const target = channels.value.find((channel) => channel.id === next.id)
  if (target) Object.assign(target, next)
}
let rowClickOnControl = false
const noteRowClickTarget = (event: MouseEvent) => {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [role="switch"], [data-stop]')
}
const onRowClick = (channel: Channel) => {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  drawer.id = channel.id
  drawer.tab = 'overview'
  drawer.open = true
}
const channelRowClass = (channel: Channel) => ({ 'is-active': drawer.open && drawer.id === channel.id })

// ---- A row's "⋯": a phone's edit, then delete ----
// `picked` is the row the menu was opened for: the pick (reported before the close) acts on it, once.
const rowMenu = reactive<{ row: Channel | null; anchor: HTMLElement | null; picked: Channel | null }>({ row: null, anchor: null, picked: null })
const rowMenuItems = computed<MenuItem[]>(() => {
  const items: MenuItem[] = []
  if (phone.value && canManage.value) items.push({ key: 'edit', label: t('common.edit'), icon: 'edit' })
  if (canManage.value && has('users.balance_adjust')) items.push({ key: 'delete', label: t('common.delete'), icon: 'trash', danger: true, separator: items.length > 0 })
  return items
})
const openRowMenu = (channel: Channel, event: MouseEvent) => {
  if (rowMenu.row?.id === channel.id) {
    closeRowMenu()
    return
  }
  rowMenu.row = channel
  rowMenu.picked = channel
  rowMenu.anchor = event.currentTarget as HTMLElement
}
const closeRowMenu = () => {
  rowMenu.row = null
  rowMenu.anchor = null
}
const runRowItem = (item: MenuItem) => {
  const channel = rowMenu.picked
  closeRowMenu()
  if (!channel) return
  if (item.key === 'edit') void openEditDialog(channel)
  else if (item.key === 'delete') handleDelete(channel)
}

// A grouped channel uses these rules for billing too (R8-5).
const pricingLocked = computed(() => !has('users.balance_adjust') && (editingChannel.value?.group_ids.length ?? 0) > 0)
let originalAccountStatsPricing = ''

// ── Dialog ──
function resetForm() {
  form.name = ''
  form.description = ''
  form.status = 'active'
  form.restrict_models = false
  form.billing_model_source = 'channel_mapped'
  form.platforms = []
  form.apply_pricing_to_account_stats = false
  activeTab.value = 'basic'
  ruleAccountSearchRunner.clearAll()
  clearAllRuleAccountSearchState()
  ruleAccountNameCache.value = {}
}

async function openCreateDialog() {
  editingChannel.value = null
  resetForm()
  await Promise.all([loadGroups(), loadAllChannelsForConflict()])
  showDialog.value = true
}

async function openEditDialog(channel: Channel) {
  editingChannel.value = channel
  form.name = channel.name
  form.description = channel.description || ''
  form.status = channel.status
  form.restrict_models = channel.restrict_models || false
  form.billing_model_source = channel.billing_model_source || 'channel_mapped'
  form.apply_pricing_to_account_stats = channel.apply_pricing_to_account_stats || false
  // Must load groups first so apiToForm can map groupID → platform
  await Promise.all([loadGroups(), loadAllChannelsForConflict()])
  form.platforms = apiToForm(channel)

  // Distribute channel-level rules into per-platform sections
  distributeRulesToPlatforms(channel.account_stats_pricing_rules || [])

  originalAccountStatsPricing = JSON.stringify(accountStatsRulesToAPI())

  // Populate ruleAccountNameCache for existing rule accounts
  await populateRuleAccountNameCache()

  showDialog.value = true
}

/** Distribute flat channel-level rules into the matching platform section based on group_ids */
function distributeRulesToPlatforms(apiRules: AccountStatsPricingRule[]) {
  // Build groupID → platform lookup
  const groupPlatformMap = new Map<number, GroupPlatform>()
  for (const g of allGroups.value) {
    groupPlatformMap.set(g.id, g.platform)
  }

  for (const apiRule of apiRules) {
    // Infer platform from group_ids
    const platforms = new Set<GroupPlatform>()
    for (const gid of apiRule.group_ids || []) {
      const p = groupPlatformMap.get(gid)
      if (p && p !== 'composite') platforms.add(p)
    }
    // If pricing has a platform field, use that as fallback
    if (platforms.size === 0 && apiRule.pricing?.length > 0) {
      const p = apiRule.pricing[0].platform as GroupPlatform | undefined
      if (p) platforms.add(p)
    }
    const targetPlatform = platforms.size >= 1 ? [...platforms][0] : null
    if (!targetPlatform) continue

    const section = form.platforms.find(s => s.platform === targetPlatform)
    if (!section) continue

    const formRule: FormPricingRule = {
      name: apiRule.name || '',
      group_ids: [...(apiRule.group_ids || [])],
      account_ids: [...(apiRule.account_ids || [])],
      pricing: (apiRule.pricing || []).map(p => ({
        models: [...(p.models || [])],
        billing_mode: p.billing_mode,
        input_price: perTokenToMTok(p.input_price),
        output_price: perTokenToMTok(p.output_price),
        cache_write_price: perTokenToMTok(p.cache_write_price),
        cache_write_1h_price: perTokenToMTok(p.cache_write_1h_price),
        cache_read_price: perTokenToMTok(p.cache_read_price),
        reasoning_effort_multipliers: p.reasoning_effort_multipliers ? { ...p.reasoning_effort_multipliers } : null,
        image_input_price: perTokenToMTok(p.image_input_price),
        image_output_price: perTokenToMTok(p.image_output_price),
        per_request_price: p.per_request_price,
        intervals: apiIntervalsToForm(p.intervals || []),
        time_pricing: createDefaultTimePricingForm()
      } as PricingFormEntry))
    }
    section.account_stats_pricing_rules.push(formRule)
  }
}

/** Populate ruleAccountNameCache by fetching account details for all account_ids in rules */
async function populateRuleAccountNameCache() {
  const allAccountIds = new Set<number>()
  for (const section of form.platforms) {
    for (const rule of section.account_stats_pricing_rules) {
      for (const id of rule.account_ids) {
        allAccountIds.add(id)
      }
    }
  }
  if (allAccountIds.size === 0) return

  // Fetch account details in parallel (batch of individual getById calls)
  const ids = [...allAccountIds]
  const results = await Promise.allSettled(
    ids.map(id => adminAPI.accounts.getById(id))
  )
  for (let i = 0; i < ids.length; i++) {
    const result = results[i]
    if (result.status === 'fulfilled') {
      ruleAccountNameCache.value[ids[i]] = result.value.name
    }
    // If rejected, the cache won't have the name, so it'll show "#ID" which is acceptable
  }
}

function closeDialog() {
  showDialog.value = false
  editingChannel.value = null
  resetForm()
}

async function handleSubmit() {
  if (submitting.value) return
  if (!form.name.trim()) {
    appStore.showError(t('admin.channels.nameRequired', 'Please enter a channel name'))
    return
  }

  // Check for pricing entries with empty models (would be silently skipped)
  for (const section of form.platforms.filter(s => s.enabled)) {
    if (section.group_ids.length === 0) {
      const platformLabel = t('admin.groups.platforms.' + section.platform, catalogPlatformLabel(section.platform))
      appStore.showError(t('admin.channels.noGroupsSelected', { platform: platformLabel }))
      activeTab.value = section.platform
      return
    }
    for (const entry of section.model_pricing) {
      if (entry.models.length === 0) {
        const platformLabel = t('admin.groups.platforms.' + section.platform, catalogPlatformLabel(section.platform))
        appStore.showError(t('admin.channels.emptyModelsInPricing', { platform: platformLabel }))
        activeTab.value = section.platform
        return
      }
    }
  }

  // Check model pattern conflicts per platform (duplicate / wildcard overlap)
  for (const section of form.platforms.filter(s => s.enabled)) {
    // Collect all pricing models for this platform
    const allModels: string[] = []
    for (const entry of section.model_pricing) {
      allModels.push(...entry.models)
    }
    const pricingConflict = findModelConflict(allModels)
    if (pricingConflict) {
      appStore.showError(
        t('admin.channels.modelConflict',
          { model1: pricingConflict[0], model2: pricingConflict[1] })
      )
      activeTab.value = section.platform
      return
    }
    // Check model mapping source pattern conflicts
    const mappingKeys = Object.keys(section.model_mapping)
    if (mappingKeys.length > 0) {
      const mappingConflict = findModelConflict(mappingKeys)
      if (mappingConflict) {
        appStore.showError(
          t('admin.channels.mappingConflict',
            { model1: mappingConflict[0], model2: mappingConflict[1] })
        )
        activeTab.value = section.platform
        return
      }
    }
  }

  // 校验 per_request/image 模式必须有价格 (只校验启用的平台)
  for (const section of form.platforms.filter(s => s.enabled)) {
    for (const entry of section.model_pricing) {
      if (entry.models.length === 0) continue
      if ((entry.billing_mode === 'per_request' || entry.billing_mode === 'image') &&
          (entry.per_request_price == null || entry.per_request_price === '') &&
          (!entry.intervals || entry.intervals.length === 0)) {
        appStore.showError(t('admin.channels.form.perRequestPriceRequired'))
        return
      }
    }
  }

  // 思考等级倍率同时适用于渠道计价和独立的账号统计计价规则。
  for (const section of form.platforms.filter(s => s.enabled)) {
    const entries = [
      ...section.model_pricing,
      ...section.account_stats_pricing_rules.flatMap(rule => rule.pricing),
    ]
    for (const entry of entries) {
      const error = tierMultiplierError(entry, section.platform, t) ?? validateReasoningEffortMultipliers(entry.reasoning_effort_multipliers, t)
      if (!error) continue
      const platformLabel = t('admin.groups.platforms.' + section.platform, catalogPlatformLabel(section.platform))
      const modelLabel = entry.models.join(', ') || t('admin.channels.form.unnamed')
      appStore.showError(`${platformLabel} - ${modelLabel}: ${error}`)
      activeTab.value = section.platform
      return
    }
  }

  // 校验区间合法性（范围、重叠等）
  for (const section of form.platforms.filter(s => s.enabled)) {
    for (const entry of section.model_pricing) {
      if (!entry.intervals || entry.intervals.length === 0) continue
      const intervalErr = validateIntervals(entry.intervals, entry.billing_mode, t)
      if (intervalErr) {
        const platformLabel = t('admin.groups.platforms.' + section.platform, catalogPlatformLabel(section.platform))
        const modelLabel = entry.models.join(', ') || t('admin.channels.form.unnamed')
        appStore.showError(`${platformLabel} - ${modelLabel}: ${intervalErr}`)
        activeTab.value = section.platform
        return
      }
    }
  }

  // 校验时间段定价，并切换到对应平台便于修正
  for (const section of form.platforms.filter(s => s.enabled)) {
    for (const entry of section.model_pricing) {
      const timePricingError = validateTimePricing(entry.time_pricing, t)
      if (timePricingError) {
        const platformLabel = t('admin.groups.platforms.' + section.platform, catalogPlatformLabel(section.platform))
        const modelLabel = entry.models.join(', ') || t('admin.channels.form.unnamed')
        appStore.showError(`${platformLabel} - ${modelLabel}: ${timePricingError}`)
        activeTab.value = section.platform
        return
      }
    }
  }

  const { group_ids, model_pricing, model_mapping, features_config } = formToAPI()

  submitting.value = true
  try {
    if (editingChannel.value) {
      const req: UpdateChannelRequest = {
        revision: editingChannel.value.revision ?? editingChannel.value.updated_at,
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        status: form.status,
        group_ids,
        model_pricing,
        model_mapping: Object.keys(model_mapping).length > 0 ? model_mapping : {},
        billing_model_source: form.billing_model_source,
        restrict_models: form.restrict_models,
        features_config,
        apply_pricing_to_account_stats: form.apply_pricing_to_account_stats,
        account_stats_pricing_rules: accountStatsRulesToAPI()
      }
      // Omit unchanged projections: distributing rules into platform sections can normalize them.
      if (!has('users.balance_adjust')) {
        if (pricingLocked.value) delete req.model_pricing
        if (pricingLocked.value || form.apply_pricing_to_account_stats === !!editingChannel.value.apply_pricing_to_account_stats) {
          delete req.apply_pricing_to_account_stats
        }
        if (pricingLocked.value || JSON.stringify(accountStatsRulesToAPI()) === originalAccountStatsPricing) {
          delete req.account_stats_pricing_rules
        }
      }
      await adminAPI.channels.update(editingChannel.value.id, req)
      appStore.showSuccess(t('admin.channels.updateSuccess', 'Channel updated'))
    } else {
      const req: CreateChannelRequest = {
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        group_ids,
        model_pricing,
        model_mapping: Object.keys(model_mapping).length > 0 ? model_mapping : {},
        billing_model_source: form.billing_model_source,
        restrict_models: form.restrict_models,
        features_config,
        apply_pricing_to_account_stats: form.apply_pricing_to_account_stats,
        account_stats_pricing_rules: accountStatsRulesToAPI()
      }
      await adminAPI.channels.create(req)
      appStore.showSuccess(t('admin.channels.createSuccess', 'Channel created'))
    }
    closeDialog()
    loadChannels()
  } catch (error: unknown) {
    if (extractApiErrorCode(error) === 'CONFIGURATION_REVISION_CONFLICT') {
      appStore.showError(t('admin.channels.form.revisionConflict'))
      void loadChannels()
      return
    }
    appStore.showError(extractApiErrorMessage(error, editingChannel.value
      ? t('admin.channels.updateError', 'Failed to update channel')
      : t('admin.channels.createError', 'Failed to create channel')))
  } finally {
    submitting.value = false
  }
}

// ── Toggle status ──
// A grouped channel's status counts as a price field without "Adjust balance".
function canToggleStatus(channel: Channel) {
  return canManage.value && (has('users.balance_adjust') || (channel.group_ids || []).length === 0)
}

async function toggleChannelStatus(channel: Channel) {
  if (!canToggleStatus(channel)) return
  const newStatus = channel.status === 'active' ? 'disabled' : 'active'
  try {
    await adminAPI.channels.update(channel.id, { status: newStatus })
    if (filters.status && filters.status !== newStatus) {
      // Item no longer matches the active filter — reload list
      await loadChannels()
    } else {
      channel.status = newStatus
    }
  } catch (error) {
    appStore.showError(t('admin.channels.updateError', 'Failed to update channel'))
    console.error('Error toggling channel status:', error)
  }
}

// ── Delete ──
function handleDelete(channel: Channel) {
  deletingChannel.value = channel
  showDeleteDialog.value = true
}

async function confirmDelete() {
  if (!deletingChannel.value) return

  try {
    await adminAPI.channels.remove(deletingChannel.value.id)
    appStore.showSuccess(t('admin.channels.deleteSuccess', 'Channel deleted'))
    showDeleteDialog.value = false
    deletingChannel.value = null
    loadChannels()
  } catch (error: unknown) {
    appStore.showError(extractApiErrorMessage(error, t('admin.channels.deleteError', 'Failed to delete channel')))
  }
}

// ── Lifecycle ──
onMounted(() => {
  loadChannels()
  loadGroups()
  loadWebSearchGlobalState()
  document.addEventListener('click', handleRuleAccountClickOutside)
})

onUnmounted(() => {
  clearTimeout(searchTimeout)
  abortController?.abort()
  document.removeEventListener('click', handleRuleAccountClickOutside)
  ruleAccountSearchRunner.clearAll()
  clearAllRuleAccountSearchState()
})
</script>

<style scoped>
/* ---- The cells ---- */
/* Round 11 (A0 P2-03/P2-04): on a phone a long name wraps to several lines in the frozen column; every other cell
   of the row sits on the name's first line (the cells' first baselines), not in the middle of a tall row, so the
   platform, the counts and the status read across in one line. The frozen "⋯" column stays centred (its 40px button
   reaches past the cell's padding). */
@media (max-width: 767px) {
  .ld-layout .ld-table.ld-table--first-line :deep(tbody td:not(.sticky-col-right)) {
    vertical-align: baseline;
  }
}
.cv-name {
  color: var(--ink-1);
  font-weight: var(--fw-strong);
}
.cv-desc {
  color: var(--ink-2);
  font-size: var(--fs-small);
  /* round 18 (G4): a line breaks at a space or a punctuation mark, never inside a CJK word ("上下" / "文") */
  word-break: keep-all;
  overflow-wrap: anywhere;
}
.cv-plats {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.cv-pf {
  color: var(--pf-ink);
}
/* The status: the switch and its word; the label is its 40px touch area. */
.cv-switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: var(--fs-small);
  white-space: nowrap;
}
@media (pointer: coarse) {
  .cv-switch {
    min-height: 40px;
    margin: -8px 0;
  }
}

/* ---- The channel editor ---- */
.channel-dialog-body {
  display: flex;
  flex-direction: column;
  height: 70vh;
  min-height: 400px;
}
/* The tabs: basics, then one per platform; the chosen one in the body ink over a 2px ink line. */
.cv-tabs {
  display: flex;
  flex-shrink: 0;
  gap: 4px;
  margin: -12px -24px 0;
  padding: 0 24px;
  overflow-x: auto;
  border-bottom: 1px solid var(--line);
  scrollbar-width: none;
}
@media (max-width: 639px) {
  .cv-tabs {
    margin: -12px -16px 0;
    padding: 0 16px;
  }
}
.cv-tab {
  position: relative;
  display: inline-flex;
  min-height: 40px;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border: 0;
  background: transparent;
  color: var(--ink-3);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
  white-space: nowrap;
  cursor: pointer;
}
.cv-tab:hover {
  color: var(--ink-1);
}
.cv-tab.is-on {
  color: var(--ink-1);
}
.cv-tab.is-on::after {
  position: absolute;
  right: 6px;
  bottom: -1px;
  left: 6px;
  height: 2px;
  background: var(--accent);
  content: '';
}
.cv-tab:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
.cv-inline {
  display: flex;
  min-height: 36px;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.cv-warn {
  flex: 1 1 240px;
  margin: 0;
  color: var(--warn-ink);
  font-size: var(--fs-micro);
  line-height: 18px;
}
.cv-rule {
  padding-top: 12px;
  border-top: 1px solid var(--line);
}
.cv-req {
  color: var(--err-ink);
}
.cv-count {
  margin-left: 4px;
  color: var(--ink-3);
  font-weight: normal;
}
/* A framed area of choices (a platform's groups): square, the paper's hairline. */
.cv-box {
  max-height: 160px;
  overflow: auto;
  padding: 8px;
  border: 1px solid var(--line);
  background: var(--surface-raised);
}
.cv-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
/* A choice chip: a check box and its name; a chosen one in the accent's soft fill and edge. */
.cv-chip {
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border-radius: var(--r-ctl);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  color: var(--ink-1);
  font-size: var(--fs-small);
  cursor: pointer;
}
.cv-chip:hover {
  background: var(--surface-hover);
}
.cv-chip.is-on {
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--accent) 45%, var(--line-strong));
}
.cv-chip.is-taken {
  opacity: 0.45;
  cursor: not-allowed;
}
.cv-chip--sm {
  min-height: 26px;
  padding: 0 8px;
  font-size: var(--fs-micro);
}
.cv-chip__name {
  overflow-wrap: anywhere;
}
.cv-chip__meta {
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
}
.cv-chip__x {
  display: grid;
  width: 18px;
  height: 18px;
  place-items: center;
  border: 0;
  border-radius: var(--r-round);
  background: transparent;
  color: var(--ink-3);
  cursor: pointer;
}
.cv-chip__x:hover {
  background: var(--surface-press);
  color: var(--ink-1);
}
@media (pointer: coarse) {
  .cv-chip,
  .cv-chip--sm {
    min-height: 40px;
  }
}
/* A block of the platform tab (mapping, pricing, account stats rules): its title and its add button on one line. */
.cv-block {
  display: grid;
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 12px 0 0;
  border: 0;
  border-top: 1px solid var(--line);
}
.cv-block__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.cv-block__title {
  color: var(--ink-1);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
}
.cv-empty {
  margin: 0;
  padding: 10px 12px;
  border: 1px dashed var(--line-strong);
  color: var(--ink-3);
  font-size: var(--fs-micro);
  text-align: center;
}
.cv-card {
  padding: 14px;
  border: 1px solid var(--line);
  background: var(--surface-base);
}
.cv-rule-name {
  max-width: 280px;
  font-weight: var(--fw-medium);
}
.cv-sub-k {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.cv-pick {
  position: absolute;
  z-index: 50;
  display: flex;
  width: 100%;
  max-height: 192px;
  flex-direction: column;
  margin-top: 6px;
  overflow: auto;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: var(--r-float);
  background: var(--surface-elevated);
  box-shadow: var(--pop-shadow);
}
.cv-pick__opt {
  display: flex;
  min-height: 34px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--ink-1);
  font-size: var(--fs-small);
  text-align: left;
  cursor: pointer;
}
.cv-pick__opt:hover:not(:disabled) {
  background: var(--surface-hover);
}
.cv-pick__opt:disabled {
  cursor: default;
  opacity: 0.5;
}
</style>
