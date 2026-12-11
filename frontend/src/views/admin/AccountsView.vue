<template>
  <AppLayout>
    <PageBar
      :stamp="barStamp"
      :auto-refresh="liveStatus !== 'paused'"
      :refresh-interval="ROW_BEAT_MS"
      :ring="false"
      :refreshing="loading"
      :bulk="bulkOn"
      @update:auto-refresh="setLive"
      @refresh="handleManualRefresh"
      @clear-bulk="clearSelection"
    >
      <template v-if="!phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeBarChip" />
      </template>
      <template v-if="canManage" #actions>
        <UiButton variant="primary" icon="plus" class="btn--foldable" :label="t('admin.accounts.createAccount')" data-test="accounts-create" @click="showCreate = true" />
      </template>
      <template v-if="bulkOn" #bulk>
        <AccountBulkActionsBar
          :selected-ids="selIds"
          :total-results="total"
          :selecting-all="selectingAllResults"
          :all-results-selected="allResultsSelected"
          :iq-busy="runningIQBatch"
          :scheduling-busy="selIds.some((id) => togglingSchedulable.has(id))"
          :sched-busy="sqBatchBusy"
          :recover-busy="recoveryBatchRunning || selIds.some(isRecovering)"
          @delete="handleBulkDelete"
          @reset-status="handleBulkResetStatus"
          @refresh-token="handleBulkRefreshToken"
          @probe-upstream-billing="handleBulkProbeUpstreamBilling"
          @run-iq-check="handleBulkRunIQCheck"
          @edit-selected="openBulkEditSelected"
          @clear="clearSelection"
          @select-page="selectCurrentPage"
          @select-all-results="handleSelectAllResults"
          @toggle-schedulable="handleBulkToggleSchedulable"
          @sched-action="openSchedBatch"
        />
      </template>
    </PageBar>
    <TablePageLayout class="accounts-layout" :class="{ 'is-page-sticky': stickyHead }" table-layout :page-scroll="pageScroll">
      <template #table>
        <AccountStatusStrip ref="stripRef" :status="filters.status ?? ''" :total="stripTotal" :counts="statusCounts.counts.value" :overload="statusCounts.overload.value" :scope="stripScope" :roll="rollStrip" @select="setStatusFilter" />
        <AccountsToolRow
          v-if="!phone"
          ref="toolRowRef"
          :filters="filters"
          :search="search"
          :groups="groups"
          :range="pageRange"
          :sort-hint="sortHint"
          @update:search="onSearchInput"
          @change="applyFilters"
        >
          <template #tools>
            <AccountToolsMenu
              :can-manage="canManage"
              :is-super-admin="isSuperAdmin"
              :is-admin="authStore.isAdmin"
              :selected-count="selIds.length"
              :columns="orderedToggleableColumns"
              :is-visible="isColumnVisible"
              :columns-customized="!columnVisibility.atDefault.value"
              :order-customized="columnOrderCustomized"
              :show-columns="true"
              @action="handleToolAction"
              @toggle-column="toggleColumn"
              @reorder-columns="setColumnOrder"
              @reset-columns="resetColumns"
              @reset-column-order="resetColumnOrder"
            />
          </template>
        </AccountsToolRow>
        <AccountsToolbar
          v-else
          ref="toolbarRef"
          :filters="filters"
          :search="search"
          :groups="groups"
          :total="total"
          :sort-hint="sortHint"
          @update:search="onSearchInput"
          @change="applyFilters"
          @columns="showColumnSheet = true"
        >
          <template #more-actions>
            <AccountToolsMenu
              :can-manage="canManage"
              :is-super-admin="isSuperAdmin"
              :is-admin="authStore.isAdmin"
              :selected-count="selIds.length"
              :columns="orderedToggleableColumns"
              :is-visible="isColumnVisible"
              :columns-customized="!columnVisibility.atDefault.value"
              :order-customized="columnOrderCustomized"
              :show-columns="false"
              @action="handleToolAction"
              @toggle-column="toggleColumn"
              @reorder-columns="setColumnOrder"
              @reset-columns="resetColumns"
              @reset-column-order="resetColumnOrder"
            />
          </template>
        </AccountsToolbar>
        <div ref="accountTableRef" class="account-table relative flex min-h-0 flex-1 flex-col" :class="{ 'is-menu-only': menuOnly, 'overflow-hidden': !stickyHead }" @click.capture="noteRowClickTarget">
          <span v-if="stickyHead" ref="stuckSentinel" class="acc-stuck-sentinel" aria-hidden="true"></span>
          <PendingChangesPill :count="pending" :label="changesText" :tip="t('common.pendingChanges.tip')" @merge="applyPending" />
          <DataTable
            ref="dataTableRef"
            :scroll-label="t('admin.accounts.title')"
            :columns="cols"
            :data="rows"
            :loading="loading"
            row-key="id"
            :row-class="accountRowClass"
            :dimmed="transitioning"
            clickable-rows
            @row-click="onRowClick"
            :server-side-sort="true"
            :sort="tableSort"
            :sort-storage-key="ACCOUNT_SORT_STORAGE_KEY"
            :estimate-row-height="rowEstimate"
            :head-class="headClass"
            :overscan="5"
            :virtualize-threshold="virtualizeThreshold"
            :grow-rows="growRows"
            :grow-hold="growHold"
            :pause-hold="rowsCompleting"
            @sort="handleSort"
          >
            <template #empty><p class="tbl-empty" data-test="table-empty">{{ t('admin.accounts.tableEmpty') }}</p></template>
            <template #header-select>
              <label class="acc-hit"><input type="checkbox" class="acc-check" :checked="allVisibleSelected" :indeterminate="someVisibleSelected" :disabled="!canManage" :aria-label="t('common.selectAll')" @click.stop @change="toggleVisible(($event.target as HTMLInputElement).checked)" /></label>
            </template>
            <template #cell-select="{ row }">
              <div class="acell acell--row"><label class="acc-hit"><input type="checkbox" class="acc-check" :checked="isSelected(row.id)" :disabled="!canManage" :aria-label="row.name" @click="noteRowCheckShift" @change="handleRowCheck(row.id)" /></label></div>
            </template>
            <template #cell-name="{ row }">
              <div class="acell acell--name">
                <!-- The keyboard's way to the drawer (a row click is the mouse's): a ring round the name while focused. -->
                <button
                  type="button"
                  class="acc-open"
                  :aria-label="t('admin.accountsDesk.drawer.open', { name: row.name })"
                  aria-haspopup="dialog"
                  :aria-expanded="drawer.open && drawer.id === row.id ? 'true' : 'false'"
                  data-test="row-open"
                  @click.stop="openDrawer(row)"
                ></button>
                <AccountNameCell :account="row" />
              </div>
            </template>
            <!-- Round 18 (G1, G5): the platform and the type, each a column of its own (until round 18 a second line under the
                 name), in the body ink without colour (round 17 #9). -->
            <template #cell-platform="{ row }">
              <span class="acc-text" data-test="account-platform">{{ platformText(row) }}</span>
            </template>
            <template #cell-type="{ row }">
              <span class="acc-text" data-test="account-type">{{ typeText(row) }}</span>
            </template>
            <!-- The status and its reason (two lines at most); a learned stream-only limit is its own column (round 18). -->
            <template #cell-status="{ row }">
              <div class="acell">
                <AccountStatusCell :account="row" @show-temp-unsched="handleShowTempUnsched" />
              </div>
            </template>
            <template #header-schedulable="{ column }">
              <!-- The column is 76/84px wide with a sort arrow: a short label where the name does not fit it (English),
                   the full name in the tip and for screen readers. -->
              <span v-if="schedulableHead === column.label" data-test="schedulable-head">{{ column.label }}</span>
              <span v-else v-tip="column.label" class="acol-head" data-test="schedulable-head"><span aria-hidden="true">{{ schedulableHead }}</span><span class="sr-only">{{ column.label }}</span></span>
            </template>
            <template #cell-schedulable="{ row }">
              <div class="acell acc-sched-switch" data-test="account-sched">
                <AccountSwitch :checked="row.schedulable" :label="`${rowWords.schedulable} · ${row.name}`" :disabled="!canManage" :busy="togglingSchedulable.has(row.id)" tone="sched" @toggle="handleToggleSchedulable(row)" />
              </div>
            </template>
            <template #header-groups="{ column }">
              <span class="inline-flex items-center gap-1.5">{{ column.label }}<SchedPauseMark :global-enabled="qualityMeta?.global_enabled" :stale="qualityMeta?.stale" /></span>
            </template>
            <template #cell-groups="{ row }">
              <div class="acell">
                <AccountGroupPills
                  :account="row"
                  :groups="groupsOf(row)"
                  :quality="qualityOf(row)"
                  :readonly="!canPlaceGroups"
                  :gate-off="qualityGateOff"
                  @open-quality="(groupId: number) => openQuality(row, groupId)"
                  @edit-groups="(event: MouseEvent) => openGroupsEditor(row, event)"
                  @edit-groups-at="(opener: HTMLElement) => openGroupsEditorAt(row, groupsAnchor(opener) ?? opener, false, opener)"
                />
              </div>
            </template>
            <template #cell-sq_recent="{ row }">
              <!-- Only OpenAI accounts are counted: any other shows one "—" that says so (mobile list plan, copy). -->
              <div class="acell">
                <AccountRecentCell v-if="row.platform === 'openai'" :quality="qualityOf(row)" />
                <CellEmpty v-else :reason="rowWords.openaiOnly" />
              </div>
            </template>
            <template #cell-iq_check="{ row }">
              <div class="acell"><AccountIQCell :account="row" :disabled="!canManage" :busy="togglingIQ.has(row.id)" @toggle="handleToggleIQCheck(row, $event)" @records="iqRecordsAccount = { ...row }" /></div>
            </template>
            <template #header-capacity="{ column }">
              <!-- The column's name alone, at the right edge of its right-aligned figures (round 18, G3; round 17 centred
                   both); the concurrency is named to screen readers in the cell. -->
              <span class="acc-capacity-label" data-test="capacity-head">{{ column.label }}</span>
            </template>
            <template #cell-capacity="{ row }">
              <div class="acell"><AccountCapacityCell :account="row" :usage="row.usage_info ?? null" /></div>
            </template>
            <template #header-upstream_billing_rate="{ column }">
              <!-- Short label; the full name and the trust warning are in the tip, no info icon (7e-8). -->
              <span class="acol-head" v-tip="() => `${t('admin.accounts.columns.upstreamBillingRateFull')}\n${t('admin.accounts.upstreamBilling.trustWarning')}`" data-test="upstream-rate-head">{{ column.label }}</span>
            </template>
            <template #cell-upstream_billing_rate="{ row }">
              <div class="acell">
                <UpstreamBillingRateCell :account="row" :global-probe-enabled="upstreamBillingProbeGloballyEnabled" :now="rowNow" :probing="probingUpstreamBilling.has(row.id)" @probe="handleProbeUpstreamBilling(row)" />
              </div>
            </template>
            <template #header-today_stats="{ column }">
              <!-- Round 17 (#6): one name, "今日统计"; each row names its four values (round 10's two-line header of four
                   names is gone). -->
              <span data-test="today-head">{{ column.label }}</span>
            </template>
            <template #cell-today_stats="{ row }">
              <div class="acell"><AccountTodayCell class="dt-gap-reader" :stats="row.today_stats" /></div>
            </template>
            <template #header-id="{ column }">
              <!-- One line (round 18: the column is as wide as its header; until round 18 a 72px column broke it). -->
              <span data-test="id-head">{{ column.label }}</span>
            </template>
            <template #cell-id="{ value }">
              <div class="acell"><span class="acc-num text-fg-secondary">#{{ value }}</span></div>
            </template>
            <!-- Round 18 (G1): what the optional "platform / type" column added to them, a column each — the plan (or an
                 Antigravity account's tier), the privacy setting, the plan's end, OpenAI's compact support — and the
                 learned stream-only limit the status cell had. Same words and washes as before. -->
            <template #cell-plan="{ row }">
              <span class="acc-badges">
                <span v-if="planOf(row)" class="acc-badge" :class="planOf(row)!.className" :data-pf="row.platform" :data-plan-type="getAccountPlanType(row)" data-test="account-plan">
                  <GrokFreeIcon v-if="planOf(row)!.icon === 'grok-free'" />
                  <Icon v-else-if="planOf(row)!.icon === 'bolt'" name="bolt" size="xs" aria-hidden="true" />
                  {{ planOf(row)!.label }}
                </span>
                <span v-if="antigravityTier(row)" class="acc-badge" :class="antigravityTier(row)!.className" data-test="account-tier">{{ antigravityTier(row)!.label }}</span>
                <CellEmpty v-if="!planOf(row) && !antigravityTier(row)" />
              </span>
            </template>
            <template #cell-privacy="{ row }">
              <span v-if="privacyOf(row)" class="acc-badge" :class="privacyOf(row)!.className" :title="privacyOf(row)!.title" data-test="account-privacy">
                <svg class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" :d="privacyOf(row)!.icon" /></svg>{{ privacyOf(row)!.label }}
              </span>
              <CellEmpty v-else />
            </template>
            <template #cell-plan_expires="{ row }">
              <span v-if="planExpiresOf(row)" class="acc-num text-fg-secondary" data-test="account-plan-expires">{{ planExpiresOf(row) }}</span>
              <CellEmpty v-else />
            </template>
            <template #cell-compact="{ row }">
              <span v-if="openAICompactMeta(row)" :class="['inline-flex items-center gap-1.5 text-xs font-medium leading-4', openAICompactMeta(row)?.className]" :title="openAICompactTitle(row)" data-test="account-compact">
                <span :class="['h-1.5 w-1.5 rounded-full', openAICompactMeta(row)?.dotClass]" />
                <span>{{ openAICompactMeta(row)?.label }}</span>
              </span>
              <CellEmpty v-else />
            </template>
            <template #cell-capability="{ row }">
              <!-- Only a row with something learned has the badge (round 10, T9): it shows nothing otherwise, and each
                   instance set up a store, a permission and a watcher for every row the scroll brought in. -->
              <AccountStreamOnlyBadge v-if="row.capability_learned?.length" :account="row" @cleared="mergeAccount($event as Account)" />
              <CellEmpty v-else />
            </template>
            <template #header-priority="{ column }">
              <!-- The account's default priority: the one every group without an override of its own uses. -->
              <span class="acol-head" v-tip="t('admin.accounts.columns.priorityTip')" data-test="priority-head">{{ column.label }}</span>
            </template>
            <template #cell-priority="{ row }">
              <div class="acell acell--row">
                <AccountPriorityCell :account="row" :save="prioritySaver(row)" :disabled="!canManage" @error="(message: string) => appStore.showError(message)" />
              </div>
            </template>
            <template #header-group_priority="{ column }">
              <span class="acol-head" v-tip="t('admin.accounts.groupPriority.hint')" data-test="group-priority-head">{{ column.label }}</span>
            </template>
            <template #cell-group_priority="{ row }">
              <!-- Keyed by the group too: another group's filter mounts a new cell, and the old one sends its pending
                   change, on unmount, to the group it was made for (its saver is bound to it). Shown only once the rows
                   are that group's (groupPriorityReady): until the new page lands they carry the previous group's values. -->
              <div class="acell acell--row">
                <AccountGroupPriorityCell
                  v-if="groupPriorityReady && priorityGroupId !== null"
                  :key="`${row.id}:${priorityGroupId}`"
                  :account="row"
                  :save="groupPrioritySaver(row, priorityGroupId)"
                  :disabled="!canManage"
                  @error="(message: string) => appStore.showError(message)"
                />
                <CellEmpty v-else />
              </div>
            </template>
            <template #cell-usage="{ row }">
              <div class="acell">
                <AccountUsageFit @detail="openDrawer(row, 'usage')">
                  <AccountUsageCell
                    :account="row"
                    :today-stats="row.today_stats ?? null"
                    :hide-today-stats="isColumnVisible('today_stats')"
                    :batched-usage="row.usage_info ?? null"
                    :batched-usage-error="row.usage_error ?? null"
                    :request-batched-usage="requestUsage"
                    @account-updated="handleAccountUpdated"
                    @usage-loaded="(usage: AccountUsageInfo) => live.noteUsage(row.id, usage)"
                  />
                </AccountUsageFit>
              </div>
            </template>
            <template #cell-proxy="{ row }">
              <span v-if="row.proxy" class="text-sm text-fg-primary">{{ row.proxy.name }}</span>
              <CellEmpty v-else />
            </template>
            <template #cell-proxy_expires="{ row }">
              <span v-if="row.proxy && row.proxy.expires_at" class="inline-flex items-center gap-2 text-xs" data-test="account-proxy-expires">
                <span class="acc-num text-fg-secondary">{{ formatListDateTime(row.proxy.expires_at) }}</span>
                <span :class="proxyExpiryBadgeClass(row.proxy.expires_at, row.proxy.status)">{{ proxyExpiryText(row.proxy) }}</span>
              </span>
              <CellEmpty v-else />
            </template>
            <template #cell-rate_multiplier="{ row }">
              <div class="acell acell--row">
                <span class="acc-rate">
                  <!-- Round 18 (owner decision 10b): plain ink, no band colour (the upstream rate keeps its colours). -->
                  <span class="acc-rate__v" data-test="account-rate">{{ rateText(row) }}</span>
                  <span v-if="row.extra?.upstream_billing_rate_sync_enabled === true" class="inline-flex flex-none cursor-help text-fg-secondary" :aria-label="t('admin.accounts.upstreamBilling.syncedRateTooltip')" :title="t('admin.accounts.upstreamBilling.syncedRateTooltip')" data-testid="account-rate-sync-indicator"><Icon name="sync" size="xs" /></span>
                </span>
              </div>
            </template>
            <template #header-upstream_balance="{ column }">
              <!-- One line: the column is as wide as its label (round 18; until round 18 two lines in a preset 84px). -->
              <span class="acol-head" data-test="upstream-balance-head">{{ column.label }}</span>
            </template>
            <template #cell-upstream_balance="{ row }">
              <div class="acell"><UpstreamBalanceCell :item="row.upstream_balance ?? undefined" :now="rowNow" /></div>
            </template>
            <template #cell-last_used_at="{ value }">
              <div class="acell"><span class="acc-age" :data-age="usedAge(value)">{{ formatRelativeTime(value) }}</span></div>
            </template>
            <template #cell-created_at="{ value }">
              <div class="acell">
                <span v-if="formatListDateTime(value)" class="acc-num text-fg-secondary">{{ formatListDateTime(value) }}</span>
                <CellEmpty v-else />
              </div>
            </template>
            <template #cell-expires_at="{ value }">
              <div class="acell acell--row gap-1.5">
                <span v-if="value" class="acc-num text-fg-secondary">{{ formatExpiresAt(value) }}</span>
                <CellEmpty v-else />
                <span v-if="isExpired(value)" class="inline-flex items-center rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">{{ t('admin.accounts.expired') }}</span>
              </div>
            </template>
            <template #cell-auto_pause_on_expired="{ value }">
              <span>{{ t(value ? 'common.enabled' : 'common.disabled') }}</span>
            </template>
            <template #cell-notes="{ value }">
              <div class="acell">
                <TruncatedTextPopover v-if="value" :text="value" enabled class="acc-notes line-clamp-2" />
                <CellEmpty v-else />
              </div>
            </template>
            <template #cell-actions="{ row }">
              <!-- A phone, and a touch screen below 1024px (a phone showing the desktop site, 980px wide): only "⋯" in a
                   44px frozen column; editing is the menu's first item (mobile list plan, round 10). -->
              <div v-if="menuOnly" class="acell acell--end acell--more">
                <button type="button" :aria-label="`${rowWords.more} ${row.name}`" aria-haspopup="menu" class="acc-op acc-op--phone sq-focus" data-test="row-more" @click="openMenu(row, $event)">
                  <Icon name="more" size="sm" />
                </button>
              </div>
              <div v-else class="acell acell--end">
                <button v-if="canManage" type="button" v-tip="rowWords.edit" :aria-label="`${rowWords.edit} ${row.name}`" class="acc-op acc-op--edit sq-focus" data-test="row-edit" @click="handleEdit(row)">
                  <Icon name="edit" size="sm" />
                </button>
                <button type="button" v-tip="rowWords.more" :aria-label="`${rowWords.more} ${row.name}`" aria-haspopup="menu" class="acc-op sq-focus" data-test="row-more" @click="openMenu(row, $event)">
                  <Icon name="more" size="sm" />
                </button>
              </div>
            </template>
          </DataTable>
        </div>
        <!-- The page scrolls (from 1024px, the table fitting its paper): the pager is the sheet's foot. -->
        <Pagination v-if="pageScroll && total > 0" class="accounts-pagination" :page="shownPage.page" :total="total" :page-size="shownPage.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
      <!-- The table region (a phone, a tablet, or too many columns for the paper): the layout's own pager row, outside
           the region it measures (#96). Mounted while the list loads too, so its first fit is not in the same frame as
           the region's resize when the rows arrive (a ResizeObserver loop). -->
      <template v-if="!pageScroll && (total > 0 || loading)" #pagination>
        <Pagination class="accounts-pagination" :page="shownPage.page" :total="total" :page-size="shownPage.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </TablePageLayout>
    <AccountDrawer
      v-model:open="drawer.open"
      v-model:tab="drawer.tab"
      :account="drawerAccount"
      :ids="rowIds"
      :groups="groups"
      :quality-meta="qualityMeta"
      :can-manage="canManage"
      :can-revert-proxy="isSuperAdmin"
      @revert-proxy="onRevertFallback"
      @navigate="(id: number) => (drawer.id = id)"
      @saved="handleAccountUpdated"
      @full-edit="(account: Account) => closeDrawerThen(() => handleEdit(account))"
      @full-stats="(account: Account) => closeDrawerThen(() => handleViewStats(account as AccountListItem))"
      @open-quality="(account: Account, groupId: number) => closeDrawerThen(() => openQuality(account as LiveAccount, groupId))"
      @show-temp-unsched="handleShowTempUnsched"
      @usage-loaded="(id: number, usage: AccountUsageInfo) => live.noteUsage(id, usage)"
    />
    <CreateAccountModal v-if="createModalMounted" :show="showCreate" :proxies="proxies" :groups="groups" @close="showCreate = false" @created="reloadAfterWrite" />
    <EditAccountModal v-if="editModalMounted" :show="showEdit" :account="edAcc" :proxies="proxies" :groups="groups" @close="showEdit = false" @updated="handleAccountUpdated" />
    <ReAuthAccountModal v-if="reAuthModalMounted" :show="showReAuth" :account="reAuthAcc" @close="closeReAuthModal" @reauthorized="handleAccountUpdated" />
    <AccountTestModal v-if="testModalMounted" :show="showTest" :account="testingAcc" @close="closeTestModal" />
    <AccountStatsModal v-if="statsModalMounted" :show="showStats" :account="statsAcc" @close="closeStatsModal" />
    <ScheduledTestsPanel v-if="schedulePanelMounted" :show="showSchedulePanel" :account-id="scheduleAcc?.id ?? null" :model-options="scheduleModelOptions" :readonly="!canManage" @close="closeSchedulePanel" />
    <IQCheckResultsModal v-if="iqRecordsAccount" :show="true" :account="iqRecordsAccount" @close="iqRecordsAccount = null" @updated="handleIQSummaryUpdated" />
    <AccountGroupPicker
      v-if="picker.account"
      ref="pickerRef"
      :key="picker.account.id"
      :account="picker.account"
      :groups="groups"
      :anchor="picker.anchor"
      :focus-search="picker.focusSearch"
      :opener="picker.opener"
      :save="saveGroups"
      @close="picker.account = null"
    />
    <AccountActionMenu :show="menu.show" :account="menu.acc" :anchor="menu.opener" :with-edit="menuOnly" @edit="handleEdit" :recoverable="menuRecoverable(menu.acc)" :recovering="!!menu.acc && isRecovering(menu.acc.id)" @close="menu.show = false" @edit-groups="openGroupsFromMenu" @test="handleTest" @stats="handleViewStats" @schedule="handleSchedule" @iq-run="handleRunIQCheck" @iq-records="iqRecordsAccount = $event" @duplicate="handleDuplicateAccount" @reauth="handleReAuth" @refresh-token="handleRefresh" @recover-state="recoverOne" @delete="handleDelete" @reset-quota="handleResetQuota" @set-privacy="handleSetPrivacy" @create-spark-shadow="handleCreateSparkShadow" @manage-openai-totp="handleManageOpenAITotp" />
    <OpenAILoginImportDialog v-if="authStore.isAdmin && showOpenAILogin" :show="showOpenAILogin" :proxies="proxies" :groups="groups" @close="showOpenAILogin = false" @imported="handleDataImported" />
    <OpenAITotpDialog v-if="authStore.isAdmin && openAITotpAccount" :show="true" :account="openAITotpAccount" @close="openAITotpAccount = null" />
    <SyncFromCrsModal v-if="syncModalMounted" :show="showSync" @close="showSync = false" @synced="reloadAfterWrite" />
    <ImportDataModal v-if="importModalMounted" :show="showImportData" @close="showImportData = false" @imported="handleDataImported" />
    <BulkEditAccountModal
      v-if="bulkEditModalMounted"
      :show="showBulkEdit"
      :account-ids="selIds"
      :selected-platforms="selPlatforms"
      :selected-types="selTypes"
      :target="bulkEditTarget ?? undefined"
      :proxies="proxies"
      :groups="groups"
      @close="showBulkEdit = false"
      @updated="handleBulkUpdated"
    />
    <TempUnschedStatusModal v-if="tempUnschedModalMounted" :show="showTempUnsched" :account="tempUnschedAcc" :recovering="!!tempUnschedAcc && isRecovering(tempUnschedAcc.id)" @close="showTempUnsched = false" @recover="recoverOne" />
    <SchedQualityLayers
      :on-iq-check="openIqRecordsById"
      :on-edit="openEditById"
      :on-recovered="refreshAfterRecover"
      :account="panelAccount"
      :group-info="panelGroupInfo"
      :anchor="panelAnchor"
    />
    <SchedBatchDialog :action="sqBatch.action" :accounts="sqBatch.accounts" :anchor="sqBatch.anchor" :groups="sqOpenAIGroups" @close="sqBatch.action = null" @busy="(running) => (sqBatchBusy = running)" @done="reloadAfterWrite" @recover="handleBatchRecover" />
    <ConfirmDialog :show="showDeleteDialog" :title="t('admin.accounts.deleteAccount')" :message="t('admin.accounts.deleteConfirm', { name: deletingAcc?.name })" :confirm-text="t('common.delete')" :cancel-text="t('common.cancel')" :danger="true" @confirm="confirmDelete" @cancel="showDeleteDialog = false" />
    <ConfirmDialog :show="showCreateShadowDialog" :title="t('admin.accounts.createSparkShadow')" :message="t('admin.accounts.createSparkShadowConfirm', { name: creatingShadowAcc?.name })" @confirm="confirmCreateSparkShadow" @cancel="showCreateShadowDialog = false" />
    <ConfirmDialog :show="showExportDataDialog" :title="t('admin.accounts.dataExport')" :message="t('admin.accounts.dataExportConfirmMessage')" :confirm-text="t('admin.accounts.dataExportConfirm')" :cancel-text="t('common.cancel')" @confirm="handleExportData" @cancel="showExportDataDialog = false">
      <label class="flex items-center gap-2 text-sm text-fg-primary">
        <input v-model="includeProxyOnExport" type="checkbox" class="acc-check" />
        <span>{{ t('admin.accounts.dataExportIncludeProxies') }}</span>
      </label>
    </ConfirmDialog>
    <ErrorPassthroughRulesModal v-if="errorPassthroughModalMounted" :show="showErrorPassthrough" :readonly="!canManage" @close="showErrorPassthrough = false" />
    <UpstreamFingerprintDialog v-if="showUpstreamFingerprints" :can-refresh="canRefreshUpstreamFingerprints" @close="showUpstreamFingerprints = false" />
    <TLSFingerprintProfilesModal v-if="tlsProfilesModalMounted" :show="showTLSFingerprintProfiles" :readonly="!canManage" @close="showTLSFingerprintProfiles = false" />
    <TotpStepUpDialog :controller="accountExportStepUp" />
    <!-- A phone's column settings: this width's own shown columns, the order shared with wider screens. -->
    <BottomSheet :show="showColumnSheet" :title="t('common.table.columnsTitle')" test-id="column-sheet" @close="showColumnSheet = false">
      <AccountColumnSettings
        :columns="orderedToggleableColumns"
        :is-visible="isColumnVisible"
        :columns-customized="!columnVisibility.atDefault.value"
        :order-customized="columnOrderCustomized"
        @toggle="toggleColumn"
        @reorder="setColumnOrder"
        @reset="resetColumns"
        @reset-order="resetColumnOrder"
      />
    </BottomSheet>
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * Account management (spec 4): the table on the live engine (useAccountsLiveTable), the toolbar, and the page's
 * actions and dialogs. Cells and the toolbar live in components/admin/account/table; rows are never copied into
 * dialogs that edit them (each dialog gets its own snapshot or loads the account).
 */
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, toRaw, watch } from 'vue'
import { useDebounceFn, useEventListener, useIntersectionObserver, useMutationObserver, useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import { IQ_RUN_BATCH_LIMIT } from '@/api/admin/accounts'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import { GAP_FIT_WAIT_MS, columnKeys, drawnScaled, tableNeed } from '@/components/desk/list/usePaperList'
import UiButton from '@/components/ui/UiButton.vue'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import BottomSheet from '@/components/common/BottomSheet.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import TruncatedTextPopover from '@/components/common/TruncatedTextPopover.vue'
import AccountColumnSettings from '@/components/admin/account/AccountColumnSettings.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import PendingChangesPill from '@/components/common/PendingChangesPill.vue'
import GrokFreeIcon from '@/components/common/GrokFreeIcon.vue'
import Icon from '@/components/icons/Icon.vue'
import TotpStepUpDialog from '@/components/auth/TotpStepUpDialog.vue'
import AccountActionMenu from '@/components/admin/account/AccountActionMenu.vue'
import AccountBulkActionsBar from '@/components/admin/account/AccountBulkActionsBar.vue'
import AccountStreamOnlyBadge from '@/components/admin/account/AccountStreamOnlyBadge.vue'
import AccountDrawer, { type DrawerTab } from '@/components/admin/account/drawer/AccountDrawer.vue'
import { iqRunSummary, iqTargetsSwitched } from '@/components/admin/account/iqCheckPresentation'
import SchedBatchDialog, { type SchedBatchAction } from '@/components/admin/account/quality/SchedBatchDialog.vue'
import SchedPauseMark from '@/components/admin/account/quality/SchedPauseMark.vue'
import SchedQualityLayers from '@/components/admin/account/quality/SchedQualityLayers.vue'
import { useSchedLayerTasks } from '@/composables/useSchedLayerData'
import AccountGroupPicker from '@/components/admin/account/table/AccountGroupPicker.vue'
import AccountGroupPills from '@/components/admin/account/table/AccountGroupPills.vue'
import AccountIQCell from '@/components/admin/account/table/AccountIQCell.vue'
import AccountNameCell from '@/components/admin/account/table/AccountNameCell.vue'
import AccountRecentCell from '@/components/admin/account/table/AccountRecentCell.vue'
import AccountStatusCell from '@/components/admin/account/table/AccountStatusCell.vue'
import AccountSwitch from '@/components/admin/account/table/AccountSwitch.vue'
import AccountTodayCell from '@/components/admin/account/table/AccountTodayCell.vue'
import AccountUsageFit from '@/components/admin/account/table/AccountUsageFit.vue'
import AccountToolsMenu, { type AccountToolAction } from '@/components/admin/account/table/AccountToolsMenu.vue'
import AccountsToolbar from '@/components/admin/account/table/AccountsToolbar.vue'
import AccountsToolRow from '@/components/admin/account/table/AccountsToolRow.vue'
import AccountStatusStrip from '@/components/admin/account/table/AccountStatusStrip.vue'
import AccountBarChips, { type BarChip } from '@/components/desk/AccountBarChips.vue'
import { FIELD, useAccountFilterOptions, type ToolbarFilterKey, type ToolbarFilters } from '@/components/admin/account/table/accountFilterOptions'
import { useAccountStatusCounts } from '@/components/admin/account/table/useAccountStatusCounts'
import { UNGROUPED_GROUP_FILTER, accountMatchesFilters, type AccountListFilters } from '@/components/admin/account/table/accountFilters'
import type { AccountGroupPriorityBody } from '@/api/admin/accounts'
import { orderGroups } from '@/components/admin/account/table/accountGroups'
import { accountRowPatch } from '@/components/admin/account/table/accountRow'
import { accountPrivacy, accountPlan, planExpiresOn } from '@/components/admin/account/table/accountPlan'
import { accountTypeText } from '@/components/admin/account/table/accountLabels'
import { ACCOUNT_COLUMN_VERSION, ROUND18_OPTIONAL_COLUMNS, GROUPS_WRAP, NAME_WRAP, STATUS_WRAP, migrateAccountColumnOrder, migrateAccountHiddenColumns } from '@/components/admin/account/table/accountColumns'
import type { Column } from '@/components/common/types'
import { ROW_BEAT_MS, useAccountsLiveTable, type LiveAccount } from '@/components/admin/account/table/useAccountsLiveTable'
import { sameValue } from '@/composables/useLiveTable'
import AccountCapacityCell from '@/components/account/AccountCapacityCell.vue'
import AccountPriorityCell from '@/components/account/AccountPriorityCell.vue'
import AccountGroupPriorityCell from '@/components/account/AccountGroupPriorityCell.vue'
import AccountUsageCell from '@/components/account/AccountUsageCell.vue'
import UpstreamBalanceCell from '@/components/account/UpstreamBalanceCell.vue'
import UpstreamBillingRateCell from '@/components/account/UpstreamBillingRateCell.vue'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { canRecover, isRecovering, useAccountRecovery } from '@/composables/useAccountRecovery'
import { useColumnOrder } from '@/composables/useColumnOrder'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import { useTableViewport } from '@/composables/useTableViewport'
import { defineLazyComponent, prefetchWhenIdle, useLazyMount } from '@/composables/useLazyMount'
import { currentTime, useLiveClock } from '@/composables/useLiveClock'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { openSchedDrawer, trackSchedReload, useSchedLayers } from '@/composables/useSchedLayers'
import { isStepUpBlocked, isStepUpCancelled, stepUpBlockReason, useStepUp } from '@/composables/useStepUp'
import { useSwipeSelect, type SwipeSelectVirtualContext } from '@/composables/useSwipeSelect'
import { useTableSelection } from '@/composables/useTableSelection'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import { recallAccountsOverflow, rememberAccountsFit } from '@/utils/accountsFitMemory'
import { useGroupCategoriesStore } from '@/stores/groupCategories'
import type { Account, AccountListItem, AccountPlatform, AccountType, AccountUsageInfo, AdminGroup, ClaudeModel, IQRunAccount, IQRunTarget, IQTargetSummary, Proxy as AccountProxy, UpstreamBillingProbeSnapshot } from '@/types'
import type { SelectOption } from '@/components/common/Select.vue'
import { fetchAllAccountIds } from '@/utils/accountSelection'
import { extractApiErrorMessage } from '@/utils/apiError'
import { formatListDateTime, formatRelativeTime } from '@/utils/format'
import { formatRate } from '@/utils/formatters'
import { lastUsedAge } from '@/components/admin/account/table/accountTime'
import { proxyExpiryBadgeClass, proxyExpiryLabelKey } from '@/utils/proxyExpiry'
import { hideTip, vTip } from '@/utils/tip'
import { platformLabel } from '@/utils/platformColors'
import { getAccountPlanType, getAntigravityTier, getOpenAIAuthMode, getOpenAICompactMeta, getOpenAICompactTitle } from './accountRowMeta'

const IQCheckResultsModal = defineLazyComponent(() => import('@/components/admin/account/IQCheckResultsModal.vue'))
// Dialogs load on first use; the create and edit dialogs are prefetched while the page is idle.
const loadCreateAccountModal = () => import('@/components/account/CreateAccountModal.vue')
const loadEditAccountModal = () => import('@/components/account/EditAccountModal.vue')
const CreateAccountModal = defineLazyComponent(loadCreateAccountModal)
const EditAccountModal = defineLazyComponent(loadEditAccountModal)
const BulkEditAccountModal = defineLazyComponent(() => import('@/components/account/BulkEditAccountModal.vue'))
const SyncFromCrsModal = defineLazyComponent(() => import('@/components/account/SyncFromCrsModal.vue'))
const TempUnschedStatusModal = defineLazyComponent(() => import('@/components/account/TempUnschedStatusModal.vue'))
const OpenAILoginImportDialog = defineLazyComponent(() => import('@/components/admin/account/OpenAILoginImportDialog.vue'))
const OpenAITotpDialog = defineLazyComponent(() => import('@/components/admin/account/OpenAITotpDialog.vue'))
const ImportDataModal = defineLazyComponent(() => import('@/components/admin/account/ImportDataModal.vue'))
const ReAuthAccountModal = defineLazyComponent(() => import('@/components/admin/account/ReAuthAccountModal.vue'))
const AccountTestModal = defineLazyComponent(() => import('@/components/admin/account/AccountTestModal.vue'))
const AccountStatsModal = defineLazyComponent(() => import('@/components/admin/account/AccountStatsModal.vue'))
const ScheduledTestsPanel = defineLazyComponent(() => import('@/components/admin/account/ScheduledTestsPanel.vue'))
const ErrorPassthroughRulesModal = defineLazyComponent(() => import('@/components/admin/ErrorPassthroughRulesModal.vue'))
const UpstreamFingerprintDialog = defineLazyComponent(() => import('@/components/admin/account/UpstreamFingerprintDialog.vue'))
const TLSFingerprintProfilesModal = defineLazyComponent(() => import('@/components/admin/TLSFingerprintProfilesModal.vue'))

const { t, te } = useI18n()
const appStore = useAppStore()
const authStore = useAuthStore()
const groupCategories = useGroupCategoriesStore()
const { canManage, has, isSuperAdmin } = useAdminPermission('accounts')
const canRefreshUpstreamFingerprints = computed(() => canManage.value && has('accounts.upstream_address'))
// Account management includes placing accounts into groups and removing them.
const canPlaceGroups = canManage
const now = useLiveClock()
/**
 * The clock the rows read, in whole minutes (round 10): the balance and rate cells' staleness (3 to 10 minutes), the
 * expiry and the last use's age need no finer, and a row slot that read the one-second clock re-rendered every row
 * of the page every second.
 */
const rowNow = computed(() => Math.floor(now.value / 60_000) * 60_000)
/** How long ago the account was last used, for the shade of its time: within the hour, within the week, older. */
const usedAge = (value: string | null | undefined) => lastUsedAge(value, rowNow.value)

const proxies = ref<AccountProxy[]>([])
const groups = ref<AdminGroup[]>([])
const groupsById = computed(() => new Map(groups.value.map((group) => [group.id, group])))
/**
 * The row's groups in the groups page's order. Round 19: kept per row while its group ids and the catalogue stay the
 * same, so an unchanged row hands its groups cell the same array and the cell does not re-render on a beat.
 */
const groupsMemo = new WeakMap<object, { ids: unknown; catalogue: Map<number, AdminGroup>; groups: AdminGroup[] }>()
const groupsOf = (row: Pick<AccountListItem, 'group_ids'>) => {
  const ids = toRaw(row.group_ids)
  const catalogue = groupsById.value
  const key = toRaw(row) as object
  const hit = groupsMemo.get(key)
  if (hit && hit.catalogue === catalogue && sameValue(hit.ids, ids)) return hit.groups
  const list = orderGroups((ids ?? []).flatMap((id) => catalogue.get(id) ?? []))
  groupsMemo.set(key, { ids, catalogue, groups: list })
  return list
}
/**
 * Round 20: the row's quality summary as a getter, one per record (only OpenAI accounts have one). The groups and recent
 * cells call it in their own render: the table runs every cell slot in its row's render, so a slot that read the
 * summary made each new summary (every refresh and beat) render every row again, all its cells' slots with it.
 */
const qualityGetters = new WeakMap<object, () => NonNullable<LiveAccount['quality']> | null>()
const qualityOf = (row: LiveAccount) => {
  const key = toRaw(row) as object
  let get = qualityGetters.get(key)
  if (!get) {
    get = () => (row.platform === 'openai' ? row.quality ?? null : null)
    qualityGetters.set(key, get)
  }
  return get
}
/**
 * Round 19: the page's entry and the manual refresh read the catalogue; an equal answer keeps the old one (no row
 * repaints). Round 19 fix pass (A1): only the latest read writes, so an entry read that answers after a refresh does
 * not put the older names back (the api reads take no signal; the older answer is dropped instead).
 */
let catalogueSeq = 0
const refreshGroupCatalogue = async () => {
  const seq = ++catalogueSeq
  try {
    const next = await adminAPI.groups.getAll()
    if (seq === catalogueSeq && !sameValue(groups.value, next)) groups.value = next
  } catch (error) {
    if (seq === catalogueSeq) console.error('Failed to load groups:', error)
  }
}

// ---- Columns: which are shown, remembered for phones (<768) and wider screens apart; one order for both ----
const HIDDEN_COLUMNS_KEY = 'account-hidden-columns-v2'
const PHONE_HIDDEN_COLUMNS_KEY = 'account-hidden-columns-phone-v1'
const ACCOUNT_COLUMN_ORDER_KEY = 'account-column-order-v2'
/** Which round's columns a saved set was made with (accountColumns.ts: the round 18 split). One key per memory. */
const COLUMN_VERSION_KEY = 'account-column-settings-version'
const PHONE_COLUMN_VERSION_KEY = 'account-column-settings-version-phone'
// Today's figures are in the account drawer's overview; the prototype's ten columns are the default (2C). Round 18
// (G1): the platform and the type are default columns (they were the name's second line); the plan, the privacy, the
// plan's end, compact support, the learned stream-only limit and the proxy's expiry are optional ones.
const DEFAULT_HIDDEN_COLUMNS = ['today_stats', 'id', ...ROUND18_OPTIONAL_COLUMNS, 'priority', 'usage', 'proxy', 'rate_multiplier', 'upstream_balance', 'last_used_at', 'created_at', 'expires_at', 'notes']
/** A phone shows check box, name, platform, type, status, scheduling, groups and recent status by default (mobile list plan). */
const PHONE_DEFAULT_HIDDEN_COLUMNS = [...DEFAULT_HIDDEN_COLUMNS, 'iq_check', 'capacity', 'upstream_billing_rate']
/**
 * A set saved before round 18 keeps the user's choices (accountColumns.ts): the new optional columns start hidden, the
 * platform and the type show (they were always on the name's second line), and the order puts them where the user had
 * the "platform / type" column when it was shown. Nothing saved yet: the defaults are current.
 */
const versionedMigrate = (versionKey: string) => (hidden: Set<string>) => {
  const version = Number(localStorage.getItem(versionKey))
  if (version >= Number(ACCOUNT_COLUMN_VERSION)) return false
  migrateAccountHiddenColumns(hidden, version)
  localStorage.setItem(versionKey, ACCOUNT_COLUMN_VERSION)
  return true
}
try {
  migrateAccountColumnOrder(localStorage, ACCOUNT_COLUMN_ORDER_KEY, HIDDEN_COLUMNS_KEY)
  if (localStorage.getItem(HIDDEN_COLUMNS_KEY) === null) localStorage.setItem(COLUMN_VERSION_KEY, ACCOUNT_COLUMN_VERSION)
  if (localStorage.getItem(PHONE_HIDDEN_COLUMNS_KEY) === null) localStorage.setItem(PHONE_COLUMN_VERSION_KEY, ACCOUNT_COLUMN_VERSION)
} catch { /* storage unavailable: the defaults apply */ }
// A column that loads its own data asks for it once it is shown again.
const COLUMN_SOURCES: Record<string, string> = { groups: 'quality', sq_recent: 'quality', today_stats: 'today', usage: 'usage', upstream_balance: 'balance' }
const { phone, coarse, desktop } = useTableViewport()
/** The row's actions are only "⋯" (its menu starting with "edit"): a phone, or touch below 1024px (round 10, 980t). */
const menuOnly = computed(() => phone.value || (coarse.value && !desktop.value))
/**
 * The longest page drawn whole (round 20): in the phone layout at once, with a mouse by Gd's growth. A longer page
 * windows its rows as before round 20 (review 4, #2: no growth, nothing paused).
 */
const WHOLE_PAGE_ROWS = 150
/**
 * The rows past which the table windows them. In the phone layout a page of up to WHOLE_PAGE_ROWS is drawn whole, so its
 * columns hold the whole page's widths while it scrolls (round 20); wider layouts window from 50, as before.
 */
const virtualizeThreshold = computed(() => (menuOnly.value ? WHOLE_PAGE_ROWS : 50))
/**
 * Round 20 phase 2 (Gd, the owner's 「电脑端账号页改用 Gd」): with a mouse the windowed table goes on to draw the whole
 * page (up to WHOLE_PAGE_ROWS) in idle time after it opens, and pauses the rows out of view: a scroll then brings no row
 * in, so it keeps 60 frames a second. The phone layout keeps its whole-page render (virtualizeThreshold above).
 */
const growRows = computed(() => (menuOnly.value ? 0 : WHOLE_PAGE_ROWS))
/** The row height the table windows on before it measures (the --row-height of the page's CSS). */
const rowEstimate = computed(() => (phone.value ? 78 : 68))
const toggleableColumnKeys = computed(() => toggleableColumns.value.map((column) => column.key))
const columnVisibility = useColumnVisibility({
  keys: toggleableColumnKeys,
  wide: { storageKey: HIDDEN_COLUMNS_KEY, defaultHidden: DEFAULT_HIDDEN_COLUMNS, migrate: versionedMigrate(COLUMN_VERSION_KEY) },
  narrow: { storageKey: PHONE_HIDDEN_COLUMNS_KEY, defaultHidden: PHONE_DEFAULT_HIDDEN_COLUMNS, migrate: versionedMigrate(PHONE_COLUMN_VERSION_KEY) },
  onShown: (keys) => new Set(keys.flatMap((key) => COLUMN_SOURCES[key] ?? [])).forEach((name) => void table.refresh(name))
})
const isColumnVisible = columnVisibility.isVisible

// Sorting (kept from before: last use, newest first, unless a sort was chosen)
const ACCOUNT_SORT_STORAGE_KEY = 'account-table-sort-v2'
type SortOrder = 'asc' | 'desc'
const SORTABLE_KEYS = new Set(['id', 'name', 'status', 'schedulable', 'priority', 'group_priority', 'rate_multiplier', 'upstream_billing_rate', 'last_used_at', 'created_at', 'expires_at'])
/** The group priority sort means something only with a concrete group filter, which a page load never starts with. */
const UNRESTORED_SORT_KEYS = new Set(['group_priority'])
const DEFAULT_SORT: { sort_by: string; sort_order: SortOrder } = { sort_by: 'last_used_at', sort_order: 'desc' }
const loadInitialSort = (): { sort_by: string; sort_order: SortOrder } => {
  const fallback = { ...DEFAULT_SORT }
  try {
    const parsed = JSON.parse(localStorage.getItem(ACCOUNT_SORT_STORAGE_KEY) ?? 'null') as { key?: string; order?: string } | null
    if (!parsed || typeof parsed.key !== 'string' || !SORTABLE_KEYS.has(parsed.key) || UNRESTORED_SORT_KEYS.has(parsed.key)) return fallback
    return { sort_by: parsed.key, sort_order: parsed.order === 'desc' ? 'desc' : 'asc' }
  } catch {
    return fallback
  }
}
const sortState = reactive(loadInitialSort())
/** The sort the list is requested with: the table's headers show this one, whatever columns this width shows. */
const tableSort = computed(() => ({ key: sortState.sort_by, order: sortState.sort_order }))

// ---- Filters, search and the page ----
const filters = reactive<Required<ToolbarFilters>>({ platform: '', status: '', group: '', sched_quality: '', type: '', privacy_mode: '', iq_status: '', group_category: '' })
const search = ref('')
const pagination = reactive({ page: 1, page_size: getPersistedPageSize() })
const listFilters = (): AccountListFilters => ({ ...filters, search: search.value.trim() })
/** Round 20: the same, kept while the filters stay (the live table asks it once for every row it applies). */
const rowFilters = computed(listFilters)
/**
 * The group the list is filtered to when it is a concrete group (not "all", not "ungrouped"): the group priority
 * column's group, or null when there is no such column.
 */
const concreteGroupId = (group: string | undefined): number | null => {
  if (!group || group === UNGROUPED_GROUP_FILTER) return null
  const id = Number(group)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}
const priorityGroupId = computed<number | null>(() => concreteGroupId(filters.group))
/**
 * The concrete group the rows on screen were loaded with. The filter moves at once, the rows only when the next page
 * lands (or never, when that load fails): until then they still carry the previous group's current_group_priority, so
 * the group priority cell shows (and edits) nothing until the rows are the filter's group's.
 */
const shownGroupId = ref<number | null>(null)
const groupPriorityReady = computed(() => priorityGroupId.value !== null && shownGroupId.value === priorityGroupId.value)
// The group priority sort is one group's: another group, or none, goes back to the default sort. Synchronous, so the
// load the filter change starts (applyFilters assigns the filters, then loads at once) already asks with it.
watch(
  () => filters.group,
  (next, previous) => {
    if (next === previous || sortState.sort_by !== 'group_priority') return
    sortState.sort_by = DEFAULT_SORT.sort_by
    sortState.sort_order = DEFAULT_SORT.sort_order
  },
  { flush: 'sync' }
)

const qualityMeta = ref<{ global_enabled: boolean; stale: boolean } | null>(null)
/** Round 19: what the groups cells read of the flags: one boolean, so a beat with the same flags re-renders no row. */
const qualityGateOff = computed(() => qualityMeta.value?.global_enabled === false && qualityMeta.value?.stale === false)
/** When the rows were last read from the server (a page load or the 3 s beat): the bar's "updated at". */
const syncedAt = ref<number | null>(null)
/** The page the pagination bar shows: the one whose rows are on screen (it follows them, not the click). */
const shownPage = reactive({ page: pagination.page, page_size: pagination.page_size })
// The quality panel's and the group board's data come with the table's beat (spec 7f-1).
const schedLayers = useSchedLayerTasks()

// ---- The status strip: the list's total, one total per status under the other filters, the site-wide overload ----
// Its counts are one of the live table's tasks (they follow the page's auto refresh) and are read only while the strip
// is on screen.
const stripRef = ref<{ $el: HTMLElement } | null>(null)
const stripVisible = ref(true)
useIntersectionObserver(
  () => stripRef.value?.$el ?? null,
  (entries) => {
    const entry = entries[entries.length - 1]
    if (entry) stripVisible.value = entry.isIntersecting
  }
)
const dashboardAccess = useAdminPermission('dashboard')
/** The filters the list was last asked with (the search once its pause is over): the strip counts under these. */
const appliedFilters = shallowRef<AccountListFilters>(listFilters())
const statusCounts = useAccountStatusCounts({
  filters: () => appliedFilters.value,
  canReadOverload: () => dashboardAccess.canView.value,
  visible: () => stripVisible.value
})

const live = useAccountsLiveTable({
  page: () => ({ page: pagination.page, pageSize: pagination.page_size }),
  filters: listFilters,
  sort: () => ({ sort_by: sortState.sort_by, sort_order: sortState.sort_order }),
  wants: {
    // Managers need the summary even with the quality columns hidden: the row menu's "recover state" reads it. The
    // quality filter needs it to tell whether a row still matches.
    quality: () => canManage.value || isColumnVisible('groups') || isColumnVisible('sq_recent') || !!filters.sched_quality,
    today: () => isColumnVisible('today_stats') || isColumnVisible('usage'),
    balance: () => isColumnVisible('upstream_balance'),
    usage: () => isColumnVisible('usage')
  },
  matches: (row) =>
    accountMatchesFilters(row, rowFilters.value, { now: () => now.value, currentTime, matchesCategory: groupCategories.matchesFilter, quality: row.quality }),
  onQualityMeta: (meta) => {
    if (!sameValue(qualityMeta.value, meta)) qualityMeta.value = meta
  },
  onPageShown: (page, shownFilters) => {
    Object.assign(shownPage, { page: page.page, page_size: page.pageSize })
    shownGroupId.value = concreteGroupId(shownFilters.group)
  },
  onSynced: (at) => {
    syncedAt.value = at
  },
  tasks: [...schedLayers.tasks, statusCounts.task]
})
const table = live.table
/** Round 20 triage 2: the rows just loaded are still taking the values their follow-up requests bring (Gd pauses none). */
const rowsCompleting = live.completing
/** Round 21 (G1): a follow-up of the last load is still on its way, past the rows' 5 s deadline too. */
const followUpsPending = live.valuesPending
schedLayers.bind(table)
const { rows, loading, total, pending, status: liveStatus, transitioning } = table
// A ticked account reads in the shared table's selected background (12.1-3), at every width.
const accountRowClass = (row: LiveAccount) => [
  {
    // While a reload is on its way the whole body dims (DataTable `dimmed`, F1): the flag is read only by a dimmed row.
    'opacity-60': table.isDimmed(row.id) && !transitioning.value,
    'is-selected': isSelected(row.id),
    'is-active': drawer.open && drawer.id === row.id,
    // The recent error rate above a group's line: the summary's own judgement (prototype: a 2px red edge on the left).
    'is-over': !!row.quality?.error?.red && !row.quality.error.short
  }
]

// ---- The account drawer: a row opens it, the row stays marked; previous / next walk the page's rows ----
const drawer = reactive<{ open: boolean; id: number | null; tab: DrawerTab }>({ open: false, id: null, tab: 'overview' })
const drawerAccount = computed(() => (drawer.id === null ? null : rows.value.find((row) => row.id === drawer.id) ?? table.record(drawer.id) ?? null))
const rowIds = computed(() => rows.value.map((row) => row.id))
const openDrawer = (row: Pick<LiveAccount, 'id'>, tab: DrawerTab = 'overview') => {
  drawer.id = row.id
  drawer.tab = tab
  drawer.open = true
}
const closeDrawerThen = (next: () => void) => {
  drawer.open = false
  next()
}
/**
 * A click on a control in a row (a switch, a pill, a button, a check box) is that control's, not the row's. So is a
 * click, tap or key on a value with details (Astra round-10 review #2): it shows its tip card, and the drawer opening
 * over it hid the card. Those triggers carry `data-stop` while they have details to show (the upstream balance and
 * rate, today's stats, the usage windows, the recent status); the shared empty cell's "—" with a reason
 * (CellEmpty, `.cell-empty--why`) tells its reason the same way. A cell's blank part, or a value with nothing more to
 * tell, still opens the drawer.
 */
const ROW_CONTROLS = 'button, a, input, label, select, textarea, [role="switch"], [role="button"], [data-stop], .cell-empty--why'
let rowClickOnControl = false
const noteRowClickTarget = (event: MouseEvent) => {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest(ROW_CONTROLS)
}
const onRowClick = (row: LiveAccount) => {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  // The drawer opens over the row: a tip the same press brought up (the name's, on a tap) goes, not left on top of it.
  hideTip()
  openDrawer(row)
}
const changesText = (n: string) => t('common.pendingChanges.changes', { n })

// ---- The floating bar (prototype §控制条): "updated at", the live switch (the 3 s row beat), refresh, add, the chosen
// filters as chips, and the bulk bar in place of all that while accounts are selected. ----
const barStamp = computed(() =>
  syncedAt.value === null
    ? null
    : { time: stampTime(new Date(syncedAt.value)), tip: t('admin.accountsDesk.bar.stampTip'), tone: liveStatus.value === 'stale' ? ('warn' as const) : undefined }
)
const setLive = (on: boolean) => {
  if (on) table.resume()
  else table.pause()
}
const bulkOn = computed(() => canManage.value && selIds.value.length > 0)
const filterOptions = useAccountFilterOptions(() => groups.value, () => filters)
const barChips = computed<BarChip[]>(() => filterOptions.tags.value.map((tag) => ({ key: tag.key, label: filterOptions.label(tag.key), value: tag.text })))
const removeBarChip = (key: string) => void applyFilters({ ...filters, [FIELD[key as ToolbarFilterKey]]: '' })

/** "All": the list's total, or while a status is the filter, the count of every status under the other filters. */
const stripTotal = computed(() => (filters.status ? statusCounts.all.value : syncedAt.value === null ? null : total.value))
/** The filters other than the status, after "All": "OpenAI · 团队 · “gpt”". */
const stripScope = computed(() => {
  const parts = filterOptions.tags.value.filter((tag) => tag.key !== 'status').map((tag) => tag.text)
  const term = search.value.trim()
  if (term) parts.push(`“${term}”`)
  return parts.join(' · ')
})
/** The total rolls its digits on the beats only; a filter's new total is written at once. */
const rollStrip = ref(false)
const setStatusFilter = (status: string) => void applyFilters({ ...filters, status })
/** The page's rows on the tool row: "21–40 / 128". */
const pageRange = computed(() => {
  const count = rows.value.length
  const from = count ? (shownPage.page - 1) * shownPage.page_size + 1 : 0
  return { from, to: count ? from + count - 1 : 0, total: total.value }
})
/** After a write (a switch, a batch, a delete, a new account): the strip counts again. */
const countsAfterWrite = () => statusCounts.refresh()
const reloadAfterWrite = () => {
  countsAfterWrite()
  return reload()
}

const dataTableRef = ref<InstanceType<typeof DataTable> | null>(null)
const toolbarRef = ref<InstanceType<typeof AccountsToolbar> | null>(null)
const toolRowRef = ref<InstanceType<typeof AccountsToolRow> | null>(null)
const accountTableRef = ref<HTMLElement | null>(null)

/** A failure toast: the action's own words, then the backend's reason when it gave one (spec 7e-13). */
const showFailure = (action: string, error: unknown) => {
  const reason = extractApiErrorMessage(error, '').trim()
  appStore.showError(reason && reason !== action ? t('admin.accounts.failedWithReason', { action, reason }) : action)
}
const showLoadError = (error: unknown) => {
  console.error('Failed to load accounts:', error)
  showFailure(t('common.error'), error)
}
/** An active load: rows stay on screen and are replaced in place. */
const reload = () => table.reload().catch(showLoadError)
const applyPending = () => table.applyPending().catch(showLoadError)

/** A filter change (or a search): back to the first page and the first row, then load. */
const applyFilters = (next?: ToolbarFilters) => {
  if (next) Object.assign(filters, next)
  appliedFilters.value = listFilters()
  clearSelection()
  pagination.page = 1
  rollStrip.value = false
  scrollToList()
  return reload().finally(() => {
    rollStrip.value = true
  })
}
const debouncedSearch = useDebounceFn(() => applyFilters(), 300)
const onSearchInput = (value: string) => {
  search.value = value
  void debouncedSearch()
}
const handleSort = (key: string, order: SortOrder) => {
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  void reload()
}
const handlePageChange = (page: number) => {
  pagination.page = Math.max(1, Math.min(page, live.pages() || 1))
  void reload().then(() => scrollToList())
}
const handlePageSizeChange = (size: number) => {
  pagination.page_size = size
  pagination.page = 1
  void reload()
}
/**
 * Sync now and re-sort by the current sort and filters; the usage windows skip their cache. Round 19: the whole page,
 * auto refresh on or off: the load brings every column's data and the quality panel and board with it (the runs that
 * complete a load go ahead while paused), the strip counts, the probe switch and the group catalogue come along.
 */
const handleManualRefresh = () => {
  live.forceUsageRefresh()
  void loadUpstreamBillingProbeGlobalState()
  void refreshGroupCatalogue()
  statusCounts.refresh()
  // Round 19: the same query read again (stale while revalidate): the rows stay undimmed, only the progress bar runs
  return table.reload({ revalidate: true }).catch(showLoadError)
}

// ---- Columns ----
/** The scheduling header's label: the column's name, or a short one where the name is wider than the column. */
const schedulableHead = computed(() => t('admin.accounts.columns.schedulableShort'))
/**
 * Round 18 (G2, G3): every column is as wide as its content (DataTable's rule; until round 18 accountColumns.ts gave
 * each a preset width and the actions column the rest). Figures — the capacity, the rates, the priority, the balance,
 * today's figures — line up on the right, header and cells; the actions too, at the row's end. Some columns have a
 * cap (accountColumns.ts): the name (wrapping at "-", "_", ".", "/" and spaces), the status (its reason on its second
 * line when it fits the cap, else in its tip), the groups (whole pills, two rows at most) and the notes.
 */
const ALIGN: Record<string, 'right'> = { capacity: 'right', upstream_billing_rate: 'right', today_stats: 'right', priority: 'right', group_priority: 'right', rate_multiplier: 'right', upstream_balance: 'right', actions: 'right' }
const WRAP: Record<string, number> = { name: NAME_WRAP, status: STATUS_WRAP, groups: GROUPS_WRAP, notes: 200 }
const allColumns = computed(() => [
  { key: 'select', label: '', sortable: false },
  { key: 'name', label: t('admin.accounts.columns.name'), sortable: true },
  { key: 'platform', label: t('admin.accounts.columns.platform'), sortable: false },
  { key: 'type', label: t('admin.accounts.columns.type'), sortable: false },
  { key: 'status', label: t('admin.accounts.columns.status'), sortable: true },
  { key: 'schedulable', label: t('admin.accounts.columns.schedulable'), sortable: true },
  { key: 'groups', label: t('admin.accounts.columns.groups'), sortable: false },
  { key: 'sq_recent', label: t('admin.schedQuality.list.recent'), sortable: false },
  { key: 'iq_check', label: t('admin.accounts.iqCheck'), sortable: false },
  { key: 'capacity', label: t('admin.accounts.columns.capacity'), sortable: false },
  { key: 'upstream_billing_rate', label: t('admin.accounts.columns.upstreamBillingRate'), sortable: true },
  { key: 'today_stats', label: t('admin.accounts.columns.todayStats'), sortable: false },
  { key: 'id', label: t('admin.accounts.columns.id'), sortable: true },
  { key: 'plan', label: t('admin.accounts.columns.plan'), sortable: false },
  { key: 'privacy', label: t('admin.accounts.columns.privacy'), sortable: false },
  { key: 'plan_expires', label: t('admin.accounts.columns.planExpires'), sortable: false },
  { key: 'compact', label: t('admin.accounts.columns.compact'), sortable: false },
  { key: 'capability', label: t('admin.accounts.columns.capability'), sortable: false },
  { key: 'priority', label: t('admin.accounts.columns.priority'), sortable: true },
  // Only with a concrete group filter: the account's priority in that group (its override, or the default).
  ...(priorityGroupId.value !== null ? [{ key: 'group_priority', label: t('admin.accounts.columns.groupPriority'), sortable: true }] : []),
  { key: 'usage', label: t('admin.accounts.columns.usageWindows'), sortable: false },
  { key: 'proxy', label: t('admin.accounts.columns.proxy'), sortable: false },
  { key: 'proxy_expires', label: t('admin.accounts.columns.proxyExpires'), sortable: false },
  { key: 'rate_multiplier', label: t('admin.accounts.columns.billingRateMultiplier'), sortable: true },
  { key: 'upstream_balance', label: t('admin.accounts.columns.upstreamBalance'), sortable: false },
  { key: 'last_used_at', label: t('admin.accounts.columns.lastUsed'), sortable: true },
  { key: 'created_at', label: t('admin.accounts.columns.createdAt'), sortable: true },
  { key: 'expires_at', label: t('admin.accounts.columns.expiresAt'), sortable: true },
  { key: 'auto_pause_on_expired', label: t('admin.accounts.columns.autoPause'), sortable: false },
  { key: 'notes', label: t('admin.accounts.columns.notes'), sortable: false },
  { key: 'actions', label: t('admin.accounts.columns.actions'), sortable: false }
].map((column) => ({
  ...column,
  class: `acol acol-${column.key}`,
  headerClass: `acol acol-${column.key}`,
  ...(ALIGN[column.key] ? { align: ALIGN[column.key] } : {}),
  // Round 20: a phone keeps the status's cap too (STATUS_WRAP): a reason wider than the cap folds whole into the status's
  // tip, as from 768px (before, a phone's status column took the whole reason on one line, up to 567px wide).
  ...(WRAP[column.key] && (!menuOnly.value || column.key === 'status') ? { wrap: WRAP[column.key] } : {}),
  // Review 3 (#11): there the cap holds (a touch tablet's spare room never widens it to the reason's one line).
  ...(menuOnly.value && column.key === 'status' ? { wrapFixed: true } : {})
} as Column)))
const PINNED = new Set(['select', 'name', 'actions'])
const toggleableColumns = computed(() => allColumns.value.filter((column) => !PINNED.has(column.key)))
const { orderedKeys: columnOrder, isCustomized: columnOrderCustomized, setOrder: setColumnOrder, resetOrder: resetColumnOrder } = useColumnOrder(ACCOUNT_COLUMN_ORDER_KEY, toggleableColumnKeys)
const orderedToggleableColumns = computed(() => {
  const byKey = new Map(toggleableColumns.value.map((column) => [column.key, column]))
  return columnOrder.value.flatMap((key) => byKey.get(key) ?? [])
})
const cols = computed(() => {
  const pinned = (key: string) => allColumns.value.filter((column) => column.key === key)
  return [...pinned('select'), ...pinned('name'), ...orderedToggleableColumns.value.filter((column) => isColumnVisible(column.key)), ...pinned('actions')]
})
/** A sort whose column is not there (the group priority without a group filter) shows its key rather than failing. */
const columnLabel = (key: string) => allColumns.value.find((column) => column.key === key)?.label ?? key

const toggleColumn = (key: string) => columnVisibility.toggle(key)
/** This width's shown columns back to its defaults; the order has its own reset (resetColumnOrder). */
const resetColumns = () => columnVisibility.reset()
const showColumnSheet = ref(false)
watch(phone, (on) => { if (!on) showColumnSheet.value = false })
/** The sort while its column is hidden: the toolbar says it, as no header can (the default, last used, is hidden). */
const sortHint = computed(() =>
  cols.value.some((column) => column.key === sortState.sort_by)
    ? null
    : { label: columnLabel(sortState.sort_by), order: sortState.sort_order }
)

const rateText = (row: Account) => formatRate(row.rate_multiplier ?? 1)

/**
 * From 1024px the whole page scrolls and the table's header sticks under the floating bar (prototype), while the table
 * fits its paper. When the shown columns need more than the paper (optional columns), the table keeps the bounded
 * region instead (TablePageLayout's table layout), which scrolls both ways under its own sticky header: a header in a
 * box that scrolls sideways cannot stick to the page. Below 1024px the mobile list plan's layout is kept as it was.
 * Round 18: the columns are as wide as their content, so whether the table fits is read on its scroll box (its content
 * wider than the box), as the other list pages do (usePaperList).
 *
 * Round 20 (the owner's flip-flop, 2026-12-05): the two modes do not measure the same table. The page mode draws every
 * row and the page gains its own scrollbar; the region windows the rows (more than 50: its table only as wide as the
 * rows it draws) and keeps its own gutter. A table a little wider than the paper with every row drawn fitted the region
 * with its first rows, so the page switched back and forth several times a second, each switch mounting or unmounting
 * about 90 rows. And a table can be wider for a moment while rows mount (a status folds its reason after the first
 * layout), which sent the page mode to the region for good. Now:
 * - the page mode leaves for an overflow that lasts: still there once the browser is idle, the table no narrower; a
 *   table wider only by DataTable's gaps (its columns fit) is DataTable's to fit, and is given 2 s from the first time
 *   it was seen so (however its width moves meanwhile);
 * - the region leaves only for a page mode whose box the columns of its drawn rows fit (the region's own box is
 *   narrower or wider by the bars): once the paper is wider than the one the table overflowed by at least as much as it
 *   overflowed; for another set of columns (by their keys; a change of columns measures again); or, when its columns
 *   overflowed, once it draws every row (no windowing) — the same table in a box at least as wide fits there too. Never
 *   because its first rows alone fit. A region taken at the 2 s deadline (the columns fitted all along, DataTable never
 *   fitted its gaps) does not leave for every row drawn: those columns fitted the page mode's box before the switch too,
 *   so it proves nothing, and the region still draws every row in its first frames (its window of rows comes a frame
 *   later), which took the page mode back at once, to wait 2 s again (a 1920px load whose fit was lost, 2026-12-05:
 *   box and page every 2.2 s). It leaves for the wider paper or other columns; until then it stays the region.
 * Each switch back is to a page mode the table fits, or follows a change from outside (the window, the columns): the two
 * modes cannot alternate. A region taken for columns that overflow cannot leave through those first frames either: every
 * row drawn, its columns need what they needed a frame before, more than the page mode's box, unless the rows' content
 * has changed. Whether the table fits is read on the table itself, not on its box's scrollWidth (which
 * counts DataTable's edge shades sticking out past a table that fits): in the page mode on what its columns need at the
 * least (tableNeed: a table wider only by the gaps and one-line room DataTable gave narrower content, not yet fitted
 * again, does not overflow; a 1920px load had one for 0.1–0.3 s; a table that fits its box is stretched to it). The page
 * mode leaves only while the table as drawn overflows too; the region stays while the page mode's box is narrower than
 * that need.
 */
const tableFits = ref(true)
let fitFrame = 0
/** The shown columns by their keys: another set measures again, and counts as other columns for the way back. */
const fitColumns = computed(() => columnKeys(cols.value))
/**
 * The page mode's lasting overflow: the paper (fitPaper) and the box it had, by how much, with which columns, and whether
 * it was owed (the columns fitted; only DataTable's gaps overflowed until the 2 s deadline).
 */
let overflowed: { paper: number; box: number; by: number; head: string; owed: boolean; early?: boolean; recalled?: boolean } | null = null
/** An overflow the page mode has seen whose columns need more than the box: the narrowest need since, and whether the browser has been idle since. */
let settling: { need: number; ready: boolean } | null = null
/**
 * The same overflow seen with columns that fit (only DataTable's gaps overflow): one deadline, GAP_FIT_WAIT_MS from the
 * first time it was seen so (`due` once over). The table's width moving meanwhile does not restart it; only a table
 * that fits again ends it.
 */
let owing: { due: boolean } | null = null
/**
 * Round 20 phase 2: a switch from the page mode to the region is pending (`settling` or `owing`). The table holds its
 * growth (Gd) meanwhile: a growth slice that ran first put the real switch at 1280 and 1024 px 0.6–0.9 s later and made
 * it 7–15 % dearer (track 辛, §6). Read after each measureFit (measureFitAndHold); below 1024px nothing switches.
 */
const switchPending = ref(false)
const growHold = computed(() => desktop.value && switchPending.value)
let cancelSettle = () => {}
let cancelOwing = () => {}
/** Looks again once the browser is idle (a 250 ms timer without requestIdleCallback). */
const settleWhenIdle = () => {
  cancelSettle()
  const done = () => {
    if (settling) settling.ready = true
    scheduleFit()
  }
  if (typeof requestIdleCallback === 'function') {
    const handle = requestIdleCallback(done, { timeout: 1000 })
    cancelSettle = () => cancelIdleCallback(handle)
  } else {
    const handle = window.setTimeout(done, 250)
    cancelSettle = () => clearTimeout(handle)
  }
}
const startOwing = () => {
  cancelOwing()
  owing = { due: false }
  const handle = window.setTimeout(() => {
    if (owing) owing.due = true
    scheduleFit()
  }, GAP_FIT_WAIT_MS)
  cancelOwing = () => clearTimeout(handle)
}
/** The overflow is over (the table fits, or the mode changed): no wait left. */
const clearFitWaits = () => {
  settling = null
  owing = null
  cancelSettle()
  cancelOwing()
}
/** The paper's width as the page mode has it, read the same in either mode: the table's area plus the page's scrollbar. */
const fitPaper = () => (accountTableRef.value?.getBoundingClientRect().width ?? 0) + window.innerWidth - document.documentElement.clientWidth
/** The table draws every row: DataTable windows none (no spacer row above or below the drawn ones). */
const drawsAllRows = (table: HTMLTableElement | null) => !!table && !table.querySelector(':scope > tbody > tr[aria-hidden="true"]')
/** The status cell's dot column (AccountStatusCell: grid-template-columns 12px auto). */
const STATUS_DOT_PX = 12
/**
 * Round 21 (F4): how much narrower the status column can still get. The one thing in a drawn row that narrows after its
 * first layout is a status's reason line folding (AccountStatusCell folds a line wider than its column out of the flow,
 * in its observer's first report); values that arrive later and rows drawn in only widen the table. Folded, the column
 * needs at least its widest status word (the dot, the word and its code): the most it gives back is its content less
 * that, read from the words' own text. Unread (no Range boxes), the whole content.
 */
const statusGiveBack = (table: HTMLTableElement) => {
  const line = table.querySelector<HTMLElement>(':scope > tbody > tr > td .account-status__detail:not(.is-folded)')
  const cell = line?.parentElement
  if (!cell) return 0
  const room = cell.getBoundingClientRect().width
  const range = document.createRange()
  if (typeof range.getBoundingClientRect !== 'function') return room
  let word = 0
  for (const label of table.querySelectorAll(':scope > tbody > tr > td .account-status__label')) {
    range.selectNodeContents(label)
    word = Math.max(word, range.getBoundingClientRect().width)
  }
  return Math.max(0, room - STATUS_DOT_PX - word)
}
/**
 * Round 21 (F4): past the box by more than this with every reason folded, an overflow is sure: no later settling takes
 * it back (see `sure` in measureFit). The few pixels cover rounding between engines and scales.
 */
const SURE_OVERFLOW_PX = 8
/**
 * Round 21 (F5, the owner's 1707px start: the first rows fit the page mode's box, and the values a round trip later —
 * today's stats, balances, quality — widen them past it; the page mode painted those rows for 3–6 frames, then the
 * region). No measure of the drawn table can tell that before the values come, so what settled last time is remembered
 * (accountsFitMemory: per user and set of columns, in this browser): an overflow, with the paper it was seen on. The next
 * visit starts in the region, before its first frame, while the paper is not wider by that overflow (the same data
 * still overflows there). While this visit's values are still coming (its first load and the follow-ups, rowsCompleting)
 * the region does not leave: a table that fits only until they land would alternate. Then the rule above decides; data
 * that fits now goes back to the page mode once, and that fit is remembered (nothing kept).
 */
const fitUser = () => authStore.user?.id
/** This visit's first measure may start from the remembered fit (once). */
let fitRecall = true
/** A load has ended in this visit. */
let fitLoaded = false
watch(loading, (on) => {
  if (!on) fitLoaded = true
}, { flush: 'sync' })
/**
 * The rows' values are still coming: this visit's first load, a load, or its follow-ups — until each has answered or
 * failed (G1, review RF #1: not until the rows' 5 s pausing deadline, which let a recalled region go while a slow quality
 * answer was still out, and take the region again once it came: box, page, box).
 */
const lateValuesPending = () => !fitLoaded || loading.value || rowsCompleting.value || followUpsPending.value
/**
 * Round 21 (G1): a recalled region whose follow-up never answers (it hangs; a failure or a new load ends the wait
 * anyway) holds no longer than this, and then leaves only for a page mode whose box the drawn table fits with the
 * remembered overflow to spare (the late values may still widen it by as much).
 */
const RECALL_HOLD_MAX_MS = 15_000
let recallTimer = 0
let recallExpired = false
const recallFit = (box: HTMLElement) => {
  if (!fitRecall || !box.clientWidth) return false
  fitRecall = false
  if (!tableFits.value || overflowed) return false
  // G1 (review RF #3): a page longer than Gd's growth cap keeps windowing its rows in the region (a spacer for good):
  // there it never draws every row, so a remembered overflow could not be checked against today's whole result (data
  // that narrowed since would keep the box for good). Such a page starts as without memory: the page mode measures every
  // row, and its fit forgets the entry.
  if (pagination.page_size > WHOLE_PAGE_ROWS) return false
  const memo = recallAccountsOverflow(fitUser(), fitColumns.value)
  if (!memo) return false
  const paper = fitPaper()
  if (!(paper > 0) || paper >= memo.paper + memo.by) return false
  clearFitWaits()
  // The remembered anchor as it was (paper, the page mode's box then, by): the way back is the remembered region's, at
  // any paper. Not today's box: read over the loading skeleton (no page scrollbar yet), it is wider than the page mode's
  // box with rows, and the region left one step early on a sweep and bounced. `early`: its `by` is read again once every
  // row is drawn (as a sure overflow's).
  overflowed = { paper: memo.paper, box: memo.box, by: memo.by, head: fitColumns.value, owed: false, early: true, recalled: true }
  tableFits.value = false
  recallTimer = window.setTimeout(() => {
    recallExpired = true
    scheduleFit()
  }, RECALL_HOLD_MAX_MS)
  return true
}
/** The last fit remembered this visit (columns, anchor): a settled fit is written once, not on every measure. */
let fitNoted = ''
/**
 * Remember a settled fit: null for the page mode (or columns that fit), else the region's own anchor (the paper it
 * overflowed on and by how much: the paper it goes back at), so a visit started from it leaves at the same width as
 * the region it remembers. Not a region's own reading of its drawn rows: windowed, they need less than every row (a
 * sweep from such a start went back a step early and bounced). Settled: on a desktop, the page shown, this visit's
 * values in, no switch pending, records drawn.
 */
const noteFit = (table: HTMLTableElement | null, anchor: { paper: number; box: number; by: number } | null) => {
  if (!desktop.value || document.visibilityState !== 'visible' || lateValuesPending() || settling || owing) return
  if (!table?.querySelector(':scope > tbody > tr[data-row-id]')) return
  const round = (px: number) => Math.round(px * 100) / 100
  const memo = anchor && { paper: round(anchor.paper), box: round(anchor.box), by: Math.ceil(anchor.by) }
  const note = `${fitColumns.value}|${memo ? `${memo.paper}|${memo.box}|${memo.by}` : '-'}`
  if (note === fitNoted) return
  fitNoted = note
  rememberAccountsFit(fitUser(), fitColumns.value, memo)
}
const measureFit = () => {
  fitFrame = 0
  if (!desktop.value) return
  const box = dataTableRef.value?.tableWrapperEl as HTMLElement | null | undefined
  if (!box || !box.clientWidth) return
  const table = box.querySelector<HTMLTableElement>(':scope > table')
  const head = fitColumns.value
  // The table's own width against the box: DataTable's edge shades (while it scrolls sideways) stick out past a table
  // that fits, and the box's scrollWidth counts them; it also rounds a table a pixel over its box down to a fit. A box
  // drawn scaled is read from its layout instead (drawnScaled).
  const drawn = !!table && !drawnScaled(box)
  const width = drawn ? table.getBoundingClientRect().width : box.scrollWidth
  if (tableFits.value) {
    if (recallFit(box)) return
    if (width - box.clientWidth <= 1) {
      clearFitWaits()
      noteFit(table, null)
      return
    }
    const need = drawn ? tableNeed(box, table) : width
    const owed = need - box.clientWidth <= 1
    // No record drawn yet (the loading skeleton, the empty state): the header's columns alone overflow, and records only
    // widen columns, so the overflow lasts. The region at once, before the first answer, as before the flip fix: waiting
    // for the browser's idle lost the race with that answer (it landed a few ms later), and the first page was drawn
    // whole in the page mode, then moved to the region (1920, all 31 columns, 4x: first rows +0.6-0.7 s).
    const headerOnly = drawn && !table.querySelector(':scope > tbody > tr[data-row-id]')
    // Round 21 (F4, the owner's 1707px: the page mode painted its first rows for 3 frames, 182 ms, before the region):
    // columns that need more than the box even once every reason line in them has folded overflow for good — nothing
    // later narrows them (statusGiveBack). The region at once, no wait: measured as the rows are drawn (the observer
    // below), the first frame with rows is painted in it. Only an overflow within that reach waits for the browser's idle.
    const sure = drawn && !owed && !headerOnly && need - statusGiveBack(table) - box.clientWidth > SURE_OVERFLOW_PX
    if (owed) {
      // Columns that fit (only DataTable's gaps overflow): DataTable's fit, a moment later, ends it. One deadline from the
      // first time this overflow was seen so; a width that keeps moving does not put it off. Columns that overflow again
      // afterwards wait for the browser's idle again.
      if (!owing) startOwing()
      settling = null
      cancelSettle()
      if (!owing?.due) return
    } else if (headerOnly || sure) {
      // Lasting already (above): no wait.
    } else if (!settling || need < settling.need - 0.5) {
      // Seen now, or the table has narrowed since (it may be settling): looked at again once the browser is idle (the
      // work in hand done). A table that only grows wider (more rows drawn in) overflows for real: no new wait.
      settling = { need, ready: false }
      settleWhenIdle()
      return
    } else if (!settling.ready) return
    clearFitWaits()
    // Overflowing still: for real, or DataTable has not fitted its gaps in time (the region's box makes it fit them).
    // A sure overflow taken as the rows are drawn (`early`): its reasons not yet folded, the overflow is read again once
    // every row is drawn in the region (below).
    const paper = fitPaper()
    overflowed = { paper, box: box.clientWidth, by: Math.max(1, Math.ceil((owed ? width : need) - box.clientWidth)), head, owed, early: sure }
    tableFits.value = false
    if (!sure) noteFit(table, owed ? null : overflowed)
    return
  }
  if (overflowed) {
    const paper = fitPaper()
    // The page mode's box now: the one the table overflowed, as much wider as the paper is. The region's own box is
    // narrower by its gutter, or wider where the page's scrollbar is wider than that gutter (bars not reserved).
    const pageBox = overflowed.box + paper - overflowed.paper
    // Back only to a page mode whose box the drawn rows' columns fit: what they need (tableNeed), not the drawn width (a
    // table that fits the region's box is as wide as that box, DataTable's blank and gaps filling it).
    const need = drawn ? tableNeed(box, table) : width
    const fitsPage = need - pageBox <= 1
    // Round 21 (F5): a region started from the remembered fit stays while this visit's values are still coming (G1: each
    // follow-up answered or failed); past RECALL_HOLD_MAX_MS, only while the drawn table lacks the remembered room.
    if (overflowed.recalled) {
      const roomy = recallExpired && drawn && !!table?.querySelector(':scope > tbody > tr[data-row-id]') && need + overflowed.by - pageBox <= 1
      if (lateValuesPending() && !roomy) return
      overflowed.recalled = false
    }
    if (overflowed.early && overflowed.head === head && drawn && drawsAllRows(table)) {
      // Round 21 (F4): an overflow taken as the rows were drawn counted the reason lines its rows fold after their first
      // layout (they fold in that frame's observer reports, before this measure): by as much as every row needs now, as
      // an overflow seen once the browser was idle had it. The paper's growth that leaves the region is then the same.
      overflowed.by = Math.max(1, Math.ceil(need - overflowed.box))
      overflowed.early = false
    }
    if (overflowed.head !== head) {
      // Other columns: the page mode if they fit its box; else the region, now for these columns.
      if (!fitsPage) {
        overflowed = { paper, box: pageBox, by: Math.max(1, Math.ceil(need - pageBox)), head, owed: false }
        noteFit(table, overflowed)
        return
      }
    } else if (!fitsPage || (paper < overflowed.paper + overflowed.by && (overflowed.owed || !drawsAllRows(table)))) {
      // The same columns: back once the paper has grown by the overflow (whatever the region's narrower box shows), or,
      // when the columns overflowed, once every row is drawn (the whole table is the drawn one; tableNeed is at most the
      // table's width). An owed overflow's columns fitted all along: only the wider paper.
      // Round 21 (F5): settled so (an anchor still to be read again once every row is drawn is not settled).
      if (overflowed.owed) noteFit(table, null)
      else if (!overflowed.early) noteFit(table, overflowed)
      return
    }
  } else if (width - box.clientWidth > 1) return
  overflowed = null
  tableFits.value = true
}
/** measureFit, then Gd's hold: on while a switch to the region is pending. */
const measureFitAndHold = () => {
  measureFit()
  const pending = !!(settling || owing)
  if (switchPending.value !== pending) switchPending.value = pending
}
const scheduleFit = () => {
  if (!fitFrame && typeof requestAnimationFrame === 'function') fitFrame = requestAnimationFrame(measureFitAndHold)
}
/**
 * Round 20 phase 2 (the flip fix's review, finding 1): the region goes back to the page mode once it draws every row and
 * they fit. A new page or filter draws its window first; Gd then grows it to every row, and it can end the growth at
 * the size it had, which no ResizeObserver reports: the table tells it (rowsAllDrawn), and the fit is looked at again.
 */
watch(() => dataTableRef.value?.rowsAllDrawn, (all) => {
  if (all && !tableFits.value) scheduleFit()
})
// Review 4 (#5): a result replaced in a region that draws every row (the table as tall and as wide as before, its
// columns the same): no observer reports it, and its rows may fit the page mode now.
watch(rows, () => {
  if (!tableFits.value && dataTableRef.value?.rowsAllDrawn) void nextTick(scheduleFit)
}, { flush: 'post' })
// Only desktop can switch to page scrolling. A phone keeps the bounded region regardless of its table width.
const fitBox = computed(() => desktop.value ? dataTableRef.value?.tableWrapperEl as HTMLElement | null : null)
useResizeObserver(fitBox, scheduleFit)
useResizeObserver(() => fitBox.value?.querySelector<HTMLElement>(':scope > table') ?? null, scheduleFit)
/**
 * Round 21 (F4): records drawn into a table that had none (the first answer, a page after the loading skeleton) are
 * measured at once, before the frame that paints them (a mutation's report comes before the layout): a sure overflow
 * paints its first rows in the region. The observers' reports come after that layout, and their measure a frame later,
 * once the page mode's rows were painted; a switch inside a report would resize what it reported (a ResizeObserver loop).
 */
let tableHadRows = false
useMutationObserver(fitBox, (records) => {
  if (!records.some((record) => (record.target as Element).tagName === 'TBODY')) return
  const hasRows = !!fitBox.value?.querySelector(':scope > table > tbody > tr[data-row-id]')
  const first = hasRows && !tableHadRows
  tableHadRows = hasRows
  if (!first || !tableFits.value || !desktop.value) return
  if (fitFrame) cancelAnimationFrame(fitFrame)
  measureFitAndHold()
}, { childList: true, subtree: true })
// Another set of columns measures again: hiding one can leave the box and the table their sizes (the blank takes the
// room), so no observer reports it.
watch(fitColumns, () => void nextTick(scheduleFit))
// Round 21 (F5): the remembered fit, as the table's box is first laid out (before its first frame is painted); and the
// table looks again once this visit's values are in (no observer may report it): a recalled region decides, and a fit
// that settled while they were coming is remembered then (G1, review RF #4: a first visit's region that settled before
// the last answer, which changed nothing, was not remembered until some later resize).
watch(fitBox, (box) => {
  if (box) recallFit(box)
}, { flush: 'post' })
watch([loading, rowsCompleting, followUpsPending], () => {
  if (!lateValuesPending()) void nextTick(scheduleFit)
}, { flush: 'post' })
onUnmounted(() => {
  if (fitFrame) cancelAnimationFrame(fitFrame)
  clearTimeout(recallTimer)
  clearFitWaits()
})
const pageScroll = computed(() => desktop.value && tableFits.value)
const stickyHead = pageScroll
/** The header is stuck under the bar (rows pass under it): it takes the paper's solid fill then. */
const headStuck = ref(false)
/**
 * The stuck state is the header's own class (round 10, T9): on the layout it restyled every element of the page each
 * time the header stuck or came loose (a class change restyles the element's whole subtree under the site's
 * `[class*=…] > *` rules).
 */
const headClass = computed(() => (stickyHead.value && headStuck.value ? 'is-head-stuck' : undefined))
/** The header's top while stuck: under the bar, 8px of air between (theme/kit.css --table-stick-top). */
const stickTop = () => {
  const root = getComputedStyle(document.documentElement)
  return (parseFloat(root.getPropertyValue('--bar-stick-top')) || 12) + (parseFloat(root.getPropertyValue('--bar-h')) || 48) + 8
}
/**
 * Round 10: an IntersectionObserver tells when the table's top passes under the bar, from a 1px sentinel at the top of
 * the table: nothing runs while the page scrolls (a scroll listener read the table's box and the root's style on every
 * scroll event). The line is the bar's bottom and its 8px of air; a resize may move it, so the observer is made again.
 */
const stuckSentinel = ref<HTMLElement | null>(null)
let stuckObserver: IntersectionObserver | null = null
const observeHeadStuck = () => {
  stuckObserver?.disconnect()
  stuckObserver = null
  const sentinel = stuckSentinel.value
  if (!stickyHead.value || !sentinel || typeof IntersectionObserver === 'undefined') {
    if (headStuck.value) headStuck.value = false
    return
  }
  stuckObserver = new IntersectionObserver(([entry]) => {
    if (!entry) return
    const next = !entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? stickTop())
    if (next !== headStuck.value) headStuck.value = next
  }, { rootMargin: `${-Math.round(stickTop())}px 0px 0px 0px`, threshold: 0 })
  stuckObserver.observe(sentinel)
}
watch([stickyHead, stuckSentinel], () => void nextTick(observeHeadStuck), { flush: 'post' })
useEventListener(window, 'resize', useDebounceFn(observeHeadStuck, 150), { passive: true })
onUnmounted(() => stuckObserver?.disconnect())
/** A new filter or page: back to the top of the list (the tool row under the bar when the page scrolls). */
const scrollToList = () => {
  if (!stickyHead.value) {
    dataTableRef.value?.scrollToTop?.()
    return
  }
  const tools = accountTableRef.value?.previousElementSibling as HTMLElement | null
  const rect = (tools ?? accountTableRef.value)?.getBoundingClientRect()
  // Nothing laid out (no rect height): nothing to scroll to.
  if (rect?.height && rect.top < stickTop()) window.scrollBy({ top: rect.top - stickTop(), behavior: 'auto' })
}

// ---- Selection ----
const { selectedSet, selectedIds: selIds, allVisibleSelected, isSelected, setSelectedIds, select, deselect, toggle: toggleSel, clear: clearSelectedIds, removeMany: removeSelectedAccounts, toggleVisible, selectVisible: selectCurrentPage, batchUpdate } =
  useTableSelection<LiveAccount>({ rows, getId: (account) => account.id })
/** Some rows of this page chosen, not all: the header box shows the dash (prototype). */
const someVisibleSelected = computed(() => !allVisibleSelected.value && rows.value.some((row) => selectedSet.value.has(row.id)))
const selectingAllResults = ref(false)
const selectedAllResultIDs = ref<Set<number> | null>(null)
let selectionRequestVersion = 0
const allResultsSelected = computed(() => {
  const snapshot = selectedAllResultIDs.value
  if (!snapshot || snapshot.size === 0 || snapshot.size !== selectedSet.value.size) return false
  return Array.from(snapshot).every((id) => selectedSet.value.has(id))
})
const clearSelection = () => {
  selectionRequestVersion++
  selectingAllResults.value = false
  selectedAllResultIDs.value = null
  clearSelectedIds()
}
const selectedRows = computed(() => rows.value.filter((account) => isSelected(account.id)))
const selPlatforms = computed<AccountPlatform[]>(() => [...new Set(selectedRows.value.map((account) => account.platform))])
const selTypes = computed<AccountType[]>(() => [...new Set(selectedRows.value.map((account) => account.type))])
// Shift+click on a checkbox sets every row between it and the last one clicked, in the order shown.
let selectionAnchor: number | null = null
let rowCheckShift = false
const noteRowCheckShift = (event: MouseEvent) => {
  rowCheckShift = event.shiftKey
}
const handleRowCheck = (id: number) => {
  const ids = rows.value.map((account) => account.id)
  const from = selectionAnchor === null ? -1 : ids.indexOf(selectionAnchor)
  const to = ids.indexOf(id)
  const shift = rowCheckShift
  rowCheckShift = false
  if (shift && from !== -1 && to !== -1 && from !== to) {
    const range = ids.slice(Math.min(from, to), Math.max(from, to) + 1)
    // Review 4 (#1): the range takes the clicked row's new state from the selection, not from its box (a row paused
    // during a scroll may still show a state the selection has left).
    const checked = !isSelected(id)
    batchUpdate((draft) => range.forEach((rowId) => (checked ? draft.add(rowId) : draft.delete(rowId))))
  } else {
    toggleSel(id)
  }
  selectionAnchor = id
}
const swipeVirtualContext: SwipeSelectVirtualContext = {
  getVirtualizer: () => dataTableRef.value?.virtualizer ?? null,
  getSortedData: () => dataTableRef.value?.sortedData ?? rows.value,
  getRowId: (row: any) => row.id
}
useSwipeSelect(accountTableRef, {
  isSelected,
  select: (id) => { if (canManage.value) select(id) },
  deselect: (id) => { if (canManage.value) deselect(id) },
  batchUpdate: (updater) => { if (canManage.value) batchUpdate(updater) }
}, swipeVirtualContext)

// ---- Rows: merges from action answers, edits through the engine ----
/** An action's answer for one account: its fields are merged (the live row keeps the rest, e.g. concurrency). */
/** A full account into its row: list fields it leaves out are written empty, its groups structure stays out (7d-1). */
const mergeAccount = (account: Account) => table.mergeRows([[account.id, accountRowPatch<LiveAccount>(account)]])
const handleAccountUpdated = (account: Account) => {
  mergeAccount(account)
  countsAfterWrite()
  live.forgetUsage([account.id])
  if (isColumnVisible('upstream_balance')) void table.refresh('balance')
}
const togglingSchedulable = reactive(new Set<number>())
/** Review 4 (#1): the switch turns scheduling to the opposite of the record's, whatever the switch last showed. */
const handleToggleSchedulable = async (row: LiveAccount) => {
  const next = !row.schedulable
  togglingSchedulable.add(row.id)
  try {
    await table.edit(row.id, 'schedulable', next, async () => {
      const updated = await adminAPI.accounts.setSchedulable(row.id, next)
      return { schedulable: updated?.schedulable ?? next }
    })
    // The quality summary follows at once (dots, the "normal" filter), as after an exemption or a recovery (7i-9).
    void table.refresh('quality')
    countsAfterWrite()
  } catch (error) {
    console.error('Failed to toggle schedulable:', error)
    showFailure(t('admin.accounts.failedToToggleSchedulable'), error)
  } finally {
    togglingSchedulable.delete(row.id)
  }
}
// The list switch turns every configured target on or off. Accounts without IQ targets use account settings to add
// models, so the switch never creates a target implicitly.
const togglingIQ = reactive(new Set<number>())
const handleToggleIQCheck = async (row: LiveAccount, enabled: boolean) => {
  const targets = row.iq_targets ?? []
  if (targets.length === 0) return
  togglingIQ.add(row.id)
  try {
    await table.edit(row.id, 'iq_targets', iqTargetsSwitched(targets, enabled), async () => ({
      iq_targets: await adminAPI.accounts.setIQCheck(row.id, { targets: targets.map((target) => ({ model: target.model, enabled })) })
    }))
  } catch (error) {
    console.error('Failed to toggle IQ check:', error)
    showFailure(t('admin.accounts.iqFailed'), error)
  } finally {
    togglingIQ.delete(row.id)
  }
}
const savePriority = async (row: LiveAccount, priority: number) => {
  await table.edit(row.id, 'priority', priority, async () => {
    const updated = await adminAPI.accounts.update(row.id, { priority })
    return { priority: updated.priority }
  })
}
/** Round 19: one save per row, so the scheduling and priority cells get the same prop on every render of the row. */
const prioritySavers = new WeakMap<object, (priority: number) => Promise<void>>()
const prioritySaver = (row: LiveAccount) => {
  const key = toRaw(row) as object
  let save = prioritySavers.get(key)
  if (!save) prioritySavers.set(key, (save = (priority: number) => savePriority(row, priority)))
  return save
}
/**
 * The account's priority in one group. The group is the one the cell was made for, never filters.group read now: a
 * change still pending when the filter moves to another group is sent, on the cell's unmount, to its own group. The
 * answer is written into the row only while both the filter and the rows on screen are still that group's (otherwise
 * the row shows, or is about to show, another group's values); through table.edit, field by field, as the priority column does, so a row refresh asked for before the
 * answer does not write the older values back.
 */
const saveGroupPriority = async (accountId: number, groupId: number, body: AccountGroupPriorityBody) => {
  const result = await adminAPI.accounts.setGroupPriority(accountId, groupId, body)
  if (priorityGroupId.value !== groupId || shownGroupId.value !== groupId) return
  const patch: Partial<LiveAccount> = {
    current_group_priority: result.effective_priority,
    current_group_priority_overridden: result.priority_override !== null
  }
  await table.edit(accountId, 'current_group_priority', patch.current_group_priority, async () => patch)
  await table.edit(accountId, 'current_group_priority_overridden', patch.current_group_priority_overridden, async () => patch)
}
/** One saver per row and group (the same prop on every render), bound to both when made. */
const groupPrioritySavers = new WeakMap<object, Map<number, (body: AccountGroupPriorityBody) => Promise<void>>>()
const groupPrioritySaver = (row: LiveAccount, groupId: number) => {
  const key = toRaw(row) as object
  let byGroup = groupPrioritySavers.get(key)
  if (!byGroup) groupPrioritySavers.set(key, (byGroup = new Map()))
  let save = byGroup.get(groupId)
  if (!save) {
    const accountId = row.id
    byGroup.set(groupId, (save = (body: AccountGroupPriorityBody) => saveGroupPriority(accountId, groupId, body)))
  }
  return save
}
const handleIQSummaryUpdated = (targets: IQTargetSummary[]) => {
  const account = iqRecordsAccount.value
  if (!account) return
  iqRecordsAccount.value = { ...account, iq_targets: targets }
  table.mergeRows([[account.id, { iq_targets: targets }]])
}
/** The usage cell asks again (a changed OpenAI snapshot, a probe): the next usage run skips the cache for it. */
const requestUsage = (account: Account, options?: { force?: boolean }) => {
  if (!options?.force) return
  live.forgetUsage([account.id])
  void table.refresh('usage')
}

// ---- Upstream billing: a probe updates its own cell only ----
const probingUpstreamBilling = reactive(new Set<number>())
const upstreamBillingProbeGloballyEnabled = ref<boolean | undefined>(undefined)
const loadUpstreamBillingProbeGlobalState = async () => {
  try {
    upstreamBillingProbeGloballyEnabled.value = (await adminAPI.accounts.getUpstreamBillingProbeSettings()).enabled
  } catch (error) {
    console.error('Failed to load upstream billing probe settings:', error)
  }
}
const patchProbeSnapshot = (id: number, snapshot: UpstreamBillingProbeSnapshot) => {
  const row = table.record(id)
  if (!row) return
  table.mergeRows([[id, {
    ...(typeof snapshot.synced_rate_multiplier === 'number' ? { rate_multiplier: snapshot.synced_rate_multiplier } : {}),
    extra: { ...row.extra, upstream_billing_probe: snapshot }
  }]])
}
const handleProbeUpstreamBilling = async (row: LiveAccount) => {
  if (!canManage.value || probingUpstreamBilling.has(row.id)) return
  probingUpstreamBilling.add(row.id)
  try {
    const result = await adminAPI.accounts.probeUpstreamBilling(row.id)
    if (result.snapshot) patchProbeSnapshot(row.id, result.snapshot)
  } catch (error) {
    console.error('Failed to probe upstream billing:', error)
    showFailure(t('admin.accounts.upstreamBilling.probeFailed'), error)
  } finally {
    probingUpstreamBilling.delete(row.id)
  }
}
const handleBulkProbeUpstreamBilling = async () => {
  const ids = [...selIds.value]
  if (ids.length === 0) return appStore.showError(t('admin.accounts.upstreamBilling.noEligibleAccounts'))
  if (ids.length > 20) return appStore.showError(t('admin.accounts.upstreamBilling.batchLimit'))
  ids.forEach((id) => probingUpstreamBilling.add(id))
  try {
    const results = await adminAPI.accounts.probeUpstreamBillingBatch(ids)
    results.forEach((result) => { if (result.snapshot) patchProbeSnapshot(result.account_id, result.snapshot) })
    const failed = results.filter((result) => result.error).length
    if (failed > 0) appStore.showError(t('admin.accounts.upstreamBilling.batchPartial', { success: results.length - failed, failed }))
    else appStore.showSuccess(t('admin.accounts.upstreamBilling.batchCompleted', { count: results.length }))
  } catch (error) {
    console.error('Failed to probe upstream billing in batch:', error)
    showFailure(t('admin.accounts.upstreamBilling.probeFailed'), error)
  } finally {
    ids.forEach((id) => probingUpstreamBilling.delete(id))
  }
}

// ---- Bulk actions ----
const handleBulkDelete = async () => {
  const ids = [...selIds.value]
  if (!confirm(t('admin.accounts.bulkActions.confirmDelete', { count: ids.length }))) return
  try {
    const result = await adminAPI.accounts.batchDelete(ids)
    if (result.failed > 0) {
      appStore.showError(t('admin.accounts.bulkActions.partialSuccess', { success: result.success, failed: result.failed }))
      setSelectedIds(result.failed_ids?.length ? result.failed_ids : ids)
    } else {
      appStore.showSuccess(t('admin.accounts.bulkActions.deleteSuccess', { count: result.success }))
      clearSelection()
    }
    await reloadAfterWrite()
  } catch (error) {
    console.error('Failed to bulk delete accounts:', error)
    showFailure(t('admin.accounts.failedToDelete'), error)
  }
}
const handleBulkResetStatus = async () => {
  if (!confirm(t('common.confirm'))) return
  try {
    const result = await adminAPI.accounts.batchClearError(selIds.value)
    if (result.failed > 0) appStore.showError(t('admin.accounts.bulkActions.partialSuccess', { success: result.success, failed: result.failed }))
    else {
      appStore.showSuccess(t('admin.accounts.bulkActions.resetStatusSuccess', { count: result.success }))
      clearSelection()
    }
    void reloadAfterWrite()
  } catch (error) {
    console.error('Failed to bulk reset status:', error)
    showFailure(t('common.error'), error)
  }
}
const handleBulkRefreshToken = async () => {
  if (!confirm(t('common.confirm'))) return
  const ids = [...selIds.value]
  try {
    const result = await adminAPI.accounts.batchRefresh(ids)
    if (result.failed > 0) {
      appStore.showError(t('admin.accounts.bulkActions.partialSuccess', { success: result.success, failed: result.failed }))
      const failedIds = result.errors?.map((error) => error.account_id) ?? []
      setSelectedIds(failedIds.length > 0 ? failedIds : ids)
    } else {
      appStore.showSuccess(t('admin.accounts.bulkActions.refreshTokenSuccess', { count: result.success }))
      clearSelection()
    }
    void reloadAfterWrite()
  } catch (error) {
    console.error('Failed to bulk refresh token:', error)
    showFailure(t('common.error'), error)
  }
}
type BulkResult = { success?: number; failed?: number; success_ids?: number[]; failed_ids?: number[]; results?: Array<{ account_id: number; success: boolean }> }
/** Which accounts a bulk scheduling update changed, from whichever shape the answer has. */
const bulkOutcome = (result: BulkResult, ids: number[]) => {
  const successIds = result.success_ids ?? result.results?.filter((item) => item.success).map((item) => item.account_id) ?? []
  const failedIds = result.failed_ids ?? result.results?.filter((item) => !item.success).map((item) => item.account_id) ?? []
  const hasCounts = typeof result.success === 'number' || typeof result.failed === 'number'
  const successCount = typeof result.success === 'number' ? result.success : successIds.length
  const failedCount = typeof result.failed === 'number' ? result.failed : failedIds.length
  if (!successIds.length && !failedIds.length && hasCounts && failedCount === 0 && successCount === ids.length && ids.length > 0) {
    return { successIds: ids, failedIds: [], successCount, failedCount, known: true }
  }
  return { successIds, failedIds, successCount, failedCount, known: successIds.length > 0 || failedIds.length > 0 || hasCounts }
}
/** Every selected switch flips at once and stays locked until the answer; the ones that failed roll back. */
const handleBulkToggleSchedulable = async (schedulable: boolean) => {
  const ids = [...selIds.value]
  if (!ids.length || ids.some((id) => togglingSchedulable.has(id))) return
  ids.forEach((id) => togglingSchedulable.add(id))
  const outcome = adminAPI.accounts.bulkUpdate(ids, { schedulable }).then((result) => bulkOutcome(result, ids))
  try {
    await Promise.allSettled(ids.map((id) => table.edit(id, 'schedulable', schedulable, async () => {
      const { successIds } = await outcome
      if (!successIds.includes(id)) throw new Error('not updated')
      return { schedulable }
    })))
    const { failedIds, successCount, failedCount, known } = await outcome
    if (!known) {
      appStore.showError(t('admin.accounts.bulkSchedulableResultUnknown'))
      setSelectedIds(ids)
      void reload()
    } else if (failedCount > 0) {
      appStore.showError(t('admin.accounts.bulkSchedulablePartial', { success: successCount, failed: failedCount }))
      setSelectedIds(failedIds.length ? failedIds : ids)
    } else {
      appStore.showSuccess(schedulable ? t('admin.accounts.bulkSchedulableEnabled', { count: successCount }) : t('admin.accounts.bulkSchedulableDisabled', { count: successCount }))
      clearSelection()
    }
    countsAfterWrite()
  } catch (error) {
    console.error('Failed to bulk toggle schedulable:', error)
    showFailure(t('admin.accounts.failedToToggleSchedulable'), error)
  } finally {
    ids.forEach((id) => togglingSchedulable.delete(id))
  }
}
const buildFilterSnapshot = () => ({ ...listFilters(), sort_by: sortState.sort_by, sort_order: sortState.sort_order })
const handleSelectAllResults = async () => {
  if (selectingAllResults.value || total.value === 0) return
  const version = ++selectionRequestVersion
  selectingAllResults.value = true
  try {
    const ids = await fetchAllAccountIds((page, pageSize, requestFilters) => adminAPI.accounts.list(page, pageSize, requestFilters), buildFilterSnapshot())
    if (version !== selectionRequestVersion) return
    setSelectedIds(ids)
    selectedAllResultIDs.value = new Set(ids)
  } catch (error) {
    if (version !== selectionRequestVersion) return
    console.error('Failed to select all account results:', error)
    showFailure(t('admin.accounts.bulkActions.selectAllFailed'), error)
  } finally {
    if (version === selectionRequestVersion) selectingAllResults.value = false
  }
}
// allOpenAIAPIKey is true only when every target is known to be an OpenAI API key account: the platforms and types
// above come from the visible rows or a 100-row preview, so they can miss targets on other pages.
type BulkEditTarget =
  | { mode: 'selected'; accountIds: number[]; selectedPlatforms: AccountPlatform[]; selectedTypes: AccountType[]; allOpenAIAPIKey: boolean }
  | { mode: 'filtered'; filters: ReturnType<typeof buildFilterSnapshot>; previewCount: number; selectedPlatforms: AccountPlatform[]; selectedTypes: AccountType[]; allOpenAIAPIKey: boolean }
const showBulkEdit = ref(false)
const bulkEditTarget = ref<BulkEditTarget | null>(null)
const openBulkEditSelected = () => {
  const ids = [...selIds.value]
  const visible = selectedRows.value
  const allOpenAIAPIKey = ids.length > 0 && visible.length === ids.length &&
    visible.every((account) => account.platform === 'openai' && account.type === 'apikey')
  bulkEditTarget.value = { mode: 'selected', accountIds: ids, selectedPlatforms: [...selPlatforms.value], selectedTypes: [...selTypes.value], allOpenAIAPIKey }
  showBulkEdit.value = true
}
const openBulkEditFiltered = async () => {
  const snapshot = buildFilterSnapshot()
  const preview = await adminAPI.accounts.list(1, 100, snapshot)
  bulkEditTarget.value = {
    mode: 'filtered',
    filters: snapshot,
    previewCount: preview.total,
    selectedPlatforms: [...new Set(preview.items.map((account) => account.platform))],
    selectedTypes: [...new Set(preview.items.map((account) => account.type))],
    allOpenAIAPIKey: snapshot.platform === 'openai' && snapshot.type === 'apikey'
  }
  showBulkEdit.value = true
}
const handleBulkUpdated = () => {
  showBulkEdit.value = false
  bulkEditTarget.value = null
  clearSelection()
  void reloadAfterWrite()
}
const handleDataImported = () => {
  showImportData.value = false
  void reloadAfterWrite()
}

// ---- IQ runs ----
const reportIQRun = (results: IQRunTarget[] | IQRunAccount[]) => {
  const { queued, rejected, reasons } = iqRunSummary(results)
  const reasonText = reasons.map((reason) => (te(`admin.accounts.iqReasons.${reason}`) ? t(`admin.accounts.iqReasons.${reason}`) : reason)).join(', ')
  if (rejected) appStore.showError(t('admin.accounts.iqRunPartial', { queued, rejected, reasons: reasonText }))
  else appStore.showSuccess(t('admin.accounts.iqQueued', { count: queued }))
}
const handleRunIQCheck = async (account: Account) => {
  try {
    reportIQRun(await adminAPI.accounts.runIQCheck(account.id))
    void table.refresh('rows')
  } catch (error) {
    showFailure(t('admin.accounts.iqFailed'), error)
  }
}
const runningIQBatch = ref(false)
const handleBulkRunIQCheck = async () => {
  // Selection can span pages; the server rejects non-OpenAI accounts per target.
  const ids = [...selIds.value]
  if (ids.length > IQ_RUN_BATCH_LIMIT) return appStore.showError(t('admin.accounts.iqBatchLimit', { limit: IQ_RUN_BATCH_LIMIT }))
  runningIQBatch.value = true
  try {
    reportIQRun(await adminAPI.accounts.runIQCheckBatch(ids))
    void table.refresh('rows')
  } catch (error) {
    showFailure(t('admin.accounts.iqFailed'), error)
  } finally {
    runningIQBatch.value = false
  }
}

// ---- Quality: the panel, batches and recovery ----
const { changed: sqChanged } = useSchedLayers()
const sqBatch = reactive<{ action: SchedBatchAction | null; accounts: Array<{ id: number; name: string }>; anchor: HTMLElement | null }>({ action: null, accounts: [], anchor: null })
const sqBatchBusy = ref(false)
// An exemption, its removal or a recovery (in the panel, the row menu or a batch): the pills' summary is asked again
// at once, so the dots change without waiting for the 5 s beat.
// markSchedChanged() waits for it, so a recovery holds its lock until the new summary is on screen.
watch(sqChanged, () => trackSchedReload(table.refresh('quality')))
/** The panel reads the row for the platform line and the upstream ratio. */
const panelAccount = (id: number) => table.record(id)
const panelGroupInfo = (id: number) => groupsById.value.get(id)
/** The panel's top edge follows the table's. */
const panelAnchor = () => accountTableRef.value
const sqOpenAIGroups = computed(() => groups.value.filter((group) => group.platform === 'openai').map((group) => ({ id: group.id, name: group.name })))
/** The pill's dot: the quality panel on that group, with the tab of its model at the back, else on trial, when it has one. */
const openQuality = (row: LiveAccount, groupId: number) => {
  const quality = row.quality
  const model = quality?.rear?.find((item) => item.group_id === groupId && item.effective)?.model ??
    quality?.trial?.find((item) => item.group_id === groupId)?.model ?? null
  openSchedDrawer({ id: row.id, name: row.name }, { groupId, model })
}
const openSchedBatch = (action: SchedBatchAction, anchor: HTMLElement) => {
  if (sqBatchBusy.value || sqBatch.action !== null) return
  sqBatch.accounts = selIds.value.map((id) => ({ id, name: table.record(id)?.name ?? `#${id}` }))
  sqBatch.anchor = anchor
  sqBatch.action = action
}
const { recover: recoverAccount, recoverMany, batchRunning: recoveryBatchRunning } = useAccountRecovery()
const menuRecoverable = (account: Account | null) => !!account && canRecover(account, table.record(account.id)?.quality, Date.now())
/**
 * After a recovery the page's rows are read again through the live table, which orders this read after every earlier
 * one (its own retries, merges and 3 s refreshes included); the summary comes in through markSchedChanged (7d-9).
 * Under the quality filter the page loads again instead. A summary asked for during a load only runs once the load is
 * over, so the summary after the load is waited for here: the recovery holds its lock until no row reads
 * "recoverable" from a summary older than the recovery (7d-8).
 */
const readAfterRecovery = async () => {
  if (!filters.sched_quality) return table.refresh('rows')
  const summary = live.qualityLanded()
  await reload()
  // No rows, no summary: nothing is left to read "recoverable".
  if (table.rows.value.length) await summary
}
const refreshAfterRecover = async (id: number) => {
  if (tempUnschedAcc.value?.id === id) showTempUnsched.value = false
  await readAfterRecovery()
}
const recoverOne = (account: Account) => recoverAccount({ id: account.id, name: account.name }, () => refreshAfterRecover(account.id))
// Recovered accounts leave the selection; failed and not-run ones stay for a retry.
const handleBatchRecover = async (ids: number[]) => {
  const { recovered } = await recoverMany(ids, readAfterRecovery)
  removeSelectedAccounts(recovered)
}

// ---- Dialogs and the row menu ----
const showCreate = ref(false)
const showEdit = ref(false)
const showSync = ref(false)
const showImportData = ref(false)
const showOpenAILogin = ref(false)
const openAITotpAccount = ref<Account | null>(null)
const showExportDataDialog = ref(false)
const includeProxyOnExport = ref(true)
const showTempUnsched = ref(false)
const showDeleteDialog = ref(false)
const showCreateShadowDialog = ref(false)
const showReAuth = ref(false)
const showTest = ref(false)
const showStats = ref(false)
const showErrorPassthrough = ref(false)
const showUpstreamFingerprints = ref(false)
const showTLSFingerprintProfiles = ref(false)
const showSchedulePanel = ref(false)
const edAcc = ref<Account | null>(null)
const tempUnschedAcc = ref<Account | null>(null)
const deletingAcc = ref<Account | null>(null)
const creatingShadowAcc = ref<Account | null>(null)
const reAuthAcc = ref<Account | null>(null)
const testingAcc = ref<Account | null>(null)
const statsAcc = ref<Account | null>(null)
const scheduleAcc = ref<Account | null>(null)
const scheduleModelOptions = ref<SelectOption[]>([])
const iqRecordsAccount = ref<Account | null>(null)
const createModalMounted = useLazyMount(showCreate)
const editModalMounted = useLazyMount(showEdit)
const reAuthModalMounted = useLazyMount(showReAuth)
const testModalMounted = useLazyMount(showTest)
const statsModalMounted = useLazyMount(showStats)
const schedulePanelMounted = useLazyMount(showSchedulePanel)
const syncModalMounted = useLazyMount(showSync)
const importModalMounted = useLazyMount(showImportData)
const bulkEditModalMounted = useLazyMount(showBulkEdit)
const tempUnschedModalMounted = useLazyMount(showTempUnsched)
const errorPassthroughModalMounted = useLazyMount(showErrorPassthrough)
const tlsProfilesModalMounted = useLazyMount(showTLSFingerprintProfiles)
const menu = reactive<{ show: boolean; acc: Account | null; opener: HTMLElement | null }>({ show: false, acc: null, opener: null })

// ---- The group picker of the groups column (spec 4.3) ----
const picker = reactive<{ account: Pick<Account, 'id' | 'name' | 'platform'> | null; anchor: HTMLElement | null; focusSearch: boolean; opener: HTMLElement | null }>({ account: null, anchor: null, focusSearch: false, opener: null })
const pickerRef = ref<{ requestClose: () => Promise<boolean> } | null>(null)
/**
 * A pill's text: the picker beside its cell. On the same account's pills an open picker closes (saving a change); on
 * another account's it closes first and the new one opens once it has: after a save under way too (the latest click
 * wins), not when that save stops on a conflict to confirm.
 */
/** Where the picker opens: the row's groups cell. */
const groupsAnchor = (el: Element | null | undefined) => el?.closest<HTMLElement>('td') ?? null
const openGroupsEditor = (row: LiveAccount, event: MouseEvent) => {
  const opener = event.currentTarget as HTMLElement | null
  return openGroupsEditorAt(row, groupsAnchor(opener) ?? opener, event.detail === 0, opener)
}
/**
 * The row menu's "edit groups" (any device): beside the row's groups cell (found from the pills, which a touch screen
 * draws without an editing zone), else its "more" button, which takes focus back (7l-4).
 */
const openGroupsFromMenu = (account: Account) => {
  const row = table.record(account.id)
  if (row) void openGroupsEditorAt(row, groupsAnchor(document.querySelector(`[data-groups-cell="${account.id}"]`)) ?? menu.opener, false, menu.opener)
}
const openGroupsEditorAt = async (row: LiveAccount, anchor: HTMLElement | null, focusSearch: boolean, opener: HTMLElement | null = null) => {
  if (!canPlaceGroups.value) return
  if (picker.account) {
    const same = picker.account.id === row.id
    const closed = (await pickerRef.value?.requestClose()) ?? true
    if (same || !closed) return
  }
  // The picker keeps its own copy: background updates do not reach what it edits.
  Object.assign(picker, { account: { id: row.id, name: row.name, platform: row.platform }, anchor, focusSearch, opener })
}
/** Closing the picker with a change: only this cell's groups, optimistically; a failure rolls back (the picker tells). */
const saveGroups = async (groupIds: number[], confirmMixedChannel: boolean) => {
  const id = picker.account?.id
  if (id === undefined) return
  await table.edit(id, 'group_ids', groupIds, async () => {
    const updated = await adminAPI.accounts.update(id, confirmMixedChannel ? { group_ids: groupIds, confirm_mixed_channel_risk: true } : { group_ids: groupIds })
    // Only this cell goes back into the row (7f-3); out of the last group the answer has no group_ids (7d-1).
    return { group_ids: updated.group_ids ?? [] }
  })
  // The dots follow the new groups at once.
  void table.refresh('quality')
}
const loadingDetails = new Set<number>()
const loadAccountDetails = async (account: Pick<AccountListItem, 'id'>): Promise<Account | null> => {
  if (loadingDetails.has(account.id)) return null
  loadingDetails.add(account.id)
  try {
    return await adminAPI.accounts.getById(account.id)
  } catch (error) {
    console.error('Failed to load account details:', error)
    showFailure(t('common.error'), error)
    return null
  } finally {
    loadingDetails.delete(account.id)
  }
}
const handleEdit = async (account: Pick<AccountListItem, 'id'>) => {
  // Every way into the full editor (row button, row menu, drawer, quality panel) needs the manage permission.
  if (!canManage.value) return
  const detail = await loadAccountDetails(account)
  if (!detail) return
  edAcc.value = detail
  showEdit.value = true
}
const openEditById = (id: number) => handleEdit({ id })
const openIqRecordsById = async (id: number) => {
  const detail = await loadAccountDetails({ id })
  if (detail) iqRecordsAccount.value = detail
}
const openMenu = (account: Account, event: MouseEvent) => {
  if (menu.show && menu.opener === event.currentTarget) {
    menu.show = false
    return
  }
  menu.acc = account
  menu.opener = event.currentTarget as HTMLElement
  menu.show = true
}
const handleTest = async (account: AccountListItem) => {
  const detail = await loadAccountDetails(account)
  if (!detail) return
  testingAcc.value = detail
  showTest.value = true
}
const handleViewStats = async (account: AccountListItem) => {
  const detail = await loadAccountDetails(account)
  if (!detail) return
  statsAcc.value = detail
  showStats.value = true
}
const closeTestModal = () => { showTest.value = false; testingAcc.value = null }
const closeStatsModal = () => { showStats.value = false; statsAcc.value = null }
const closeReAuthModal = () => { showReAuth.value = false; reAuthAcc.value = null }
const handleSchedule = async (account: Account) => {
  scheduleAcc.value = account
  scheduleModelOptions.value = []
  showSchedulePanel.value = true
  try {
    const models = await adminAPI.accounts.getAvailableModels(account.id)
    scheduleModelOptions.value = models.map((model: ClaudeModel) => ({ value: model.id, label: model.display_name || model.id }))
  } catch {
    scheduleModelOptions.value = []
  }
}
const closeSchedulePanel = () => { showSchedulePanel.value = false; scheduleAcc.value = null; scheduleModelOptions.value = [] }
const handleReAuth = (account: Account) => { reAuthAcc.value = { ...account }; showReAuth.value = true }
const handleShowTempUnsched = (account: Account) => { tempUnschedAcc.value = { ...account }; showTempUnsched.value = true }
const handleManageOpenAITotp = (account: Account) => {
  if (authStore.isAdmin && account.platform === 'openai' && account.type === 'oauth' && account.parent_account_id == null) openAITotpAccount.value = account
}
const duplicating = new Set<number>()
const handleDuplicateAccount = async (account: Account) => {
  if (duplicating.has(account.id)) return
  duplicating.add(account.id)
  try {
    const duplicate = await adminAPI.accounts.duplicate(account.id)
    appStore.showSuccess(t('admin.accounts.duplicateSuccess', { name: duplicate.name }))
    void reloadAfterWrite()
  } catch (error: any) {
    console.error('Failed to duplicate account:', error)
    showFailure(t('admin.accounts.duplicateFailed'), error)
  } finally {
    duplicating.delete(account.id)
  }
}
const handleRefresh = async (account: Account) => {
  try {
    const result = await adminAPI.accounts.refreshCredentials(account.id)
    mergeAccount(result.account)
    if (result.warning) appStore.showWarning(result.message)
  } catch (error) {
    console.error('Failed to refresh credentials:', error)
    showFailure(t('admin.accounts.failedToRefresh'), error)
  }
}
const handleResetQuota = async (account: Account) => {
  try {
    mergeAccount(await adminAPI.accounts.resetAccountQuota(account.id))
    appStore.showSuccess(t('common.success'))
  } catch (error) {
    console.error('Failed to reset quota:', error)
    showFailure(t('common.error'), error)
  }
}
const privacyResult = (account: Account): { type: 'success' | 'error'; key: string } => {
  const mode = typeof account.extra?.privacy_mode === 'string' ? account.extra.privacy_mode : ''
  if (account.platform === 'openai') {
    if (mode === 'training_off') return { type: 'success', key: 'admin.accounts.privacyTrainingOff' }
    if (mode === 'training_set_cf_blocked') return { type: 'error', key: 'admin.accounts.privacyCfBlocked' }
    return { type: 'error', key: 'admin.accounts.privacyFailed' }
  }
  if (account.platform === 'antigravity') {
    return mode === 'privacy_set' ? { type: 'success', key: 'admin.accounts.privacyAntigravitySet' } : { type: 'error', key: 'admin.accounts.privacyAntigravityFailed' }
  }
  return { type: 'error', key: 'admin.accounts.privacyFailed' }
}
const handleSetPrivacy = async (account: Account) => {
  try {
    const updated = await adminAPI.accounts.setPrivacy(account.id)
    mergeAccount(updated)
    const result = privacyResult(updated)
    if (result.type === 'success') appStore.showSuccess(t(result.key))
    else appStore.showError(t(result.key))
  } catch (error: any) {
    console.error('Failed to set privacy:', error)
    showFailure(t('admin.accounts.privacyFailed'), error)
  }
}
const onRevertFallback = async (account: Account) => {
  if (!isSuperAdmin.value) return
  try {
    await adminAPI.accounts.revertProxyFallback(account.id)
    appStore.showSuccess(t('admin.accounts.revertProxySuccess'))
    void reload()
  } catch (error: any) {
    console.error('Failed to revert proxy fallback:', error)
    showFailure(t('admin.accounts.revertProxyFailed'), error)
  }
}
const handleCreateSparkShadow = (account: Account) => {
  creatingShadowAcc.value = account
  showCreateShadowDialog.value = true
}
const confirmCreateSparkShadow = async () => {
  const account = creatingShadowAcc.value
  if (!account) return
  try {
    await adminAPI.accounts.createSparkShadow(account.id, { name: `${account.name} (Spark)` })
    showCreateShadowDialog.value = false
    creatingShadowAcc.value = null
    appStore.showSuccess(t('admin.accounts.createSparkShadowSuccess'))
    void reloadAfterWrite()
  } catch (error: any) {
    console.error('Failed to create spark shadow:', error)
    showFailure(t('admin.accounts.createSparkShadowFailed'), error)
  }
}
const handleDelete = (account: Account) => { deletingAcc.value = account; showDeleteDialog.value = true }
/** A deleted account leaves the page at once and leaves the selection. */
const confirmDelete = async () => {
  const account = deletingAcc.value
  if (!account) return
  try {
    await adminAPI.accounts.delete(account.id)
    showDeleteDialog.value = false
    deletingAcc.value = null
    table.remove(account.id)
    removeSelectedAccounts([account.id])
    countsAfterWrite()
  } catch (error) {
    console.error('Failed to delete account:', error)
    showFailure(t('admin.accounts.failedToDelete'), error)
  }
}

// ---- Export ----
const accountExportStepUp = useStepUp()
const exportingData = ref(false)
const exportTimestamp = () => {
  const date = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}
const handleExportData = async () => {
  if (exportingData.value) return
  exportingData.value = true
  try {
    const payload = await accountExportStepUp.run(() => adminAPI.accounts.exportData(
      selIds.value.length > 0
        ? { ids: selIds.value, includeProxies: includeProxyOnExport.value }
        : { includeProxies: includeProxyOnExport.value, filters: buildFilterSnapshot() }
    ))
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `xy2api-account-${exportTimestamp()}.json`
    link.click()
    URL.revokeObjectURL(url)
    // Spark shadow accounts are left out of backups; say so when any were skipped.
    if (payload.skipped_shadows && payload.skipped_shadows > 0) appStore.showWarning(t('admin.accounts.dataExportedSkippedShadows', { count: payload.skipped_shadows }))
    else appStore.showSuccess(t('admin.accounts.dataExported'))
  } catch (error: any) {
    if (isStepUpCancelled(error)) {
      // Cancelled by the user: nothing to say.
    } else if (isStepUpBlocked(error)) {
      appStore.showError(stepUpBlockReason(error) === 'STEP_UP_ADMIN_API_KEY_FORBIDDEN' ? t('stepUp.adminApiKeyForbidden') : t('stepUp.notEnabled'))
    } else {
      showFailure(t('admin.accounts.dataExportFailed'), error)
    }
  } finally {
    exportingData.value = false
    showExportDataDialog.value = false
  }
}

const handleToolAction = (action: AccountToolAction) => {
  switch (action) {
    case 'bulk-edit-filtered': return void openBulkEditFiltered()
    case 'sync-crs': showSync.value = true; return
    case 'import': showImportData.value = true; return
    case 'openai-login': if (authStore.isAdmin) showOpenAILogin.value = true; return
    case 'export': includeProxyOnExport.value = true; showExportDataDialog.value = true; return
    case 'error-passthrough': showErrorPassthrough.value = true; return
    case 'tls-profiles': showTLSFingerprintProfiles.value = true; return
    case 'upstream-fingerprints': showUpstreamFingerprints.value = true
  }
}

// ---- Cells: small helpers ----
/**
 * Round 20: the rows' words that are the same in every row, looked up once per language (a phone draws the whole page:
 * each lookup was one more per row and render). The type's word, by type and OpenAI sign-in, likewise.
 */
const rowWords = computed(() => ({
  more: t('common.more'),
  edit: t('common.edit'),
  schedulable: t('admin.accounts.columns.schedulable'),
  openaiOnly: t('admin.accounts.table.recent.openaiOnly'),
  types: new Map<string, string>()
}))
const platformText = (row: Account) => platformLabel(row.platform)
const typeText = (row: Account) => {
  const mode = getOpenAIAuthMode(row)
  const key = `${row.type}\u0000${mode ?? ''}`
  const types = rowWords.value.types
  let text = types.get(key)
  if (text === undefined) types.set(key, (text = accountTypeText(row.type, mode, t)))
  return text
}
const planOf = (row: Account) => accountPlan(row.platform, getAccountPlanType(row), t)
/** A string field of the account's free-form extra or credentials (anything else is no value). */
const textOf = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
const privacyOf = (row: Account) => accountPrivacy(row.platform, row.type, textOf(row.extra?.privacy_mode) || row.parent_privacy_mode, t)
const planExpiresOf = (row: Account) => planExpiresOn(getAccountPlanType(row), textOf(row.credentials?.subscription_expires_at) || row.parent_subscription_expires_at)
const antigravityTier = (row: Account) => getAntigravityTier(row, t)
const openAICompactMeta = (row: Account) => getOpenAICompactMeta(row, t)
const openAICompactTitle = (row: Account) => getOpenAICompactTitle(row, t)
const proxyExpiryText = (proxy: AccountProxy) => {
  const { key, params } = proxyExpiryLabelKey(proxy.expires_at, proxy.status)
  return params ? t(key, params) : t(key)
}
/** An expiry to the minute, the year left out within this one ("12-31 23:59"). */
const formatExpiresAt = (value: number | null) => (value ? formatListDateTime(value * 1000, { seconds: false }) : '')
// An expiry already past is read without following the clock (7g-1); one still ahead follows it to the second.
const isExpired = (value: number | null) => !!value && (value * 1000 <= currentTime() || value * 1000 <= rowNow.value)

// ---- Keys and scrolling ----
// "/" focuses the search box outside text fields; Escape clears the selection. Menus, dialogs and the panel handle
// Escape first (document listeners) and mark it handled.
const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.defaultPrevented || event.isComposing || document.body.classList.contains('modal-open')) return
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !isTyping(event.target)) {
    event.preventDefault()
    ;(toolRowRef.value ?? toolbarRef.value)?.focusSearch()
  } else if (event.key === 'Escape' && selIds.value.length && !isTyping(event.target)) {
    clearSelection()
  }
})

