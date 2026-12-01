<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): "updated at", refresh, assign; the chosen filters as chips from 768px;
         the bulk bar (each action with the rows it applies to) in place of all that while subscriptions are ticked. -->
    <PageBar :stamp="barStamp" :bulk="bulkOn" @clear-bulk="clearSelection">
      <template v-if="!phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeBarChip" />
      </template>
      <template #actions>
        <UiButton icon-only icon="refresh" variant="ghost" :label="t('common.refresh')" :loading="loading" data-test="subscription-refresh" @click="loadSubscriptions" />
        <UiButton v-if="canAdjustBalance" variant="primary" icon="plus" class="btn--foldable" :label="t('admin.subscriptions.assignSubscription')" data-test="subscription-assign" @click="showAssignModal = true" />
      </template>
      <template v-if="bulkOn" #bulk>
        <UiBulkBar :count="selectedCount" data-test="subscription-bulk-actions" @clear="clearSelection">
          <div class="ld-bulk">
            <template v-for="(action, i) in permittedBulkActions" :key="action">
              <span v-if="i > 0 && action === 'revoke'" class="ld-bulk__sep" aria-hidden="true"></span>
              <button
                type="button"
                class="btn btn--ghost btn--sm"
                :class="{ 'ld-bulk__danger': action === 'revoke' }"
                :data-test="`bulk-${action}`"
                :disabled="loading || bulkTargets[action].length === 0"
                @click="openBulkAction(action)"
              >
                <Icon :name="BULK_ICON[action]" size="sm" />{{ t(`admin.subscriptionsDesk.bulk.${action}`) }}<span class="sv-bulk-n ld-num">{{ bulkTargets[action].length }}</span>
              </button>
            </template>
          </div>
        </UiBulkBar>
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the narrow toolbar; the user search on its own row, the filters scrolled sideways. -->
      <template v-if="phone" #filters>
        <!-- A phone (mobile list plan): the user search, "Filters" (a bottom sheet with the status, the group and the
             platform), the chosen ones as removable tags, the count and the tools. -->
        <TableToolbar compact filter-sheet :filter-count="phoneFilterCount" @clear-filters="clearSheetFilters">
          <template #search>
            <SubscriptionUserFilter
              v-model:keyword="filterUserKeyword"
              v-model:open="showFilterUserDropdown"
              :results="filterUserResults"
              :loading="filterUserLoading"
              :selected="selectedFilterUser"
              :placeholder="t('admin.usage.searchUserPlaceholder')"
              @update:keyword="debounceSearchFilterUsers"
              @select="selectFilterUser"
              @clear="clearFilterUser"
            />
          </template>
          <template #sheet>
            <label class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.subscriptions.columns.status') }}</span>
              <Select :model-value="filters.status" :options="statusOptions" :aria-label="t('admin.subscriptions.columns.status')" @update:model-value="setFilter('status', String($event ?? ''))" />
            </label>
            <label class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.subscriptions.columns.group') }}</span>
              <Select :model-value="filters.group_id" :options="groupOptions" :aria-label="t('admin.subscriptions.columns.group')" @update:model-value="setFilter('group_id', String($event ?? ''))" />
            </label>
            <label class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.subscriptionsDesk.platform') }}</span>
              <Select :model-value="filters.platform" :options="platformFilterOptions" :aria-label="t('admin.subscriptionsDesk.platform')" @update:model-value="setFilter('platform', String($event ?? ''))" />
            </label>
          </template>
          <template #tags>
            <UiChip v-for="chip in barChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeBarChip(chip.key)" />
          </template>
          <template #info>
            <span>{{ t('common.table.count', { n: pagination.total.toLocaleString() }) }}</span>
          </template>
          <template #actions>
            <button ref="columnButtonRef" type="button" class="table-toolbar__icon-btn table-toolbar__icon" :aria-label="t('admin.users.columnSettings')" aria-haspopup="dialog" :aria-expanded="showColumnDropdown ? 'true' : 'false'" data-test="subscription-columns" @click="showColumnDropdown = !showColumnDropdown">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 4.5v15m6-15v15m-10.875 0h15.75c.621 0 1.125-.504 1.125-1.125V5.625c0-.621-.504-1.125-1.125-1.125H4.125C3.504 4.5 3 5.004 3 5.625v12.75c0 .621.504 1.125 1.125 1.125z" /></svg>
            </button>
            <button type="button" class="table-toolbar__icon-btn table-toolbar__icon" :aria-label="t('admin.subscriptions.guide.showGuide')" data-test="subscription-guide" @click="showGuideModal = true">
              <Icon name="questionCircle" size="sm" />
            </button>
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <!-- From 768px the paper's first block: the user, the status, the group and the platform, the range, the tools. -->
        <ListToolRow v-if="!phone" search="" placeholder="" :range="pageRange" :sort-hint="sortHint">
          <template #search>
            <SubscriptionUserFilter
              v-model:keyword="filterUserKeyword"
              v-model:open="showFilterUserDropdown"
              :results="filterUserResults"
              :loading="filterUserLoading"
              :selected="selectedFilterUser"
              :placeholder="t('admin.usage.searchUserPlaceholder')"
              @update:keyword="debounceSearchFilterUsers"
              @select="selectFilterUser"
              @clear="clearFilterUser"
            />
          </template>
          <UiSegmented :model-value="filters.status" size="sm" class="seg--tone" :options="statusSegments" :aria-label="t('admin.subscriptions.columns.status')" data-test="subscription-status-filter" @update:model-value="setFilter('status', $event)" />
          <Select :model-value="filters.group_id" :options="groupOptions" :placeholder="t('admin.subscriptions.allGroups')" :aria-label="t('admin.subscriptions.columns.group')" size="sm" class="ld-select ld-select--wide" data-test="subscription-group-filter" @update:model-value="setFilter('group_id', String($event ?? ''))" />
          <Select :model-value="filters.platform" :options="platformFilterOptions" :placeholder="t('admin.subscriptions.allPlatforms')" :aria-label="t('admin.subscriptionsDesk.platform')" size="sm" class="ld-select" data-test="subscription-platform-filter" @update:model-value="setFilter('platform', String($event ?? ''))" />
          <template #tools>
            <button ref="columnButtonRef" type="button" class="ld-tool-icon" :aria-label="t('admin.users.columnSettings')" aria-haspopup="dialog" :aria-expanded="showColumnDropdown ? 'true' : 'false'" v-tip="t('admin.users.columnSettings')" data-test="subscription-columns" @click="showColumnDropdown = !showColumnDropdown">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 4.5v15m6-15v15m-10.875 0h15.75c.621 0 1.125-.504 1.125-1.125V5.625c0-.621-.504-1.125-1.125-1.125H4.125C3.504 4.5 3 5.004 3 5.625v12.75c0 .621.504 1.125 1.125 1.125z" /></svg>
            </button>
            <button type="button" class="ld-tool-icon" :aria-label="t('admin.subscriptions.guide.showGuide')" v-tip="t('admin.subscriptions.guide.showGuide')" data-test="subscription-guide" @click="showGuideModal = true">
              <Icon name="questionCircle" size="sm" />
            </button>
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
        <DataTable
          ref="dataTableRef"
          :scroll-label="t('admin.subscriptions.title')"
          :columns="columns"
          :data="subscriptions"
          :loading="loading"
          row-key="id"
          selectable
          clickable-rows
          :row-class="subscriptionRowClass"
          :sticky-actions-column="!phone"
          :selected-keys="selectedIds"
          :selection-label="getSubscriptionSelectionLabel"
          :server-side-sort="true"
          :sort="tableSort"
          @sort="handleSort"
          @row-click="onRowClick"
          @update:selected-keys="handleSelectedKeysUpdate"
        >
          <!-- The user as the column is set (email or username), then the other name and the id; the usage records
               link is a button of its own beside it (32px, 40px on touch). A phone keeps the frozen identity whole (the
               link is in the drawer there). -->
          <template #cell-user="{ row }">
            <div class="sv-user">
              <div v-if="!phone" class="ld-c sv-user__name">
                <span class="ld-c__p ld-c__p--strong" data-test="subscription-user-name">{{ subscriptionUserName(row) }}</span>
                <span class="ld-c__s">{{ userSecondLine(row) }}</span>
              </div>
              <TableIdentityCell v-else class="max-w-[200px]" :primary="subscriptionUserName(row)" data-test="subscription-user-name" />
              <RouterLink
                v-if="!phone"
                :to="{ path: '/admin/usage', query: { user_id: row.user_id } }"
                class="ld-op sv-user__link row-tool"
                :aria-label="`${t('admin.usage.title')} · ${subscriptionUserName(row)}`"
                v-tip="t('admin.usage.title')"
                data-test="subscription-user-link"
              ><Icon name="chartBar" size="sm" /></RouterLink>
            </div>
          </template>

          <template #cell-group="{ row }">
            <!-- Round 11: the name, then the platform in its colour and the rate in its band (mono figures). Two lines, not a
                 pill: these group names run long, and a pill would wrap inside itself and widen the column. -->
            <div v-if="row.group" class="ld-c sv-group">
              <span class="ld-c__p">{{ row.group.name }}</span>
              <span class="ld-c__s"><span class="sv-pf" :data-pf="row.group.platform">{{ platformName(row.group.platform) }}</span><span class="ld-sep">·</span><span class="ld-num sv-rate" :class="rateBandClass(row.group.rate_multiplier)">×{{ row.group.rate_multiplier }}</span></span>
            </div>
            <CellEmpty v-else />
          </template>

          <!-- One line per limited window: its name, the use against the limit, a thin bar; when it resets, in its tip.
               The bar alone carries how full the window is (round 11 D1): the figure beside it in the same hue said it twice. -->
          <template #cell-usage="{ row }">
            <div v-if="windows(row).length" class="sv-usage">
              <div v-for="window in windows(row)" :key="window.key" class="sv-win" v-tip="window.reset" tabindex="0">
                <span class="sv-win__k">{{ window.label }}</span>
                <span class="sv-win__v ld-num"><span data-test="sv-win-used">{{ money(window.used) }}</span><span class="ld-muted"> / {{ money(window.limit) }}</span></span>
                <span class="ld-meter sv-win__bar" aria-hidden="true"><i :class="window.tone ? `is-${window.tone}` : ''" :style="{ width: `${window.percent}%` }"></i></span>
              </div>
            </div>
            <span v-else class="ld-muted">{{ t('admin.subscriptions.unlimited') }}</span>
          </template>

          <template #cell-expires_at="{ value }">
            <div v-if="value" class="ld-c">
              <span class="ld-c__p ld-num" :class="{ 'ld-warn': expiringSoon(value) }">{{ formatListDateTime(value, { seconds: false }) }}</span>
              <span v-if="remaining(value)" class="ld-c__s">{{ remaining(value) }}</span>
            </div>
            <span v-else class="ld-muted">{{ t('admin.subscriptions.noExpiration') }}</span>
          </template>

          <template #cell-status="{ value }">
            <span class="ld-state" :class="{ 'is-quiet': value === 'active' }"><StatusDot :tone="value === 'active' ? 'ok' : value === 'expired' ? 'back' : 'off'" />{{ t(`admin.subscriptions.status.${value}`) }}</span>
          </template>

          <!-- From 768px: adjust (the row's edit) and "⋯"; a phone: "⋯" alone in the frozen 44px column. -->
          <template #cell-actions="{ row }">
            <div v-if="phone" class="ld-more">
              <button type="button" class="ld-more__btn" :class="{ 'is-open': rowMenu.row?.id === row.id }" :aria-label="`${t('common.more')} ${subscriptionUserName(row)}`" aria-haspopup="menu" data-test="row-more" @click.stop="openRowMenu(row, $event)">
                <Icon name="more" size="sm" />
              </button>
            </div>
            <div v-else class="ld-ops">
              <button v-if="canAdjustBalance && (row.status === 'active' || row.status === 'expired')" type="button" class="ld-op" :aria-label="`${t('admin.subscriptions.adjust')} ${subscriptionUserName(row)}`" v-tip="t('admin.subscriptions.adjust')" data-test="row-adjust" @click.stop="handleExtend(row)">
                <Icon name="calendar" size="sm" />
              </button>
              <button type="button" class="ld-op" :class="{ 'is-open': rowMenu.row?.id === row.id }" :aria-label="`${t('common.more')} ${subscriptionUserName(row)}`" aria-haspopup="menu" v-tip="t('common.more')" data-test="row-more" @click.stop="openRowMenu(row, $event)">
                <Icon name="more" size="sm" />
              </button>
            </div>
          </template>

          <template #empty>

            <p class="tbl-empty" data-test="table-empty">{{ t('admin.subscriptions.noSubscriptionsYet') }}</p>
          </template>
        </DataTable>
        </div>
        <Pagination v-if="paper.pageScroll.value && pagination.total > 0" class="ld-pager" :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>

      <template v-if="!paper.pageScroll.value && (pagination.total > 0 || loading)" #pagination>
        <Pagination :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </TablePageLayout>

    <!-- Column settings: the user column's name (email or username), then the columns that can be hidden. -->
    <UiPopover :open="showColumnDropdown" :anchor="columnButtonRef" placement="bottom-end" :aria-label="t('admin.users.columnSettings')" :min-width="220" @update:open="showColumnDropdown = $event">
      <div class="menu sv-cols" data-test="subscription-columns-panel">
        <p class="sv-cols__k">{{ t('admin.subscriptions.columns.user') }}</p>
        <button type="button" role="menuitemradio" class="menu__item" :class="{ 'is-checked': userColumnMode === 'email' }" :aria-checked="userColumnMode === 'email' ? 'true' : 'false'" @click="setUserColumnMode('email')">{{ t('admin.users.columns.email') }}</button>
        <button type="button" role="menuitemradio" class="menu__item" :class="{ 'is-checked': userColumnMode === 'username' }" :aria-checked="userColumnMode === 'username' ? 'true' : 'false'" @click="setUserColumnMode('username')">{{ t('admin.users.columns.username') }}</button>
        <div class="menu__sep" role="separator"></div>
        <label v-for="col in toggleableColumns" :key="col.key" class="menu__item sv-cols__check">
          <input type="checkbox" class="ld-check" :checked="isColumnVisible(col.key)" @change="toggleColumn(col.key)" />
          <span>{{ col.label }}</span>
        </label>
      </div>
    </UiPopover>

    <!-- A row's "⋯". -->
    <UiMenu :open="rowMenu.row !== null" :anchor="rowMenu.anchor" :items="rowMenuItems" :aria-label="t('common.more')" @update:open="!$event && closeRowMenu()" @select="runRowItem" />

    <SubscriptionDrawer
      v-model:open="drawer.open"
      v-model:tab="drawer.tab"
      :subscription="drawerRow"
      :ids="rowIds"
      :user-name="drawerRow ? subscriptionUserName(drawerRow) : ''"
      :can-adjust="canAdjustBalance"
      :can-revoke="canManage"
      @navigate="(id: number) => (drawer.id = id)"
      @reset-quota="handleResetQuota"
      @revoke="handleRevoke"
      @restore="handleRestore"
      @adjusted="loadSubscriptions"
    />

    <BulkSubscriptionActionDialog
      v-if="bulkAction !== null"
      :show="true"
      :action="bulkAction"
      :subscriptions="bulkSubscriptions"
      @close="bulkAction = null"
      @completed="handleBulkCompleted"
    />

    <!-- Assign: one user, or up to 100 at once; the group and the validity. -->
    <BaseDialog
      :show="showAssignModal"
      :title="t('admin.subscriptions.assignSubscription')"
      width="normal"
      :show-close-button="!submitting"
      :close-on-escape="!submitting"
      @close="closeAssignModal"
    >
      <form id="assign-subscription-form" class="fd space-y-4" @submit.prevent="handleAssignSubscription">
        <div class="fd-row">
          <label class="input-label">{{ t('admin.subscriptionsDesk.assign.mode') }}</label>
          <label class="sv-batch">
            <input v-model="batchAssignEnabled" type="checkbox" class="ld-check" :disabled="submitting" @change="resetAssignUsers" />
            <span>{{ t('admin.subscriptions.batchAssign.enable') }}</span>
            <UiHint v-if="batchAssignEnabled" :text="t('admin.subscriptions.batchAssign.hint')" />
          </label>
        </div>
        <div class="fd-row">
          <label class="input-label">{{ t('admin.subscriptions.form.user') }}</label>
          <div>
            <div class="relative" data-assign-user-search>
              <input
                v-model="userSearchKeyword"
                type="text"
                :disabled="submitting || (batchAssignEnabled && assignUsers.length >= 100)"
                class="input pr-8"
                :placeholder="t('admin.usage.searchUserPlaceholder')"
                @input="debounceSearchUsers"
                @focus="showUserDropdown = true"
              />
              <button v-if="selectedUser" type="button" class="sv-pick-x" :aria-label="t('common.clear')" @click="clearUserSelection">
                <Icon name="x" size="sm" :stroke-width="2" />
              </button>
              <div v-if="showUserDropdown && (userSearchResults.length > 0 || userSearchKeyword)" class="sv-pick" role="listbox">
                <div v-if="userSearchLoading" class="sv-pick__note">{{ t('common.loading') }}</div>
                <div v-else-if="userSearchResults.length === 0 && userSearchKeyword" class="sv-pick__note">{{ t('common.noOptionsFound') }}</div>
                <button
                  v-for="user in userSearchResults"
                  :key="user.id"
                  type="button"
                  role="option"
                  class="sv-pick__opt"
                  :disabled="submitting || (batchAssignEnabled && assignUsers.some((selected) => selected.id === user.id))"
                  @click="selectUser(user)"
                >
                  <span class="sv-pick__mail">{{ user.email }}</span>
                  <span class="ld-muted ld-num">#{{ user.id }}</span>
                </button>
              </div>
            </div>
            <div v-if="batchAssignEnabled && assignUsers.length > 0" class="sv-chosen" data-test="assign-users">
              <p class="sv-chosen__n">{{ t('admin.subscriptions.batchAssign.selected', { count: assignUsers.length }) }}</p>
              <ul class="sv-chosen__list">
                <li v-for="user in assignUsers" :key="user.id" class="sv-chosen__row">
                  <span class="sv-pick__mail">{{ user.email }} <span class="ld-muted ld-num">#{{ user.id }}</span></span>
                  <button
                    type="button"
                    class="ld-op"
                    :disabled="submitting"
                    :aria-label="t('admin.subscriptions.batchAssign.removeUser', { email: user.email })"
                    @click="assignUsers = assignUsers.filter((selected) => selected.id !== user.id)"
                  >
                    <Icon name="x" size="sm" />
                  </button>
                </li>
              </ul>
            </div>
          </div>
        </div>
        <div class="fd-row">
          <label class="input-label">
            {{ t('admin.subscriptions.form.group') }}
            <UiHint :text="t('admin.subscriptions.groupHint')" />
          </label>
          <Select
            v-model="assignForm.group_id"
            :disabled="submitting"
            :options="subscriptionGroupOptions"
            :placeholder="t('admin.subscriptions.selectGroup')"
            :aria-label="t('admin.subscriptions.form.group')"
          >
            <template #selected="{ option }">
              <GroupBadge
                v-if="option"
                :name="(option as unknown as GroupOption).label"
                :platform="(option as unknown as GroupOption).platform"
                :subscription-type="(option as unknown as GroupOption).subscriptionType"
                :rate-multiplier="(option as unknown as GroupOption).rate"
              />
              <span v-else class="ld-muted">{{ t('admin.subscriptions.selectGroup') }}</span>
            </template>
            <template #option="{ option, selected }">
              <GroupOptionItem
                :name="(option as unknown as GroupOption).label"
                :platform="(option as unknown as GroupOption).platform"
                :subscription-type="(option as unknown as GroupOption).subscriptionType"
                :rate-multiplier="(option as unknown as GroupOption).rate"
                :description="(option as unknown as GroupOption).description"
                :selected="selected"
              />
            </template>
          </Select>
        </div>
        <div class="fd-row">
          <label class="input-label" for="sv-assign-days">
            {{ t('admin.subscriptions.form.validityDays') }}
            <UiHint :text="t('admin.subscriptions.validityHint')" />
          </label>
          <input id="sv-assign-days" v-model.number="assignForm.validity_days" type="number" min="1" max="36500" step="1" :disabled="submitting" class="input sv-days" />
        </div>
        <div v-if="batchAssignResult" class="sv-result" role="status" data-test="batch-assign-result">
          <p>{{ t('admin.subscriptions.batchAssign.result', { success: batchAssignResult.success_count, failed: batchAssignResult.failed_count }) }}</p>
          <ul v-if="batchAssignResult.errors.length" class="sv-result__errs">
            <li v-for="(error, index) in batchAssignResult.errors" :key="index">{{ error }}</li>
          </ul>
          <p v-if="batchAssignResult.failed_count > 0" class="input-hint">{{ t('admin.subscriptions.batchAssign.retryHint') }}</p>
        </div>
      </form>
      <template #footer>
        <div class="flex justify-end gap-3">
          <UiButton variant="secondary" :disabled="submitting" :label="batchAssignResult ? t('common.close') : t('common.cancel')" @click="closeAssignModal" />
          <UiButton
            type="submit"
            form="assign-subscription-form"
            variant="primary"
            :loading="submitting"
            :disabled="batchAssignEnabled && assignUsers.length === 0"
            :label="submitting ? t('admin.subscriptions.assigning') : t('admin.subscriptions.assign')"
          />
        </div>
      </template>
    </BaseDialog>

    <!-- Adjust: whose subscription, when it expires now, then the days to add or take off. -->
    <BaseDialog :show="showExtendModal" :title="t('admin.subscriptions.adjustSubscription')" width="narrow" @close="closeExtendModal">
      <form v-if="extendingSubscription" id="extend-subscription-form" class="space-y-4" @submit.prevent="handleExtendSubscription">
        <dl class="dkv" style="--dkv-cols: 2">
          <div class="sv-span">
            <dt>{{ t('admin.subscriptions.adjustingFor') }}</dt>
            <dd class="sv-pick__mail">{{ extendingSubscription.user?.email }}</dd>
          </div>
          <div>
            <dt>{{ t('admin.subscriptions.currentExpiration') }}</dt>
            <dd class="ld-num">{{ extendingSubscription.expires_at ? formatDateTimeToMinute(extendingSubscription.expires_at) : t('admin.subscriptions.noExpiration') }}</dd>
          </div>
          <div>
            <dt>{{ t('admin.subscriptions.remainingDays') }}</dt>
            <dd class="ld-num">{{ extendingSubscription.expires_at ? (daysLeft(extendingSubscription.expires_at) ?? 0) : '—' }}</dd>
          </div>
        </dl>
        <div>
          <label class="input-label" for="sv-adjust-days">
            {{ t('admin.subscriptions.form.adjustDays') }}
            <UiHint :text="t('admin.subscriptions.adjustHint')" />
          </label>
          <input id="sv-adjust-days" v-model.number="extendForm.days" type="number" required step="1" min="-36500" max="36500" class="input sv-days" :placeholder="t('admin.subscriptions.adjustDaysPlaceholder')" />
        </div>
      </form>
      <template #footer>
        <div v-if="extendingSubscription" class="flex justify-end gap-3">
          <UiButton variant="secondary" :label="t('common.cancel')" @click="closeExtendModal" />
          <UiButton type="submit" form="extend-subscription-form" variant="primary" :loading="submitting" :label="submitting ? t('admin.subscriptions.adjusting') : t('admin.subscriptions.adjust')" />
        </div>
      </template>
    </BaseDialog>

    <ConfirmDialog
      :show="showRevokeDialog"
      :title="t('admin.subscriptions.revokeSubscription')"
      :message="t('admin.subscriptions.revokeConfirm', { user: revokingSubscription?.user?.email })"
      :confirm-text="t('admin.subscriptions.revoke')"
      :cancel-text="t('common.cancel')"
      :danger="true"
      @confirm="confirmRevoke"
      @cancel="showRevokeDialog = false"
    />
    <ConfirmDialog
      :show="showRestoreDialog"
      :title="t('admin.subscriptions.restoreSubscription')"
      :message="t('admin.subscriptions.restoreConfirm', { user: restoringSubscription?.user?.email })"
      :confirm-text="t('admin.subscriptions.restore')"
      :cancel-text="t('common.cancel')"
      @confirm="confirmRestore"
      @cancel="showRestoreDialog = false"
    />
    <ConfirmDialog
      :show="showResetQuotaConfirm"
      :title="t('admin.subscriptions.resetQuotaTitle')"
      :message="t('admin.subscriptions.resetQuotaConfirm', { user: resettingSubscription?.user?.email })"
      :confirm-text="t('admin.subscriptions.resetQuota')"
      :cancel-text="t('common.cancel')"
      @confirm="confirmResetQuota"
      @cancel="showResetQuotaConfirm = false"
    />

    <!-- The guide: the three steps, the row actions and what each does, the closing tip. -->
    <BaseDialog :show="showGuideModal" :title="t('admin.subscriptions.guide.title')" width="wide" @close="showGuideModal = false">
      <div class="sv-guide" data-test="subscription-guide-dialog">
        <p class="sv-guide__lead">{{ t('admin.subscriptions.guide.subtitle') }}</p>
        <section class="sv-guide__step">
          <h3 class="sv-guide__h"><span class="sv-guide__n ld-num">1</span>{{ t('admin.subscriptions.guide.step1.title') }}</h3>
          <ol class="sv-guide__list">
            <li>{{ t('admin.subscriptions.guide.step1.line1') }}</li>
            <li>{{ t('admin.subscriptions.guide.step1.line2') }}</li>
            <li>{{ t('admin.subscriptions.guide.step1.line3') }}</li>
          </ol>
          <RouterLink to="/admin/groups" class="sv-guide__link" @click="showGuideModal = false">
            {{ t('admin.subscriptions.guide.step1.link') }}<Icon name="arrowRight" size="xs" />
          </RouterLink>
        </section>
        <section class="sv-guide__step">
          <h3 class="sv-guide__h"><span class="sv-guide__n ld-num">2</span>{{ t('admin.subscriptions.guide.step2.title') }}</h3>
          <ol class="sv-guide__list">
            <li>{{ t('admin.subscriptions.guide.step2.line1') }}</li>
            <li>{{ t('admin.subscriptions.guide.step2.line2') }}</li>
            <li>{{ t('admin.subscriptions.guide.step2.line3') }}</li>
          </ol>
        </section>
        <section class="sv-guide__step">
          <h3 class="sv-guide__h"><span class="sv-guide__n ld-num">3</span>{{ t('admin.subscriptions.guide.step3.title') }}</h3>
          <dl class="ld-kv sv-guide__kv">
            <template v-for="(row, i) in guideActionRows" :key="i">
              <dt>{{ row.action }}</dt>
              <dd>{{ row.desc }}</dd>
            </template>
          </dl>
        </section>
        <p class="sv-guide__tip">{{ t('admin.subscriptions.guide.tip') }}</p>
      </div>
      <template #footer>
        <div class="flex justify-end">
          <UiButton variant="secondary" :label="t('common.close')" @click="showGuideModal = false" />
        </div>
      </template>
    </BaseDialog>
  </AppLayout>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { adminAPI } from '@/api/admin'
import type { AdminUser, UserSubscription, Group, GroupPlatform, SubscriptionType } from '@/types'
import type { SimpleUser } from '@/api/admin/usage'
import type { SubscriptionBulkAction, SubscriptionBulkActionResult, BulkAssignSubscriptionResult } from '@/api/admin/subscriptions'
import { useTableSelection } from '@/composables/useTableSelection'
import BulkSubscriptionActionDialog from '@/components/admin/subscription/BulkSubscriptionActionDialog.vue'
import SubscriptionUserFilter from '@/components/admin/subscription/SubscriptionUserFilter.vue'
import SubscriptionDrawer, { type SubscriptionDrawerTab } from '@/components/admin/subscription/drawer/SubscriptionDrawer.vue'
import { subscriptionWindows } from '@/components/admin/subscription/subscriptionWindows'
import { adjustBlock } from '@/components/admin/subscription/subscriptionAdjust'
import AccountBarChips, { type BarChip } from '@/components/desk/AccountBarChips.vue'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import { usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import '@/components/desk/list/formDialog.css'
import '@/components/admin/rowTools.css'
import UiHint from '@/components/ui/UiHint.vue'
import type { Column } from '@/components/common/types'
import type { IconName, MenuItem } from '@/components/ui/types'
import { formatDateTimeToMinute, formatListDateTime } from '@/utils/format'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import { stampTime } from '@/components/layout/shellBar'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import Select from '@/components/common/Select.vue'
import GroupBadge from '@/components/common/GroupBadge.vue'
import GroupOptionItem from '@/components/common/GroupOptionItem.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiBulkBar from '@/components/ui/UiBulkBar.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { categoryTone } from '@/utils/categoryTone'
import UiChip from '@/components/ui/UiChip.vue'
import Icon from '@/components/icons/Icon.vue'
import TableIdentityCell from '@/components/common/TableIdentityCell.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import { useTableViewport } from '@/composables/useTableViewport'
import { vTip } from '@/utils/tip'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { GROUP_PLATFORM_OPTIONS } from '@/constants/platforms'
import { rateBandClass } from '@/utils/rateTier'

const { t } = useI18n()
const { phone, desktop } = useTableViewport()
const { windows, remaining, daysLeft, expiringSoon, money } = subscriptionWindows(t)
const appStore = useAppStore()
const { canManage, has } = useAdminPermission('subscriptions')
// 发放、延期、重置额度和恢复订阅需要“加减余额”权限；撤销只需管理权限
const canAdjustBalance = computed(() => canManage.value && has('users.balance_adjust'))

interface GroupOption {
  value: number
  label: string
  description: string | null
  platform: GroupPlatform
  subscriptionType: SubscriptionType
  rate: number
}

// Guide modal state
const showGuideModal = ref(false)

const guideActionRows = computed(() => [
  { action: t('admin.subscriptions.guide.actions.adjust'), desc: t('admin.subscriptions.guide.actions.adjustDesc') },
  { action: t('admin.subscriptions.guide.actions.resetQuota'), desc: t('admin.subscriptions.guide.actions.resetQuotaDesc') },
  { action: t('admin.subscriptions.guide.actions.revoke'), desc: t('admin.subscriptions.guide.actions.revokeDesc') }
])

// User column display mode: 'email' or 'username'
const userColumnMode = ref<'email' | 'username'>('email')
const USER_COLUMN_MODE_KEY = 'subscription-user-column-mode'

const loadUserColumnMode = () => {
  try {
    const saved = localStorage.getItem(USER_COLUMN_MODE_KEY)
    if (saved === 'email' || saved === 'username') {
      userColumnMode.value = saved
    }
  } catch (e) {
    console.error('Failed to load user column mode:', e)
  }
}

const saveUserColumnMode = () => {
  try {
    localStorage.setItem(USER_COLUMN_MODE_KEY, userColumnMode.value)
  } catch (e) {
    console.error('Failed to save user column mode:', e)
  }
}

/** The user column's text: the email or the username (as the column is set), else "User #id". */
const subscriptionUserName = (row: UserSubscription) =>
  (userColumnMode.value === 'email' ? row.user?.email : row.user?.username) || t('admin.redeem.userPrefix', { id: row.user_id })

const setUserColumnMode = (mode: 'email' | 'username') => {
  userColumnMode.value = mode
  saveUserColumnMode()
}

// All available columns
const allColumns = computed<Column[]>(() => [
  {
    key: 'user',
    label: userColumnMode.value === 'email'
      ? t('admin.subscriptions.columns.user')
      : t('admin.users.columns.username'),
    sortable: false,
    flex: true
  },
  { key: 'group', label: t('admin.subscriptions.columns.group'), sortable: false },
  { key: 'usage', label: t('admin.subscriptions.columns.usage'), sortable: false },
  { key: 'expires_at', label: t('admin.subscriptions.columns.expires'), sortable: true },
  { key: 'status', label: t('admin.subscriptions.columns.status'), sortable: true },
  { key: 'actions', label: t('admin.subscriptions.columns.actions'), sortable: false }
])

// Columns that can be toggled (exclude user and actions which are always visible)
const toggleableColumns = computed(() =>
  allColumns.value.filter(col => col.key !== 'user' && col.key !== 'actions')
)

// Hidden columns set
const hiddenColumns = reactive<Set<string>>(new Set())

// Default hidden columns
const DEFAULT_HIDDEN_COLUMNS: string[] = []

// localStorage key
const HIDDEN_COLUMNS_KEY = 'subscription-hidden-columns'

// Load saved column settings
const loadSavedColumns = () => {
  try {
    const saved = localStorage.getItem(HIDDEN_COLUMNS_KEY)
    if (saved) {
      const parsed = JSON.parse(saved) as string[]
      parsed.forEach(key => hiddenColumns.add(key))
    } else {
      DEFAULT_HIDDEN_COLUMNS.forEach(key => hiddenColumns.add(key))
    }
  } catch (e) {
    console.error('Failed to load saved columns:', e)
    DEFAULT_HIDDEN_COLUMNS.forEach(key => hiddenColumns.add(key))
  }
}

// Save column settings to localStorage
const saveColumnsToStorage = () => {
  try {
    localStorage.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify([...hiddenColumns]))
  } catch (e) {
    console.error('Failed to save columns:', e)
  }
}

// Toggle column visibility
const toggleColumn = (key: string) => {
  if (hiddenColumns.has(key)) {
    hiddenColumns.delete(key)
  } else {
    hiddenColumns.add(key)
  }
  saveColumnsToStorage()
}

// Check if column is visible
const isColumnVisible = (key: string) => !hiddenColumns.has(key)

// Filtered columns for display
const columns = computed<Column[]>(() =>
  allColumns.value.filter(col =>
    col.key === 'user' || col.key === 'actions' || !hiddenColumns.has(col.key)
  )
)

// Column settings (a popover from the tool row's columns button)
const showColumnDropdown = ref(false)
const columnButtonRef = ref<HTMLElement | null>(null)

// Filter options
const statusOptions = computed(() => [
  { value: '', label: t('admin.subscriptions.allStatus') },
  { value: 'active', label: t('admin.subscriptions.status.active') },
  { value: 'expired', label: t('admin.subscriptions.status.expired') },
  { value: 'revoked', label: t('admin.subscriptions.status.revoked') }
])

const subscriptions = ref<UserSubscription[]>([])
const groups = ref<Group[]>([])
const loading = ref(false)
let abortController: AbortController | null = null

const { selectedIds, selectedCount, setSelectedIds, clear: clearSelection, removeMany: removeSelectedIds } =
  useTableSelection<UserSubscription>({ rows: subscriptions, getId: (subscription) => subscription.id })
const bulkActions: SubscriptionBulkAction[] = ['extend', 'reset_quota', 'revoke', 'restore']
const permittedBulkActions = computed(() =>
  bulkActions.filter((action) => (action === 'revoke' ? canManage.value : canAdjustBalance.value))
)
const bulkAction = ref<SubscriptionBulkAction | null>(null)
const bulkSubscriptions = ref<UserSubscription[]>([])
const bulkTargets = computed(() => {
  const selected = subscriptions.value.filter((subscription) => selectedIds.value.includes(subscription.id))
  return {
    extend: selected.filter((subscription) => ['active', 'expired'].includes(subscription.status)),
    reset_quota: selected.filter((subscription) => subscription.status === 'active'),
    revoke: selected.filter((subscription) => subscription.status === 'active'),
    restore: selected.filter((subscription) => subscription.status === 'revoked')
  }
})
const getSubscriptionSelectionLabel = (subscription: UserSubscription) =>
  t('admin.subscriptions.bulk.selectSubscription', { id: subscription.id })
const handleSelectedKeysUpdate = (keys: Array<string | number>) => {
  const visibleIds = new Set(subscriptions.value.map((subscription) => subscription.id))
  setSelectedIds(keys.filter((key): key is number => typeof key === 'number' && visibleIds.has(key)))
}
const openBulkAction = (action: SubscriptionBulkAction) => {
  if (loading.value || bulkTargets.value[action].length === 0) return
  bulkSubscriptions.value = [...bulkTargets.value[action]]
  bulkAction.value = action
}
const handleBulkCompleted = async (result: SubscriptionBulkActionResult) => {
  removeSelectedIds(result.results.filter((item) => item.success).map((item) => item.subscription_id))
  await loadSubscriptions()
}

// Toolbar user filter (fuzzy search -> select user_id)
const filterUserKeyword = ref('')
const filterUserResults = ref<SimpleUser[]>([])
const filterUserLoading = ref(false)
const showFilterUserDropdown = ref(false)
const selectedFilterUser = ref<SimpleUser | null>(null)
let filterUserSearchTimeout: ReturnType<typeof setTimeout> | null = null

// User search state
const userSearchKeyword = ref('')
const userSearchResults = ref<AdminUser[]>([])
const userSearchLoading = ref(false)
const showUserDropdown = ref(false)
const selectedUser = ref<AdminUser | null>(null)
const batchAssignEnabled = ref(false)
const assignUsers = ref<AdminUser[]>([])
const batchAssignResult = ref<BulkAssignSubscriptionResult | null>(null)
let userSearchTimeout: ReturnType<typeof setTimeout> | null = null

const filters = reactive({
  status: 'active',
  group_id: '',
  platform: '',
  user_id: null as number | null
})

// Sorting state
const sortState = reactive({
  sort_by: 'created_at',
  sort_order: 'desc' as 'asc' | 'desc'
})
// The table's arrows follow the sort the list is requested with, also while its column is hidden.
const tableSort = computed(() => ({ key: sortState.sort_by, order: sortState.sort_order }))

const pagination = reactive({
  page: 1,
  page_size: getPersistedPageSize(),
  total: 0,
  pages: 0
})

const showAssignModal = ref(false)
const showExtendModal = ref(false)
const showRevokeDialog = ref(false)
const showRestoreDialog = ref(false)
const showResetQuotaConfirm = ref(false)
const submitting = ref(false)
const resettingSubscription = ref<UserSubscription | null>(null)
const resettingQuota = ref(false)
const extendingSubscription = ref<UserSubscription | null>(null)
const revokingSubscription = ref<UserSubscription | null>(null)
const restoringSubscription = ref<UserSubscription | null>(null)

const assignForm = reactive({
  user_id: null as number | null,
  group_id: null as number | null,
  validity_days: 30
})

const extendForm = reactive({
  days: 30
})

// Group options for filter (all groups)
const groupOptions = computed(() => [
  { value: '', label: t('admin.subscriptions.allGroups') },
  ...groups.value.map((g) => ({ value: g.id.toString(), label: g.name }))
])

const platformFilterOptions = computed(() => [
  { value: '', label: t('admin.subscriptions.allPlatforms') },
  ...GROUP_PLATFORM_OPTIONS
])
const platformName = (platform: string) => GROUP_PLATFORM_OPTIONS.find((option) => option.value === platform)?.label ?? platform

// Group options for assign (only subscription type groups)
const subscriptionGroupOptions = computed(() =>
  groups.value
    .filter((g) => g.subscription_type === 'subscription' && g.status === 'active')
    .map((g) => ({
      value: g.id,
      label: g.name,
      description: g.description,
      platform: g.platform,
      subscriptionType: g.subscription_type,
      rate: g.rate_multiplier
    }))
)

const applyFilters = () => {
  clearSelection()
  pagination.page = 1
  scrollToList()
  loadSubscriptions()
}

const loadSubscriptions = async () => {
  if (abortController) {
    abortController.abort()
  }
  const requestController = new AbortController()
  abortController = requestController
  const { signal } = requestController

  loading.value = true
  try {
    const response = await adminAPI.subscriptions.list(
      pagination.page,
      pagination.page_size,
      {
        status: (filters.status as any) || undefined,
        group_id: filters.group_id ? parseInt(filters.group_id) : undefined,
        platform: filters.platform || undefined,
        user_id: filters.user_id || undefined,
        sort_by: sortState.sort_by,
        sort_order: sortState.sort_order
      },
      {
        signal
      }
    )
    if (signal.aborted || abortController !== requestController) return
    subscriptions.value = response.items
    syncedAt.value = Date.now()
    const visibleIds = new Set(response.items.map((subscription) => subscription.id))
    setSelectedIds(selectedIds.value.filter((id) => visibleIds.has(id)))
    pagination.total = response.total
    pagination.pages = response.pages
  } catch (error: any) {
    if (signal.aborted || error?.name === 'AbortError' || error?.code === 'ERR_CANCELED') {
      return
    }
    appStore.showError(t('admin.subscriptions.failedToLoad'))
    console.error('Error loading subscriptions:', error)
  } finally {
    if (abortController === requestController) {
      loading.value = false
      abortController = null
    }
  }
}

const loadGroups = async () => {
  try {
    groups.value = await adminAPI.groups.getAll()
  } catch (error) {
    console.error('Error loading groups:', error)
  }
}

// Toolbar user filter search with debounce
const debounceSearchFilterUsers = () => {
  if (filterUserSearchTimeout) {
    clearTimeout(filterUserSearchTimeout)
  }
  filterUserSearchTimeout = setTimeout(searchFilterUsers, 300)
}

const searchFilterUsers = async () => {
  const keyword = filterUserKeyword.value.trim()

  // Clear active user filter if user modified the search keyword
  if (selectedFilterUser.value && keyword !== selectedFilterUser.value.email) {
    selectedFilterUser.value = null
    filters.user_id = null
    applyFilters()
  }

  if (!keyword) {
    filterUserResults.value = []
    return
  }

  filterUserLoading.value = true
  try {
    filterUserResults.value = await adminAPI.usage.searchUsers(keyword)
  } catch (error) {
    console.error('Failed to search users:', error)
    filterUserResults.value = []
  } finally {
    filterUserLoading.value = false
  }
}

const selectFilterUser = (user: SimpleUser) => {
  selectedFilterUser.value = user
  filterUserKeyword.value = user.email
  showFilterUserDropdown.value = false
  filters.user_id = user.id
  applyFilters()
}

const clearFilterUser = () => {
  selectedFilterUser.value = null
  filterUserKeyword.value = ''
  filterUserResults.value = []
  showFilterUserDropdown.value = false
  filters.user_id = null
  applyFilters()
}

// User search with debounce
const debounceSearchUsers = () => {
  // Invalidate the assignment target before the debounced search runs.
  if (selectedUser.value && userSearchKeyword.value.trim() !== selectedUser.value.email) {
    selectedUser.value = null
    assignForm.user_id = null
  }
  if (userSearchTimeout) {
    clearTimeout(userSearchTimeout)
  }
  userSearchTimeout = setTimeout(searchUsers, 300)
}

const searchUsers = async () => {
  const keyword = userSearchKeyword.value.trim()

  if (!keyword) {
    userSearchResults.value = []
    return
  }

  userSearchLoading.value = true
  try {
    const result = await adminAPI.users.list(1, 30, {
      search: keyword, sort_by: 'email', sort_order: 'asc'
    })
    userSearchResults.value = result.items
  } catch (error) {
    console.error('Failed to search users:', error)
    userSearchResults.value = []
  } finally {
    userSearchLoading.value = false
  }
}

const selectUser = (user: AdminUser) => {
  if (submitting.value) return
  if (batchAssignEnabled.value) {
    if (assignUsers.value.length < 100 && !assignUsers.value.some((selected) => selected.id === user.id)) {
      assignUsers.value = [...assignUsers.value, user]
    }
    userSearchKeyword.value = ''
    userSearchResults.value = []
    showUserDropdown.value = false
    return
  }
  selectedUser.value = user
  userSearchKeyword.value = user.email
  showUserDropdown.value = false
  assignForm.user_id = user.id
}

const clearUserSelection = () => {
  selectedUser.value = null
  userSearchKeyword.value = ''
  userSearchResults.value = []
  assignForm.user_id = null
}

const resetAssignUsers = () => {
  clearUserSelection()
  assignUsers.value = []
  batchAssignResult.value = null
}

const handlePageChange = (page: number) => {
  clearSelection()
  pagination.page = page
  scrollToList()
  loadSubscriptions()
}

const handlePageSizeChange = (pageSize: number) => {
  clearSelection()
  pagination.page_size = pageSize
  pagination.page = 1
  loadSubscriptions()
}

const handleSort = (key: string, order: 'asc' | 'desc') => {
  clearSelection()
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  loadSubscriptions()
}

const closeAssignModal = () => {
  if (submitting.value) return
  showAssignModal.value = false
  batchAssignEnabled.value = false
  assignUsers.value = []
  batchAssignResult.value = null
  assignForm.user_id = null
  assignForm.group_id = null
  assignForm.validity_days = 30
  // Clear user search state
  selectedUser.value = null
  userSearchKeyword.value = ''
  userSearchResults.value = []
  showUserDropdown.value = false
}

const handleAssignSubscription = async () => {
  if (submitting.value) return
  if (batchAssignEnabled.value ? assignUsers.value.length === 0 : !assignForm.user_id) {
    appStore.showError(t('admin.subscriptions.pleaseSelectUser'))
    return
  }
  if (!assignForm.group_id) {
    appStore.showError(t('admin.subscriptions.pleaseSelectGroup'))
    return
  }
  if (!Number.isInteger(assignForm.validity_days) || assignForm.validity_days < 1 || assignForm.validity_days > 36500) {
    appStore.showError(t('admin.subscriptions.validityDaysRequired'))
    return
  }

  submitting.value = true
  try {
    if (batchAssignEnabled.value) {
      batchAssignResult.value = await adminAPI.subscriptions.bulkAssign({
        user_ids: assignUsers.value.map((user) => user.id),
        group_id: assignForm.group_id,
        validity_days: assignForm.validity_days
      })
      const result = batchAssignResult.value
      const successIds = new Set(result.subscriptions.map((subscription) => subscription.user_id))
      assignUsers.value = assignUsers.value.filter((user) => !successIds.has(user.id))
      if (result.success_count > 0) {
        appStore.showSuccess(t('admin.subscriptions.batchAssign.result', { success: result.success_count, failed: result.failed_count }))
        await loadSubscriptions()
      }
      return
    }
    await adminAPI.subscriptions.assign({
      user_id: assignForm.user_id!,
      group_id: assignForm.group_id,
      validity_days: assignForm.validity_days
    })
    appStore.showSuccess(t('admin.subscriptions.subscriptionAssigned'))
    submitting.value = false
    closeAssignModal()
    loadSubscriptions()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.subscriptions.failedToAssign'))
    console.error('Error assigning subscription:', error)
  } finally {
    submitting.value = false
  }
}

const handleExtend = (subscription: UserSubscription) => {
  extendingSubscription.value = subscription
  extendForm.days = 30
  showExtendModal.value = true
}

const closeExtendModal = () => {
  showExtendModal.value = false
  extendingSubscription.value = null
}

const handleExtendSubscription = async () => {
  if (!extendingSubscription.value) return

  // The server's own refusals, reckoned as it does (an expired subscription counts from now, and only extends).
  const block = adjustBlock(extendingSubscription.value.expires_at, extendForm.days)
  if (block) {
    appStore.showError(t(block === 'shortenExpired' ? 'admin.subscriptionsDesk.drawer.cannotShortenExpired' : 'admin.subscriptions.adjustWouldExpire'))
    return
  }

  submitting.value = true
  try {
    await adminAPI.subscriptions.extend(extendingSubscription.value.id, {
      days: extendForm.days
    })
    appStore.showSuccess(t('admin.subscriptions.subscriptionAdjusted'))
    closeExtendModal()
    loadSubscriptions()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.subscriptions.failedToAdjust'))
    console.error('Error adjusting subscription:', error)
  } finally {
    submitting.value = false
  }
}

const handleRevoke = (subscription: UserSubscription) => {
  revokingSubscription.value = subscription
  showRevokeDialog.value = true
}

const confirmRevoke = async () => {
  if (!revokingSubscription.value) return

  try {
    await adminAPI.subscriptions.revoke(revokingSubscription.value.id)
    appStore.showSuccess(t('admin.subscriptions.subscriptionRevoked'))
    showRevokeDialog.value = false
    revokingSubscription.value = null
    loadSubscriptions()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.subscriptions.failedToRevoke'))
    console.error('Error revoking subscription:', error)
  }
}

const handleRestore = (subscription: UserSubscription) => {
  restoringSubscription.value = subscription
  showRestoreDialog.value = true
}

const confirmRestore = async () => {
  if (!restoringSubscription.value) return

  try {
    await adminAPI.subscriptions.restore(restoringSubscription.value.id)
    appStore.showSuccess(t('admin.subscriptions.subscriptionRestored'))
    showRestoreDialog.value = false
    restoringSubscription.value = null
    loadSubscriptions()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.subscriptions.failedToRestore'))
    console.error('Error restoring subscription:', error)
  }
}

const handleResetQuota = (subscription: UserSubscription) => {
  resettingSubscription.value = subscription
  showResetQuotaConfirm.value = true
}

const confirmResetQuota = async () => {
  if (!resettingSubscription.value) return
  if (resettingQuota.value) return
  resettingQuota.value = true
  try {
    await adminAPI.subscriptions.resetQuota(resettingSubscription.value.id, { daily: true, weekly: true, monthly: true })
    appStore.showSuccess(t('admin.subscriptions.quotaResetSuccess'))
    showResetQuotaConfirm.value = false
    resettingSubscription.value = null
    await loadSubscriptions()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.subscriptions.failedToResetQuota'))
    console.error('Error resetting quota:', error)
  } finally {
    resettingQuota.value = false
  }
}

// ---- The floating bar: "updated at" (each list read), the chosen filters as chips, the bulk bar ----
const syncedAt = ref<number | null>(null)
const barStamp = computed(() => (syncedAt.value === null ? null : stampTime(new Date(syncedAt.value))))
const bulkOn = computed(() => selectedCount.value > 0 && permittedBulkActions.value.length > 0)
const BULK_ICON: Record<SubscriptionBulkAction, IconName> = { extend: 'calendar', reset_quota: 'refresh', revoke: 'ban', restore: 'refresh' }
const optionLabel = (options: { value: string; label: string }[], value: string) => options.find((option) => option.value === value)?.label ?? value
type FilterKey = 'status' | 'group_id' | 'platform'
const barChips = computed<BarChip[]>(() => {
  const chips: BarChip[] = []
  if (filters.status) chips.push({ key: 'status', label: t('admin.subscriptions.columns.status'), value: optionLabel(statusOptions.value, filters.status) })
  if (filters.group_id) chips.push({ key: 'group_id', label: t('admin.subscriptions.columns.group'), value: optionLabel(groupOptions.value, filters.group_id) })
  if (filters.platform) chips.push({ key: 'platform', label: t('admin.subscriptionsDesk.platform'), value: optionLabel(platformFilterOptions.value, filters.platform) })
  if (selectedFilterUser.value) chips.push({ key: 'user', label: t('admin.subscriptions.columns.user'), value: selectedFilterUser.value.email })
  return chips
})
/** The phone's "Filters" count: the sheet's own filters that are set (the user search has its own field). */
const phoneFilterCount = computed(() => [filters.status, filters.group_id, filters.platform].filter(Boolean).length)
const clearSheetFilters = () => {
  filters.status = ''
  filters.group_id = ''
  filters.platform = ''
  applyFilters()
}
const removeBarChip = (key: string) => {
  if (key === 'user') clearFilterUser()
  else setFilter(key as FilterKey, '')
}
const setFilter = (key: FilterKey, value: string) => {
  if (filters[key] === value) return
  filters[key] = value
  applyFilters()
}
const statusSegments = computed(() => statusOptions.value.map((option) => ({ value: option.value, label: option.value ? option.label : t('admin.proxiesDesk.all'), tone: categoryTone('recordState', option.value) })))
/** The user's second line: the other name (when it differs) and the id. */
const userSecondLine = (row: UserSubscription) => {
  const other = userColumnMode.value === 'email' ? row.user?.username : row.user?.email
  return [other && other !== subscriptionUserName(row) ? other : '', `#${row.user_id}`].filter(Boolean).join(' · ')
}
/** The page's rows on the tool row: "21–40 / 128". */
const pageRange = computed(() => {
  const count = subscriptions.value.length
  const from = count ? (pagination.page - 1) * pagination.page_size + 1 : 0
  return { from, to: count ? from + count - 1 : 0, total: pagination.total }
})
/** The sort while no shown column carries it; the page's own order (newest first) needs no word. */
const sortHint = computed(() => {
  if (sortState.sort_by === 'created_at' && sortState.sort_order === 'desc') return null
  if (columns.value.some((column) => column.key === sortState.sort_by)) return null
  const column = allColumns.value.find((item) => item.key === sortState.sort_by)
  return { label: column?.label ?? sortState.sort_by, order: sortState.sort_order }
})

// ---- The paper: from 1024px the page scrolls and the header sticks under the bar while the table fits ----
const tableAreaRef = ref<HTMLElement | null>(null)
const dataTableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => dataTableRef.value?.tableWrapperEl ?? null, desktop })
const scrollToList = () => paper.scrollToList(() => dataTableRef.value?.scrollToTop?.())