let cancelModalPrefetch: (() => void) | null = null
onMounted(async () => {
  void reload().finally(() => {
    rollStrip.value = true
  })
  void loadUpstreamBillingProbeGlobalState()
  cancelModalPrefetch = prefetchWhenIdle([loadCreateAccountModal, loadEditAccountModal], 3000)
  // The catalogue through its one reader (A1): a manual refresh that answers first keeps its newer names.
  const [proxiesResult] = await Promise.allSettled([adminAPI.proxies.getAll(), refreshGroupCatalogue()])
  if (proxiesResult.status === 'fulfilled') proxies.value = proxiesResult.value
  else console.error('Failed to load proxies:', proxiesResult.reason)
})
onUnmounted(() => cancelModalPrefetch?.())
</script>

<style scoped>
@reference "../../style.css";

/* One paper (prototype accounts): the status strip, the tool row, the table and the pager, 1px apart, no gaps. */
.accounts-layout {
  --table-stick-top: calc(var(--bar-stick-top) + var(--bar-h) + 8px);
}
/* From 768px a row is 68px (round 12): the tallest content every page has, the recent status's three 18px lines (54px)
   and the capacity's usage windows (55px), with 6px above and below and the row's 1px line; a name on two lines with its
   platform (53px) fits too. A cell with more (a third row of group pills) makes its row taller. A phone keeps the
   taller touch row (#96). */
@media (min-width: 768px) {
  .accounts-layout {
    --row-height: 68px;
  }
}
.accounts-layout .accounts-pagination {
  border-top: 1px solid var(--line);
}
/* From 1024px while the table fits its paper: the page scrolls and the header sticks under the floating bar. Nothing
   between the header and the page may scroll or clip, or the header would stick to that box instead. */
.accounts-layout.is-page-sticky :deep(.table-scroll-container),
.accounts-layout.is-page-sticky :deep(.table-wrapper) {
  overflow: visible;
}
.accounts-layout.is-page-sticky :deep(.sticky-header-cell) {
  top: var(--table-stick-top);
}
/* Stuck: the header takes the solid paper and fills the 8px of air up to the bar, so passing rows never show there.
   The fill is each header cell's own outline, clipped to the 9px above it (a table cell in collapsed borders paints no
   box-shadow). Not a positioned ::before: on Windows the strip became a layer of its own that took the labels after it,
   and their text lost ClearType (round 12 B, batch 3); the outline is painted with the cell, in its layer. */
.accounts-layout :deep(thead.is-head-stuck .sticky-header-cell) {
  background-color: var(--dt-solid);
  outline: 9px solid var(--surface-base);
  outline-offset: 0;
  clip-path: inset(-9px 0 0 0);
}
/* The accounts table only (prototype): rows at least --row-height, 40px header, 10px of padding a side; other table pages
   keep the shared table's own spacing. Round 18 (G2): no preset widths any more — every column is as wide as its
   content (DataTable), the table's spare width the gaps between columns (--dt-gap-half a side of a data cell, added to
   the page's own padding) and then the blank before the actions. */