// ---- The drawer: a row opens it, the row stays marked ----
const drawer = reactive<{ open: boolean; id: number | null; tab: SubscriptionDrawerTab }>({ open: false, id: null, tab: 'overview' })
const drawerRow = computed(() => (drawer.id === null ? null : subscriptions.value.find((row) => row.id === drawer.id) ?? null))
const rowIds = computed(() => subscriptions.value.map((row) => row.id))
watch(drawerRow, (row) => {
  if (!row && drawer.open) drawer.open = false
})
let rowClickOnControl = false
const noteRowClickTarget = (event: MouseEvent) => {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [data-stop]')
}
const onRowClick = (row: UserSubscription) => {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  drawer.id = row.id
  drawer.tab = 'overview'
  drawer.open = true
}
const subscriptionRowClass = (row: UserSubscription) => ({ 'is-active': drawer.open && drawer.id === row.id })

// ---- A row's "⋯": adjust (a phone's first item), reset quota, revoke or restore (the usage records: the user cell's link) ----
// `picked` is the row the menu was opened for: the pick (reported before the close) acts on it, once.
const rowMenu = reactive<{ row: UserSubscription | null; anchor: HTMLElement | null; picked: UserSubscription | null }>({ row: null, anchor: null, picked: null })
const openRowMenu = (row: UserSubscription, event: MouseEvent) => {
  if (rowMenu.row?.id === row.id) {
    closeRowMenu()
    return
  }
  rowMenu.row = row
  rowMenu.picked = row
  rowMenu.anchor = event.currentTarget as HTMLElement
}
const closeRowMenu = () => {
  rowMenu.row = null
  rowMenu.anchor = null
}
const rowMenuItems = computed<MenuItem[]>(() => {
  const row = rowMenu.row
  if (!row) return []
  const items: MenuItem[] = []
  if (phone.value && canAdjustBalance.value && (row.status === 'active' || row.status === 'expired')) items.push({ key: 'adjust', label: t('admin.subscriptions.adjust'), icon: 'calendar' })
  if (canAdjustBalance.value && row.status === 'active') items.push({ key: 'reset', label: t('admin.subscriptions.resetQuota'), icon: 'refresh', disabled: resettingQuota.value && resettingSubscription.value?.id === row.id })
  if (canAdjustBalance.value && row.status === 'revoked') items.push({ key: 'restore', label: t('admin.subscriptions.restore'), icon: 'refresh' })
  if (canManage.value && row.status === 'active') items.push({ key: 'revoke', label: t('admin.subscriptions.revoke'), icon: 'ban', danger: true, separator: true })
  return items
})
const runRowItem = (item: MenuItem) => {
  const row = rowMenu.picked
  closeRowMenu()
  if (!row) return
  if (item.key === 'adjust') handleExtend(row)
  else if (item.key === 'reset') handleResetQuota(row)
  else if (item.key === 'restore') handleRestore(row)
  else if (item.key === 'revoke') handleRevoke(row)
}