.account-table :deep(.table-wrapper) {
  --select-col-width: 36px;
  --acc-pad: 10px;
}
.account-table :deep(.table-wrapper > table) {
  width: 100%;
}
.account-table :deep(thead th) {
  height: var(--header-height);
  padding: 0 var(--acc-pad);
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
  font-weight: var(--font-weight-medium);
  letter-spacing: normal;
  line-height: var(--line-height-small);
  text-transform: none;
  white-space: nowrap;
}
/* Sort arrows only on the sorted column and on a sortable header under the pointer (7e-8). */
.account-table :deep(thead th .sort-indicator) {
  transition: opacity var(--motion-fast) var(--ease-out);
}
.account-table :deep(thead th .sort-indicator:not(.is-sorted)) {
  opacity: 0;
}
@media (hover: hover) {
  .account-table :deep(thead th:hover .sort-indicator) {
    opacity: 1;
  }
}
/* A header is one line: its column is at least as wide as it (round 18; until round 18 a two-word label broke in its
   preset width, "Upstream / rate", "账号 / ID"). */
.account-table :deep(tbody td) {
  padding: 6px var(--acc-pad);
  vertical-align: middle;
  white-space: nowrap;
}
/* The gap between data columns (DataTable's --dt-gap-half), on top of the page's own 10px. */
.account-table :deep(:is(th, td).dt-gl) {
  padding-left: calc(var(--acc-pad) + var(--dt-gap-half, 0px));
}
.account-table :deep(:is(th, td).dt-gr) {
  padding-right: calc(var(--acc-pad) + var(--dt-gap-half, 0px));
}
/* The recent cell's focus ring goes on its column's cell, in the 10px side padding: the content fills the rest and
   .acell clips outside it. Without :has the cell's own ring stays (cut at the sides). */
/* Scrolled to (Tab, scrollIntoView), the cell keeps its column cell's top and bottom padding in view, where that ring
   is drawn: (row height 67 − three lines 54) / 2 ≈ 7px, and the ring's 2px with room to spare. */
.account-table :deep(td.acol-sq_recent .recent:not(.recent--card)) {
  scroll-margin-top: 10px;
  scroll-margin-bottom: 10px;
}
@supports selector(:has(*)) {
  .account-table :deep(td.acol-sq_recent:has(.recent:focus-visible)) {
    outline: 2px solid var(--sq-ring);
    outline-offset: -2px;
  }
  .account-table :deep(td.acol-sq_recent .recent:focus-visible) {
    outline: none;
  }
}
/* The row the drawer shows stays marked (prototype): an accent tint and a 2px accent edge; a row whose recent error
   rate is above a group's line has a 2px red edge. */
.account-table :deep(tbody tr.is-active > td) {
  background-color: color-mix(in oklab, var(--surface-base) 91%, var(--accent));
}
.account-table :deep(tbody tr.is-active > td:first-child) {
  box-shadow: inset 2px 0 0 var(--accent);
}
.account-table :deep(tbody tr.is-over > td:first-child) {
  box-shadow: inset 2px 0 0 var(--err);
}
.account-table :deep(tbody tr[data-row-id]) {
  cursor: pointer;
}
.account-table :deep(th.acol-select),
.account-table :deep(td.acol-select) {
  padding: 0 0 0 20px;
}
/* Today's cell is one tap target as large as the cell, its padding included: the cell's padding moves inside it. */
.account-table :deep(td.acol-today_stats) {
  padding: 0;
}
.account-table :deep(td.acol-today_stats .today) {
  flex: 1 1 auto;
  align-content: center;
  padding: 6px calc(var(--acc-pad) + var(--dt-gap-half, 0px));
}
.account-table :deep(td.acol-today_stats .acell) {
  min-height: calc(var(--row-height) - 1px);
}
.account-table :deep(th.acol-actions),
.account-table :deep(td.acol-actions) {
  padding-right: 16px;
  padding-left: 4px;
  text-align: right;
}
.account-table :deep(.acell) {
  display: flex;
  min-width: 0;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
}
/* Round 18 (G2): a cell is as wide as its content on one line — its column is sized to its widest cell (DataTable's
   1px header cells), so a cell that could wrap would size the column to its narrowest wrap ("限流中" a character a
   line). The columns that may wrap (the name, the groups, the notes) are in DataTable's wrap box and keep theirs. */