// Handle click outside to close dropdowns
const handleClickOutside = (event: MouseEvent) => {
  const target = event.target as HTMLElement
  if (!target.closest('[data-assign-user-search]')) showUserDropdown.value = false
  if (!target.closest('[data-filter-user-search]')) showFilterUserDropdown.value = false
}

onMounted(() => {
  loadUserColumnMode()
  loadSavedColumns()
  loadSubscriptions()
  loadGroups()
  document.addEventListener('click', handleClickOutside)
})

onUnmounted(() => {
  document.removeEventListener('click', handleClickOutside)
  if (filterUserSearchTimeout) {
    clearTimeout(filterUserSearchTimeout)
  }
  if (userSearchTimeout) {
    clearTimeout(userSearchTimeout)
  }
})

</script>

<style scoped>
/* ---- The cells ---- */
.sv-user {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sv-user__name {
  max-width: 280px; /* both lines wrap inside (listDesk .ld-c) */
}
.sv-user__name .ld-c__p,
.sv-user__name .ld-c__s {
  overflow-wrap: anywhere;
}
.sv-user__link {
  flex: none;
  text-decoration: none;
}
.sv-group {
  max-width: 200px;
}
.sv-pf[data-pf] {
  color: var(--pf-ink);
}
.sv-rate {
  font-family: var(--font-mono);
}
/* The usage windows: the name, the use against the limit and a thin bar, one line each; its reset in its tip. */
.sv-usage {
  display: grid;
  gap: 4px;
  min-width: 248px;
}
.sv-win {
  display: grid;
  grid-template-columns: 28px 112px minmax(56px, 1fr);
  align-items: center;
  column-gap: 8px;
  border-radius: var(--r-ctl);
  font-size: var(--fs-micro);
  line-height: 16px;
  cursor: help;
}
.sv-win:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.sv-win__k {
  color: var(--ink-3);
}
.sv-win__v {
  color: var(--ink-1);
  text-align: right;
}
.sv-bulk-n {
  margin-left: 4px;
  color: var(--ink-3);
}

/* ---- A phone's filter sheet: one field per filter, its name above it ---- */

/* ---- Column settings ---- */
.sv-cols__k {
  margin: 4px 10px 2px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.sv-cols__check {
  gap: 8px;
}

/* ---- The dialogs ---- */
.sv-batch {
  display: inline-flex;
  min-height: 36px;
  align-items: center;
  gap: 8px;
  color: var(--ink-1);
  font-size: var(--fs-small);
  cursor: pointer;
}
.sv-days {
  max-width: 160px;
}
.sv-span {
  grid-column: 1 / -1;
}
.sv-pick-x {
  position: absolute;
  top: 50%;
  right: 6px;
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--ink-3);
  transform: translateY(-50%);
  cursor: pointer;
}
.sv-pick-x:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.sv-pick {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  display: flex;
  width: 100%;
  max-height: 240px;
  flex-direction: column;
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: var(--r-float);
  background: var(--surface-elevated);
  box-shadow: var(--pop-shadow);
}
.sv-pick__note {
  padding: 8px 10px;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.sv-pick__opt {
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
.sv-pick__opt:hover:not(:disabled),
.sv-pick__opt:focus-visible {
  background: var(--surface-hover);
  outline: none;
}
.sv-pick__opt:disabled {
  cursor: default;
  opacity: 0.5;
}
.sv-pick__mail {
  min-width: 0;
  overflow-wrap: anywhere;
}
.sv-chosen {
  margin-top: 10px;
}
.sv-chosen__n {
  margin: 0 0 4px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.sv-chosen__list {
  max-height: 160px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}
.sv-chosen__row {
  display: flex;
  min-height: 34px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-small);
}
.sv-result {
  display: grid;
  gap: 6px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  color: var(--ink-1);
  font-size: var(--fs-small);
}
.sv-result p {
  margin: 0;
}
.sv-result__errs {
  max-height: 160px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  color: var(--err-ink);
  list-style: none;
}
@media (pointer: coarse) {
  .sv-pick__opt {
    min-height: 40px;
  }
  .sv-pick-x {
    width: 40px;
    height: 40px;
  }
}

/* ---- The guide ---- */
.sv-guide {
  display: grid;
  gap: 18px;
  color: var(--ink-1);
  font-size: var(--fs-small);
}
.sv-guide__lead,
.sv-guide__tip {
  margin: 0;
  color: var(--ink-2);
}
.sv-guide__tip {
  padding-top: 12px;
  border-top: 1px solid var(--line);
}
.sv-guide__step {
  display: grid;
  gap: 8px;
}
.sv-guide__h {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 0;
  font-size: var(--fs-ui);
  font-weight: var(--fw-medium);
}
.sv-guide__n {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.sv-guide__list {
  margin: 0;
  padding-left: 40px;
  color: var(--ink-2);
  list-style: decimal;
}
.sv-guide__list li + li {
  margin-top: 2px;
}
.sv-guide__link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 22px;
  color: var(--accent-ink);
  font-weight: var(--fw-medium);
  text-decoration: underline;
  text-decoration-color: var(--line-strong);
  text-underline-offset: 4px;
}
.sv-guide__link:hover {
  text-decoration-color: currentColor;
}
.sv-guide__kv {
  margin-left: 22px;
}
</style>