@media (min-width: 768px) {
  .account-table :deep(td.dt-col > .acell) {
    min-width: max-content;
  }
}
/* The row height is the table's least: a cell whose text wraps (a long name) makes its row taller, never cut; the
   cell's 6px above and below and the row's 1px line are outside it. */
.account-table :deep(.table-wrapper .acell) {
  min-height: calc(var(--row-height) - 13px);
}
.account-table :deep(.acell--row) {
  flex-direction: row;
  align-items: center;
  justify-content: flex-start;
}
.account-table :deep(.acell--end) {
  flex-direction: row;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}
/* Figures (round 18, G3): a right-aligned column's cell content keeps to the cell's right edge, where its header's
   label ends. */
.account-table :deep(td.text-right .acell:not(.acell--row, .acell--end)) {
  align-items: flex-end;
}
.account-table :deep(td.text-right .acell--row) {
  justify-content: flex-end;
}
/* The platform and the type: a word in the body's second ink, no colour (round 17 #9). */
.acc-text {
  color: var(--ink-2);
  font-size: var(--font-size-body);
  line-height: var(--line-height-body);
}
/* The plan, the tier and the privacy: PlatformTypeBadge's small washes, one field a cell. */
.acc-badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.acc-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: var(--radius-sm, 4px);
  font-size: var(--fs-micro, 12px);
  font-weight: var(--fw-strong, 500);
  line-height: 16px;
}
.acc-badge.pt-plan--type {
  background: color-mix(in oklab, var(--pf, var(--plat-default)) 6%, transparent);
  color: var(--pf-ink, var(--plat-default-ink));
}

/* Last used: within the hour in the body ink, within the week the secondary, older (or never) the faint. */
.acc-age {
  color: var(--ink-2);
  font-size: var(--font-size-small);
  font-variant-numeric: tabular-nums;
}
.acc-age[data-age='fresh'] {
  color: var(--ink-1);
}
.acc-age[data-age='old'] {
  color: var(--ink-3);
}

/* Row buttons: 28px icon squares with a mouse; the touch and phone rules below make them 40px. The base comes first so
   those rules win (same specificity, later in the sheet). */
.acc-op {
  position: relative;
  display: inline-grid;
  width: 30px;
  height: 30px;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: var(--btn-radius, var(--r-ctl));
  background: transparent;
  color: var(--ink-3);
}
.acc-op::after {
  content: '';
  position: absolute;
  inset: -7px -1px;
}
@media (hover: hover) {
  .acc-op:hover {
    background: var(--surface-hover);
    color: var(--ink-1);
  }
}
.acc-op:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
/* The row's drawer button (review item 16): it lies over the name cell, takes no room and no clicks (the name's link
   and tip stay the mouse's), and when the keyboard reaches it, rings the name it opens. */
.acell--name {
  position: relative;
}
.acc-open {
  position: absolute;
  inset: 2px;
  padding: 0;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  pointer-events: none;
}
.acc-open:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 0;
}
/* The header's stuck line (observeHeadStuck): 1px at the table's top. */
.acc-stuck-sentinel {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  height: 1px;
  pointer-events: none;
}
/* While the page scrolls (the table fits its paper and never scrolls sideways) the body's frozen cells are plain cells:
   a sticky cell is a layer of its own for the compositor, three a row, re-layered every frame of the scroll. */
.accounts-layout.is-page-sticky :deep(tbody .sticky-col) {
  position: static;
}
/* The pencil at the prototype's 14px (7i-8). */
.acc-op--edit svg {
  width: 14px;
  height: 14px;
}
/* A check box in a label: on a touch screen the label is the 44px column's whole width and 44px high, the box itself
   keeping its size (mobile list plan). */
.acc-hit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
@media (pointer: coarse) {
  .account-table :deep(th.acol-select),
  .account-table :deep(td.acol-select) {
    padding: 0;
  }
  .acc-hit {
    width: 44px;
    height: 44px;
    cursor: pointer;
  }
  /* Edit and "⋯" at 40px, 8px apart. */
  .account-table :deep(.acell--end) {
    gap: 8px;
  }
  .acc-op {
    width: 40px;
    height: 40px;
  }
}
/* Notes: a note that fits two lines shows whole; a longer one shows its mark, the whole note in its float
   (TruncatedTextPopover reads the two-line budget from line-clamp-2). Nothing is clamped: what shows is whole (G4). */
.acc-capacity-label {
  margin-inline-end: 7px; /* capsule trailing padding and border */
}
.acc-notes {
  color: var(--ink-2);
  font-size: var(--fs-small);
  line-height: 18px;
  white-space: normal;
}
.acc-notes.line-clamp-2 {
  display: inline;
  overflow: visible;
  -webkit-line-clamp: none;
}
/* Numbers and dates: tabular digits, body size. */
.acc-num {
  font-size: var(--font-size-body);
  font-variant-numeric: tabular-nums;
}
/* Only "⋯" in the row (a phone, or touch below 1024px): the 44px frozen column holds it in its middle. */
.account-table.is-menu-only :deep(th.acol-actions),
.account-table.is-menu-only :deep(td.acol-actions) {
  padding: 0;
}
.account-table.is-menu-only :deep(.acell--more) {
  justify-content: center;
}
.account-table.is-menu-only :deep(th.acol-actions > div) {
  justify-content: center;
}
/* A phone (mobile list plan): the frozen name is the identity column's width, the other columns as wide as their
   content beside it (the table scrolls sideways); the frozen "⋯" sits in the middle of its 44px. */
@media (max-width: 767px) {
  .account-table :deep(th.acol-name) {
    width: var(--table-identity-width);
  }
  .account-table :deep(th.acol-actions),
  .account-table :deep(td.acol-actions) {
    padding: 0;
  }
  .account-table :deep(.acell--more) {
    justify-content: center;
  }
  .acc-op--phone {
    width: 40px;
    height: 40px;
  }
}
/* The account rate: a value in the body text with tabular digits (12.1), written whole. */
.acc-sched-switch {
  align-items: flex-start;
}
.acc-rate {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 4px;
  color: var(--color-text-primary);
  font-size: var(--font-size-body);
  font-variant-numeric: tabular-nums;
  line-height: var(--line-height-body);
}
/* Round 11 (reference two): a rate is a figure label — mono numerals; round 18 (owner decision 10b): in the body ink,
   no band colour. */
.acc-rate__v {
  font-family: var(--font-mono);
  white-space: nowrap;
}
.acc-check {
  width: 14px;
  height: 14px;
  margin: 0;
  border-radius: 3px;
  border-color: var(--color-line-control);
  background-color: var(--color-bg-control);
  color: theme('colors.primary.600');
  cursor: pointer;
}
.acc-check:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
</style>
