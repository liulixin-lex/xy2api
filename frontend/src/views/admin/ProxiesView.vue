<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): "updated at", refresh, add; the chosen filters as chips from 768px; the
         bulk bar in place of all that while proxies are ticked. -->
    <PageBar :stamp="barStamp" :bulk="bulkOn" @clear-bulk="clearSelectedProxies">
      <template v-if="!phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeBarChip" />
      </template>
      <template #actions>
        <UiButton icon-only icon="refresh" variant="ghost" :label="t('common.refresh')" :loading="loading" data-test="proxy-refresh" @click="loadProxies" />
        <UiButton v-if="canCreateProxies" variant="primary" icon="plus" class="btn--foldable" :label="t('admin.proxies.createProxy')" data-testid="proxy-create" @click="showCreateModal = true" />
      </template>
      <template v-if="bulkOn" #bulk>
        <UiBulkBar :count="selectedCount" data-test="proxy-bulk-bar" @clear="clearSelectedProxies">
          <div class="ld-bulk">
            <template v-if="canManage">
              <button type="button" class="btn btn--ghost btn--sm" :disabled="batchTesting || loading" data-test="bulk-test" @click="handleBatchTest">
                <Icon name="play" size="sm" />{{ t('admin.proxies.testConnection') }}
              </button>
              <button type="button" class="btn btn--ghost btn--sm" :disabled="batchQualityChecking || loading" data-test="bulk-quality" @click="handleBatchQualityCheck">
                <Icon name="shield" size="sm" />{{ t('admin.proxies.qualityCheck') }}
              </button>
            </template>
            <span v-if="canManage && isSuperAdmin" class="ld-bulk__sep" aria-hidden="true"></span>
            <button v-if="isSuperAdmin" type="button" class="btn btn--ghost btn--sm" data-test="bulk-export" @click="showExportDataDialog = true">
              <Icon name="download" size="sm" />{{ t('admin.proxies.dataExportSelected') }}
            </button>
            <button v-if="canManage" type="button" class="btn btn--ghost btn--sm ld-bulk__danger" data-test="bulk-delete" @click="openBatchDelete">
              <Icon name="trash" size="sm" />{{ t('common.delete') }}
            </button>
          </div>
        </UiBulkBar>
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the narrow toolbar, the search on its own row and the filters scrolled sideways;
           the tools that apply to every proxy in its "⋯". -->
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="sheetChips.length" @clear-filters="clearSheetFilters">
          <template #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ t('admin.proxies.searchProxies') }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input :value="searchQuery" type="text" :placeholder="t('admin.proxies.searchProxies')" class="table-toolbar__input" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
            </label>
          </template>
          <template #sheet>
            <div class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.proxies.columns.protocol') }}</span>
              <Select :model-value="filters.protocol" :options="protocolOptions" :aria-label="t('admin.proxies.columns.protocol')" @update:model-value="setFilter('protocol', String($event ?? ''))" />
            </div>
            <div class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.proxies.columns.status') }}</span>
              <Select :model-value="filters.status" :options="statusOptions" :aria-label="t('admin.proxies.columns.status')" @update:model-value="setFilter('status', String($event ?? ''))" />
            </div>
          </template>
          <template #tags>
            <UiChip v-for="chip in sheetChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeBarChip(chip.key)" />
          </template>
          <template #info>
            <span>{{ t('common.table.count', { n: pagination.total.toLocaleString() }) }}</span>
          </template>
          <template #actions>
            <button
              v-if="toolItems.length"
              ref="moreButtonRef"
              type="button"
              class="table-toolbar__icon-btn table-toolbar__icon"
              :aria-label="t('admin.listDesk.moreActions')"
              aria-haspopup="menu"
              :aria-expanded="moreMenuOpen ? 'true' : 'false'"
              data-test="proxy-more-actions"
              @click.stop="moreMenuOpen = !moreMenuOpen"
            >
              <Icon name="more" size="md" />
            </button>
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <!-- From 768px the paper's first block: the search, the protocol and the status, the range and the tools. -->
        <ListToolRow
          v-if="!phone"
          :search="searchQuery"
          :placeholder="t('admin.proxies.searchProxies')"
          :range="pageRange"
          :sort-hint="sortHint"
          @update:search="onSearchInput"
        >
          <UiSegmented :model-value="filters.protocol" size="sm" :options="protocolSegments" :aria-label="t('admin.proxies.columns.protocol')" data-test="proxy-protocol-filter" @update:model-value="setFilter('protocol', $event)" />
          <Select :model-value="filters.status" :options="statusOptions" :placeholder="t('admin.proxies.allStatus')" :aria-label="t('admin.proxies.columns.status')" size="sm" class="ld-select" data-test="proxy-status-filter" @update:model-value="setFilter('status', String($event ?? ''))" />
          <template v-if="toolItems.length" #tools>
            <button ref="moreButtonRef" type="button" class="ld-tool-btn-text" aria-haspopup="menu" :aria-expanded="moreMenuOpen ? 'true' : 'false'" data-test="proxy-more-actions" @click.stop="moreMenuOpen = !moreMenuOpen">
              {{ t('admin.listDesk.moreActions') }}<Icon name="chevronDown" size="xs" />
            </button>
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
        <DataTable
          ref="dataTableRef"
          :scroll-label="t('admin.proxies.title')"
          :columns="columns"
          :data="proxies"
          :loading="loading"
          row-key="id"
          selectable
          clickable-rows
          :row-class="proxyRowClass"
          :sticky-actions-column="desktop"
          :selected-keys="selectedIds"
          :selection-label="proxySelectionLabel"
          :server-side-sort="true"
          default-sort-key="id"
          default-sort-order="desc"
          @sort="handleSort"
          @row-click="onRowClick"
          @update:selected-keys="handleSelectedKeysUpdate"
        >
          <!-- From 768px the name whole (it wraps); a phone keeps the frozen identity, whole on a tap. -->
          <template #cell-name="{ value, row }">
            <div v-if="!phone" class="ld-c px-name">
              <span class="ld-c__p ld-c__p--strong">{{ value }}</span>
              <span class="ld-c__s ld-num">#{{ row.id }}</span>
            </div>
            <div v-else class="max-w-[240px]"><TableIdentityCell :primary="value" /></div>
          </template>

          <template #cell-protocol="{ value }">
            <span v-if="value" class="px-proto" :class="{ 'is-socks': value.startsWith('socks5') }">{{ value.toUpperCase() }}</span>
            <CellEmpty v-else />
          </template>

          <!-- The address and its credentials: two lines; the copy button (a right click or a long press: the formats). -->
          <template #cell-address="{ row }">
            <div class="ld-c">
              <span class="px-addr">
                <code class="ld-code px-addr__v">{{ row.host }}:{{ row.port }}</code>
                <button
                  type="button"
                  class="ld-op ld-op--inline"
                  :aria-label="t('admin.proxies.copyProxyUrl')"
                  v-tip="t('admin.proxies.copyProxyUrl')"
                  data-test="proxy-copy"
                  @click.stop="copyProxyUrl(row)"
                  @contextmenu.prevent="toggleCopyMenu(row, $event)"
                >
                  <Icon name="copy" size="sm" />
                </button>
              </span>
              <span v-if="row.username || row.password" class="ld-c__s px-auth">
                <span v-if="row.username">{{ row.username }}</span>
                <span v-if="row.username && row.password" class="ld-sep">·</span>
                <span v-if="row.password" class="ld-code">{{ visiblePasswordIds.has(row.id) ? row.password : '••••••' }}</span>
                <button
                  v-if="row.password"
                  type="button"
                  class="ld-op ld-op--inline"
                  :aria-label="t(visiblePasswordIds.has(row.id) ? 'admin.proxiesDesk.hidePassword' : 'admin.proxiesDesk.showPassword')"
                  @click.stop="visiblePasswordIds.has(row.id) ? visiblePasswordIds.delete(row.id) : visiblePasswordIds.add(row.id)"
                >
                  <Icon :name="visiblePasswordIds.has(row.id) ? 'eyeOff' : 'eye'" size="sm" />
                </button>
              </span>
            </div>
          </template>

          <template #cell-location="{ row }">
            <!-- The flag and the country, then the city on the second line (two short lines keep the table within 1440). -->
            <div v-if="formatLocation(row)" class="px-loc">
              <img v-if="row.country_code" :src="flagUrl(row.country_code)" :alt="row.country || row.country_code" class="px-loc__flag" width="18" height="13" />
              <span class="ld-c">
                <span class="ld-c__p">{{ locationParts(row)[0] }}</span>
                <span v-if="locationParts(row)[1]" class="ld-c__s">{{ locationParts(row)[1] }}</span>
              </span>
            </div>
            <CellEmpty v-else />
          </template>

          <template #cell-account_count="{ row, value }">
            <button v-if="(value || 0) > 0" type="button" class="ld-link ld-num" :aria-label="t('admin.groups.accountsCount', { count: value })" data-test="proxy-accounts" @click.stop="openAccountsModal(row)">{{ value }}</button>
            <span v-else class="ld-num ld-muted">0</span>
          </template>

          <!-- The latency (its dot: fast, slow or failed), then the quality grade and verdict. -->
          <template #cell-latency="{ row }">
            <div class="ld-c">
              <span v-if="row.latency_status === 'failed'" class="ld-state" v-tip="row.latency_message || undefined"><StatusDot tone="error" />{{ t('admin.proxies.latencyFailed') }}</span>
              <span v-else-if="typeof row.latency_ms === 'number'" class="ld-state is-quiet ld-num"><StatusDot :tone="row.latency_ms < 200 ? 'ok' : 'back'" />{{ row.latency_ms }} ms</span>
              <CellEmpty v-else />
              <span v-if="typeof row.quality_checked === 'number'" class="ld-c__s" v-tip="row.quality_summary || undefined">
                {{ t('admin.proxies.qualityInline', { grade: row.quality_grade || '-', score: row.quality_score ?? '-' }) }}<span class="ld-sep">·</span><span :class="qualityTone(row.quality_status)">{{ qualityOverallLabel(row.quality_status) }}</span>
              </span>
            </div>
          </template>

          <template #cell-expiry="{ row }">
            <span v-if="!row.expires_at" class="ld-muted">{{ t('admin.proxies.neverExpires') }}</span>
            <div v-else class="ld-c">
              <span class="ld-c__p ld-num">{{ formatListDateTime(row.expires_at, { seconds: false }) }}</span>
              <span class="ld-c__s" :class="expiryTone(row)">{{ expiryLabel(row) }}</span>
            </div>
          </template>

          <template #cell-created_at="{ row }">
            <span class="ld-num ld-muted">{{ formatListDateTime(row.created_at, { seconds: false }) }}</span>
          </template>

          <template #cell-status="{ value }">
            <span class="ld-state" :class="{ 'is-quiet': value === 'active' }"><StatusDot :tone="value === 'active' ? 'ok' : value === 'expired' ? 'error' : 'off'" />{{ value === 'expired' ? t('admin.proxies.expired') : t('admin.accounts.status.' + value) }}</span>
          </template>

          <!-- A phone: only "⋯" in a 44px frozen column (its first items test and edit). From 768px: test, edit, "⋯". -->
          <template #cell-actions="{ row }">
            <div v-if="phone" class="ld-more">
              <button type="button" class="ld-more__btn" :class="{ 'is-open': rowMenu.row?.id === row.id }" :aria-label="`${t('common.more')} ${row.name}`" aria-haspopup="menu" data-test="row-more" @click.stop="openRowMenu(row, $event)">
                <Icon name="more" size="sm" />
              </button>
            </div>
            <div v-else class="ld-ops">
              <button v-if="canManage" type="button" class="ld-op" :disabled="testingProxyIds.has(row.id)" :aria-label="`${t('admin.proxies.testConnection')} ${row.name}`" v-tip="t('admin.proxies.testConnection')" data-test="row-test" @click.stop="handleTestConnection(row)">
                <Icon name="play" size="sm" :class="{ 'animate-pulse': testingProxyIds.has(row.id) }" />
              </button>
              <button v-if="canManage" type="button" class="ld-op" :aria-label="`${t('common.edit')} ${row.name}`" v-tip="t('common.edit')" data-test="row-edit" @click.stop="handleEdit(row)">
                <Icon name="edit" size="sm" />
              </button>
              <button type="button" class="ld-op" :class="{ 'is-open': rowMenu.row?.id === row.id }" :aria-label="`${t('common.more')} ${row.name}`" aria-haspopup="menu" v-tip="t('common.more')" data-test="row-more" @click.stop="openRowMenu(row, $event)">
                <Icon name="more" size="sm" />
              </button>
            </div>
          </template>

          <template #empty>

            <p class="tbl-empty" data-test="table-empty">{{ t('admin.proxies.noProxiesYet') }}</p>
          </template>
        </DataTable>
        </div>
        <!-- The page scrolls (from 1024px, the table fitting its paper): the pager is the sheet's foot. -->
        <Pagination v-if="paper.pageScroll.value && pagination.total > 0" class="ld-pager" :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>

      <template v-if="!paper.pageScroll.value && (pagination.total > 0 || loading)" #pagination>
        <Pagination :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </TablePageLayout>

    <!-- The tools for every proxy (the tool row's "More actions", a phone's "⋯"). -->
    <UiMenu v-model:open="moreMenuOpen" :anchor="moreButtonRef" :items="toolItems" :aria-label="t('admin.listDesk.moreActions')" @select="runTool" />
    <!-- A row's "⋯". -->
    <UiMenu :open="rowMenu.row !== null" :anchor="rowMenu.anchor" :items="rowMenuItems" :aria-label="t('common.more')" @update:open="!$event && closeRowMenu()" @select="runRowItem" />

    <ProxyDrawer
      v-model:open="drawer.open"
      v-model:tab="drawer.tab"
      :proxy="drawerProxy"
      :ids="rowIds"
      :can-manage="canManage"
      :backup-name="drawerBackupName"
      :testing="!!drawerProxy && testingProxyIds.has(drawerProxy.id)"
      :checking="!!drawerProxy && qualityCheckingProxyIds.has(drawerProxy.id)"
      @navigate="(id: number) => (drawer.id = id)"
      @test="handleTestConnection"
      @quality="handleQualityCheck"
      @copy="copyProxyUrl"
      @full-edit="(proxy: Proxy) => closeDrawerThen(() => handleEdit(proxy))"
      @saved="mergeProxy"
    />

    <!-- The copy-format menu, placed like the row menu (AccountActionMenu): in the body, under its button or above it,
         always whole on screen; a sub-layer, so Escape closes it (7r-4). -->
    <Teleport to="body">
      <div
        v-if="copyMenu"
        ref="copyMenuRef"
        role="menu"
        class="pop pop--menu is-open px-copy-menu"
        :style="copyMenuStyle"
        data-test="proxy-copy-menu"
        @click.stop
      >
        <div class="menu">
          <button
            v-for="fmt in getCopyFormats(copyMenu.row)"
            :key="fmt.label"
            type="button"
            role="menuitem"
            class="menu__item"
            @click="copyFormat(fmt.value)"
          >
            <span class="ld-code">{{ fmt.label }}</span>
          </button>
        </div>
      </div>
    </Teleport>

    <!-- Create: one proxy, or many from a pasted list. -->
    <BaseDialog :show="showCreateModal" :title="t('admin.proxies.createProxy')" width="normal" @close="closeCreateModal">
      <UiSegmented v-model="createMode" size="sm" class="px-mode" :options="createModeOptions" :aria-label="t('admin.proxies.createProxy')" data-test="proxy-create-mode" />

      <form v-if="createMode === 'standard'" id="create-proxy-form" class="fd space-y-4" @submit.prevent="handleCreateProxy">
        <div>
          <label class="input-label" for="px-create-name">{{ t('admin.proxies.name') }}</label>
          <input id="px-create-name" v-model="createForm.name" type="text" required class="input" :placeholder="t('admin.proxies.enterProxyName')" />
        </div>
        <div>
          <label class="input-label">{{ t('admin.proxies.protocol') }}</label>
          <Select v-model="createForm.protocol" :options="protocolSelectOptions" :aria-label="t('admin.proxies.protocol')" />
        </div>
        <div>
          <label class="input-label" for="px-create-host">{{ t('admin.proxies.host') }}</label>
          <input id="px-create-host" v-model="createForm.host" type="text" required :placeholder="t('admin.proxies.form.hostPlaceholder')" class="input" />
        </div>
        <div>
          <label class="input-label" for="px-create-port">{{ t('admin.proxies.port') }}</label>
          <input id="px-create-port" v-model.number="createForm.port" type="number" required min="1" max="65535" :placeholder="t('admin.proxies.form.portPlaceholder')" class="input px-port" />
        </div>
        <div>
          <label class="input-label" for="px-create-user">{{ t('admin.proxies.username') }}</label>
          <input id="px-create-user" v-model="createForm.username" type="text" class="input" :placeholder="t('admin.proxies.optionalAuth')" />
        </div>
        <div>
          <label class="input-label" for="px-create-pass">{{ t('admin.proxies.password') }}</label>
          <div class="px-secret">
            <input id="px-create-pass" v-model="createForm.password" :type="createPasswordVisible ? 'text' : 'password'" class="input" :placeholder="t('admin.proxies.optionalAuth')" />
            <button type="button" class="ld-op" :aria-label="t(createPasswordVisible ? 'admin.proxiesDesk.hidePassword' : 'admin.proxiesDesk.showPassword')" @click="createPasswordVisible = !createPasswordVisible">
              <Icon :name="createPasswordVisible ? 'eyeOff' : 'eye'" size="sm" />
            </button>
          </div>
        </div>
        <div>
          <label class="input-label">{{ t('admin.proxies.expiresAt') }}</label>
          <div class="px-expiry">
            <div class="px-presets" role="group" :aria-label="t('admin.proxies.expiresAt')">
              <button v-for="d in EXPIRY_PRESETS" :key="d" type="button" class="px-preset" :aria-pressed="createForm.expires_at === addDaysToBase('', d) ? 'true' : 'false'" @click="createExpiresDays = d">
                {{ t('admin.proxies.nDays', { days: d }) }}
              </button>
            </div>
            <div class="px-expiry__inputs">
              <input v-model.number="createExpiresDays" type="number" min="0" class="input px-days" :aria-label="t('admin.proxies.expiryDaysPlaceholder')" :placeholder="t('admin.proxies.expiryDaysPlaceholder')" />
              <input v-model="createForm.expires_at" type="date" max="9999-12-31" class="input px-date" :aria-label="t('admin.proxies.expiresAt')" />
            </div>
          </div>
        </div>
        <div>
          <label class="input-label">{{ t('admin.proxies.fallbackMode') }}</label>
          <Select v-model="createForm.fallback_mode" :options="fallbackOptions" :aria-label="t('admin.proxies.fallbackMode')" />
        </div>
        <div v-if="createForm.fallback_mode === 'proxy'">
          <label class="input-label">{{ t('admin.proxies.backupProxy') }}</label>
          <Select v-model="createForm.backup_proxy_id" :options="backupProxyOptions()" :aria-label="t('admin.proxies.backupProxy')" />
        </div>
      </form>

      <div v-else class="fd space-y-4">
        <div>
          <label class="input-label" for="px-batch-input">{{ t('admin.proxies.batchInput') }}</label>
          <div>
            <textarea id="px-batch-input" v-model="batchInput" rows="10" class="input font-mono text-sm" :placeholder="t('admin.proxies.batchInputPlaceholder')" @input="parseBatchInput"></textarea>
            <p class="input-hint mt-2">{{ t('admin.proxies.batchInputHint') }}</p>
            <p v-if="batchParseResult.total > 0" class="px-parse" role="status" data-test="proxy-batch-parse">
              <span class="ld-state is-quiet"><StatusDot tone="ok" />{{ t('admin.proxies.parsedCount', { count: batchParseResult.valid }) }}</span>
              <span v-if="batchParseResult.invalid > 0" class="ld-state ld-warn"><StatusDot tone="back" />{{ t('admin.proxies.invalidCount', { count: batchParseResult.invalid }) }}</span>
              <span v-if="batchParseResult.duplicate > 0" class="ld-state ld-muted"><StatusDot tone="off" />{{ t('admin.proxies.duplicateCount', { count: batchParseResult.duplicate }) }}</span>
            </p>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="flex justify-end gap-3">
          <UiButton variant="secondary" :label="t('common.cancel')" @click="closeCreateModal" />
          <UiButton v-if="createMode === 'standard'" type="submit" form="create-proxy-form" variant="primary" :loading="submitting" :label="submitting ? t('admin.proxies.creating') : t('common.create')" />
          <UiButton
            v-else
            variant="primary"
            :loading="submitting"
            :disabled="batchParseResult.valid === 0"
            :label="submitting ? t('admin.proxies.importing') : t('admin.proxies.importProxies', { count: batchParseResult.valid })"
            @click="handleBatchCreate"
          />
        </div>
      </template>
    </BaseDialog>

    <!-- Edit -->
    <BaseDialog :show="showEditModal" :title="t('admin.proxies.editProxy')" width="normal" @close="closeEditModal">
      <form v-if="editingProxy" id="edit-proxy-form" class="fd space-y-4" @submit.prevent="handleUpdateProxy">
        <div>
          <label class="input-label" for="px-edit-name">{{ t('admin.proxies.name') }}</label>
          <input id="px-edit-name" v-model="editForm.name" type="text" required class="input" />
        </div>
        <p v-if="!canEditNetwork" class="input-hint" data-testid="proxy-network-needs-flag">{{ t('admin.operatorAccess.proxyNetworkNeedsFlag') }}</p>
        <fieldset :disabled="!canEditNetwork" class="contents" data-testid="proxy-network-fields">
          <div>
            <label class="input-label">{{ t('admin.proxies.protocol') }}</label>
            <Select v-model="editForm.protocol" :options="protocolSelectOptions" :disabled="!canEditNetwork" :aria-label="t('admin.proxies.protocol')" />
          </div>
          <div>
            <label class="input-label" for="px-edit-host">{{ t('admin.proxies.host') }}</label>
            <input id="px-edit-host" v-model="editForm.host" type="text" required class="input" />
          </div>
          <div>
            <label class="input-label" for="px-edit-port">{{ t('admin.proxies.port') }}</label>
            <input id="px-edit-port" v-model.number="editForm.port" type="number" required min="1" max="65535" class="input px-port" />
          </div>
          <div>
            <label class="input-label" for="px-edit-user">{{ t('admin.proxies.username') }}</label>
            <input id="px-edit-user" v-model="editForm.username" type="text" class="input" />
          </div>
          <div>
            <label class="input-label" for="px-edit-pass">{{ t('admin.proxies.password') }}</label>
            <div class="px-secret">
              <input id="px-edit-pass" v-model="editForm.password" :type="editPasswordVisible ? 'text' : 'password'" :placeholder="t('admin.proxies.leaveEmptyToKeep')" class="input" @input="editPasswordDirty = true" />
              <button type="button" class="ld-op" :aria-label="t(editPasswordVisible ? 'admin.proxiesDesk.hidePassword' : 'admin.proxiesDesk.showPassword')" @click="editPasswordVisible = !editPasswordVisible">
                <Icon :name="editPasswordVisible ? 'eyeOff' : 'eye'" size="sm" />
              </button>
            </div>
          </div>
        </fieldset>
        <div>
          <label class="input-label">{{ t('admin.proxies.status') }}</label>
          <Select v-model="editForm.status" :options="editStatusOptions" :aria-label="t('admin.proxies.status')" />
        </div>
        <div>
          <label class="input-label">{{ t('admin.proxies.expiresAt') }}</label>
          <div class="px-expiry">
            <div class="px-presets" role="group" :aria-label="t('admin.proxies.expiresAt')">
              <button v-for="d in EXPIRY_PRESETS" :key="d" type="button" class="px-preset" :aria-pressed="editForm.expires_at === addDaysToBase(editBaseDate, d) ? 'true' : 'false'" @click="editExpiresDays = d">
                {{ t('admin.proxies.nDays', { days: d }) }}
              </button>
            </div>
            <div class="px-expiry__inputs">
              <input v-model.number="editExpiresDays" type="number" min="0" class="input px-days" :aria-label="t('admin.proxies.expiryDaysPlaceholder')" :placeholder="t('admin.proxies.expiryDaysPlaceholder')" />
              <input v-model="editForm.expires_at" type="date" max="9999-12-31" class="input px-date" :aria-label="t('admin.proxies.expiresAt')" />
            </div>
          </div>
        </div>
        <fieldset :disabled="!canEditNetwork" class="contents" data-testid="proxy-fallback-fields">
          <div>
            <label class="input-label">{{ t('admin.proxies.fallbackMode') }}</label>
            <Select v-model="editForm.fallback_mode" :disabled="!canEditNetwork" :options="fallbackOptions" :aria-label="t('admin.proxies.fallbackMode')" />
          </div>
          <div v-if="editForm.fallback_mode === 'proxy'">
            <label class="input-label">{{ t('admin.proxies.backupProxy') }}</label>
            <Select v-model="editForm.backup_proxy_id" :options="backupProxyOptions(editingProxy?.id)" :disabled="!canEditNetwork" :aria-label="t('admin.proxies.backupProxy')" />
          </div>
        </fieldset>
      </form>

      <template #footer>
        <div class="flex justify-end gap-3">
          <UiButton variant="secondary" :label="t('common.cancel')" @click="closeEditModal" />
          <UiButton v-if="editingProxy" type="submit" form="edit-proxy-form" variant="primary" :loading="submitting" :label="submitting ? t('admin.proxies.updating') : t('common.update')" />
        </div>
      </template>
    </BaseDialog>

    <ConfirmDialog
      :show="showDeleteDialog"
      :title="t('admin.proxies.deleteProxy')"
      :message="t('admin.proxies.deleteConfirm', { name: deletingProxy?.name })"
      :confirm-text="t('common.delete')"
      :cancel-text="t('common.cancel')"
      :danger="true"
      @confirm="confirmDelete"
      @cancel="showDeleteDialog = false"
    />
    <ConfirmDialog
      :show="showBatchDeleteDialog"
      :title="t('admin.proxies.batchDelete')"
      :message="t('admin.proxies.batchDeleteConfirm', { count: selectedCount })"
      :confirm-text="t('common.delete')"
      :cancel-text="t('common.cancel')"
      :danger="true"
      @confirm="confirmBatchDelete"
      @cancel="showBatchDeleteDialog = false"
    />
    <ConfirmDialog
      :show="showExportDataDialog"
      :title="t('admin.proxies.dataExport')"
      :message="t('admin.proxies.dataExportConfirmMessage')"
      :confirm-text="t('admin.proxies.dataExportConfirm')"
      :cancel-text="t('common.cancel')"
      @confirm="handleExportData"
      @cancel="showExportDataDialog = false"
    />

    <ImportDataModal :show="showImportData" @close="showImportData = false" @imported="handleDataImported" />

    <!-- A quality check's report: the verdict, then one row per target. -->
    <BaseDialog :show="showQualityReportDialog" :title="t('admin.proxies.qualityReportTitle')" width="normal" @close="closeQualityReportDialog">
      <div v-if="qualityReport" class="px-report" data-test="proxy-quality-report">
        <div class="px-report__head">
          <div class="px-report__verdict">
            <span class="px-report__name">{{ qualityReportProxy?.name || '-' }}</span>
            <span class="px-report__summary">{{ qualityReport.summary }}</span>
          </div>
          <div class="px-report__score">
            <span class="px-report__n ld-num">{{ qualityReport.score }}</span>
            <span class="ld-muted">{{ t('admin.proxies.qualityGrade', { grade: qualityReport.grade }) }}</span>
          </div>
        </div>
        <dl class="dkv px-report__kv" style="--dkv-cols: 4">
          <div><dt>{{ t('admin.proxies.qualityExitIP') }}</dt><dd class="ld-code">{{ qualityReport.exit_ip || '-' }}</dd></div>
          <div><dt>{{ t('admin.proxies.qualityCountry') }}</dt><dd>{{ qualityReport.country || '-' }}</dd></div>
          <div><dt>{{ t('admin.proxies.qualityBaseLatency') }}</dt><dd class="ld-num">{{ typeof qualityReport.base_latency_ms === 'number' ? `${qualityReport.base_latency_ms} ms` : '-' }}</dd></div>
          <div><dt>{{ t('admin.proxies.qualityCheckedAt') }}</dt><dd class="ld-num">{{ formatListDateTime(qualityReport.checked_at * 1000) }}</dd></div>
        </dl>
        <table class="px-report__table">
          <thead>
            <tr>
              <th>{{ t('admin.proxies.qualityTableTarget') }}</th>
              <th>{{ t('admin.proxies.qualityTableStatus') }}</th>
              <th class="text-right">HTTP</th>
              <th class="text-right">{{ t('admin.proxies.qualityTableLatency') }}</th>
              <th>{{ t('admin.proxies.qualityTableMessage') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in qualityReport.items" :key="item.target">
              <td>{{ qualityTargetLabel(item.target) }}</td>
              <td><span class="ld-state" :class="{ 'is-quiet': item.status === 'pass' }"><StatusDot :tone="item.status === 'pass' ? 'ok' : item.status === 'warn' ? 'back' : 'error'" />{{ qualityStatusLabel(item.status) }}</span></td>
              <td class="text-right ld-num">{{ item.http_status ?? '-' }}</td>
              <td class="text-right ld-num">{{ typeof item.latency_ms === 'number' ? `${item.latency_ms} ms` : '-' }}</td>
              <td class="px-report__msg">
                <span>{{ item.message || '-' }}</span>
                <span v-if="item.cf_ray" class="ld-muted"> (cf-ray: <span class="ld-code">{{ item.cf_ray }}</span>)</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <template #footer>
        <div class="flex justify-end">
          <UiButton variant="secondary" :label="t('common.close')" @click="closeQualityReportDialog" />
        </div>
      </template>
    </BaseDialog>
  </AppLayout>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { useWindowSize } from '@vueuse/core'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { adminAPI } from '@/api/admin'
import type { Proxy, ProxyProtocol, ProxyQualityCheckResult } from '@/types'
import type { Column } from '@/components/common/types'
import type { MenuItem } from '@/components/ui/types'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import { stampTime } from '@/components/layout/shellBar'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import ImportDataModal from '@/components/admin/proxy/ImportDataModal.vue'
import ProxyDrawer, { type ProxyDrawerTab } from '@/components/admin/proxy/drawer/ProxyDrawer.vue'
import AccountBarChips, { type BarChip } from '@/components/admin/account/table/AccountBarChips.vue'
import ListToolRow from '@/components/admin/listDesk/ListToolRow.vue'
import { usePaperList } from '@/components/admin/listDesk/usePaperList'
import '@/components/admin/listDesk/listDesk.css'
import '@/components/admin/listDesk/formDialog.css'
import Select from '@/components/common/Select.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiBulkBar from '@/components/ui/UiBulkBar.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiChip from '@/components/ui/UiChip.vue'
import Icon from '@/components/icons/Icon.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import TableIdentityCell from '@/components/common/TableIdentityCell.vue'
import { useTableViewport } from '@/composables/useTableViewport'
import { vTip } from '@/utils/tip'
import { useClipboard } from '@/composables/useClipboard'
import { useSwipeSelect } from '@/composables/useSwipeSelect'
import { useTableSelection } from '@/composables/useTableSelection'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { formatListDateTime } from '@/utils/format'
import { daysUntil, EXPIRY_DANGER_DAYS, EXPIRY_WARN_DAYS, proxyExpiryLabelKey } from '@/utils/proxyExpiry'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { useAdminAccessStore } from '@/stores/adminAccess'
import { operatorAccountErrorMessage } from '@/components/account/operatorAccountRules'

const { t } = useI18n()
// The actions freeze from 1024px only: below, frozen, they would take a third of the table or more.
const { desktop, phone } = useTableViewport()
const appStore = useAppStore()
const { copyToClipboard } = useClipboard()
const { canManage, has, isSuperAdmin } = useAdminPermission('proxies')
// 新建代理、修改代理的协议/主机/端口/账号/密码/备用链需要“显示上游地址”权限
const canEditNetwork = computed(() => has('accounts.upstream_address'))
const canCreateProxies = computed(() => canManage.value && canEditNetwork.value)
const adminAccess = useAdminAccessStore()
// The status and expiry shown when the edit form opened. An operator's save
// leaves them out unless they were changed: an in-use proxy refuses a status
// change, and the form maps a stored "expired" to "inactive".
const editLoaded = reactive({ status: '', expires_at: '' })
/** Fields of `PUT /proxies/:id` an operator without the upstream-address flag leaves out. */
const PROXY_NETWORK_FIELDS = ['protocol', 'host', 'port', 'username', 'password', 'fallback_mode', 'backup_proxy_id'] as const

// The address column carries the credentials on its second line (the old auth column).
const columns = computed<Column[]>(() => [
  { key: 'name', label: t('admin.proxies.columns.name'), sortable: true },
  { key: 'protocol', label: t('admin.proxies.columns.protocol'), sortable: true },
  { key: 'address', label: t('admin.proxies.columns.address'), sortable: false },
  { key: 'location', label: t('admin.proxies.columns.location'), sortable: false },
  { key: 'account_count', label: t('admin.proxies.columns.accounts'), sortable: true, class: 'text-right' },
  { key: 'latency', label: t('admin.proxies.columns.latency'), sortable: false },
  { key: 'expiry', label: t('admin.proxies.columns.expiry'), sortable: true },
  { key: 'created_at', label: t('admin.proxies.columns.createdAt'), sortable: true },
  { key: 'status', label: t('admin.proxies.columns.status'), sortable: true },
  { key: 'actions', label: t('admin.proxies.columns.actions'), sortable: false }
])

// Filter options
const protocolOptions = computed(() => [
  { value: '', label: t('admin.proxies.allProtocols') },
  { value: 'http', label: 'HTTP' },
  { value: 'https', label: 'HTTPS' },
  { value: 'socks5', label: 'SOCKS5' },
  { value: 'socks5h', label: 'SOCKS5H' }
])

const statusOptions = computed(() => [
  { value: '', label: t('admin.proxies.allStatus') },
  { value: 'active', label: t('admin.accounts.status.active') },
  { value: 'inactive', label: t('admin.accounts.status.inactive') },
  { value: 'expired', label: t('admin.proxies.expired') }
])

// Form options
const protocolSelectOptions = computed(() => [
  { value: 'http', label: t('admin.proxies.protocols.http') },
  { value: 'https', label: t('admin.proxies.protocols.https') },
  { value: 'socks5', label: t('admin.proxies.protocols.socks5') },
  { value: 'socks5h', label: t('admin.proxies.protocols.socks5h') }
])

const editStatusOptions = computed(() => [
  { value: 'active', label: t('admin.accounts.status.active') },
  { value: 'inactive', label: t('admin.accounts.status.inactive') }
])

const proxies = ref<Proxy[]>([])
const visiblePasswordIds = reactive(new Set<number>())
const copyMenu = ref<{ row: Proxy; button: HTMLElement; anchor: DOMRect } | null>(null)
const copyMenuRef = ref<HTMLElement | null>(null)
const copyMenuPosition = ref({ top: 0, left: 0 })
const { width: viewportWidth, height: viewportHeight } = useWindowSize()
const COPY_MENU_PADDING = 8
const copyMenuLayer = useOverlayLayer(() => copyMenu.value !== null, {
  root: copyMenuRef,
  modal: false,
  onEscape: () => {
    const button = copyMenu.value?.button
    copyMenu.value = null
    button?.focus({ preventScroll: true })
  },
  onCovered: () => { copyMenu.value = null }
})
const copyMenuStyle = computed(() => ({
  top: `${copyMenuPosition.value.top}px`,
  left: `${copyMenuPosition.value.left}px`,
  maxWidth: `${Math.max(0, viewportWidth.value - COPY_MENU_PADDING * 2)}px`,
  maxHeight: `${Math.max(0, viewportHeight.value - COPY_MENU_PADDING * 2)}px`,
  zIndex: copyMenuLayer.zIndex.value
}))
// Under the button, left edges aligned, or above it when it does not fit below; then kept 8px inside the screen.
const placeCopyMenu = () => {
  const menu = copyMenuRef.value
  const anchor = copyMenu.value?.anchor
  if (!menu || !anchor) return
  const { width, height } = menu.getBoundingClientRect()
  const gap = 4
  const maxTop = viewportHeight.value - height - COPY_MENU_PADDING
  const top = anchor.bottom + gap <= maxTop ? anchor.bottom + gap : anchor.top - height - gap
  copyMenuPosition.value = {
    top: Math.max(COPY_MENU_PADDING, Math.min(top, maxTop)),
    left: Math.max(COPY_MENU_PADDING, Math.min(anchor.left, viewportWidth.value - width - COPY_MENU_PADDING))
  }
}
watch([copyMenuRef, copyMenu, viewportWidth, viewportHeight], placeCopyMenu, { flush: 'post' })
// "More actions" (the tool row's, a phone's "⋯"): the tools for every proxy. A kit menu (UiMenu): Escape closes it
// and focus goes back to its button; a dialog it opens closes it (7p-4).
const moreMenuOpen = ref(false)
const moreButtonRef = ref<HTMLElement | null>(null)
const loading = ref(false)
const searchQuery = ref('')
const filters = reactive({
  protocol: '',
  status: ''
})
const pagination = reactive({
  page: 1,
  page_size: getPersistedPageSize(),
  total: 0,
  pages: 0
})
const sortState = reactive({
  sort_by: 'id',
  sort_order: 'desc' as 'asc' | 'desc'
})

const showCreateModal = ref(false)
const createPasswordVisible = ref(false)
const showEditModal = ref(false)
const editPasswordVisible = ref(false)
const editPasswordDirty = ref(false)
const showImportData = ref(false)
const showDeleteDialog = ref(false)
const showBatchDeleteDialog = ref(false)
const showExportDataDialog = ref(false)
const submitting = ref(false)
const exportingData = ref(false)
const testingProxyIds = ref<Set<number>>(new Set())
const qualityCheckingProxyIds = ref<Set<number>>(new Set())
const batchTesting = ref(false)
const batchQualityChecking = ref(false)
const tableAreaRef = ref<HTMLElement | null>(null)
const dataTableRef = ref<InstanceType<typeof DataTable> | null>(null)
const {
  selectedSet: selectedProxyIds,
  selectedIds,
  selectedCount,
  isSelected,
  setSelectedIds,
  select,
  deselect,
  clear: clearSelectedProxies,
  removeMany: removeSelectedProxies,
  batchUpdate
} = useTableSelection<Proxy>({
  rows: proxies,
  getId: (proxy) => proxy.id
})
useSwipeSelect(tableAreaRef, {
  isSelected,
  select,
  deselect,
  batchUpdate
})
const editingProxy = ref<Proxy | null>(null)
const deletingProxy = ref<Proxy | null>(null)
const showQualityReportDialog = ref(false)
const qualityReportProxy = ref<Proxy | null>(null)
const qualityReport = ref<ProxyQualityCheckResult | null>(null)

// Batch import state
const createMode = ref<'standard' | 'batch'>('standard')
const batchInput = ref('')
const batchParseResult = reactive({
  total: 0,
  valid: 0,
  invalid: 0,
  duplicate: 0,
  proxies: [] as Array<{
    protocol: ProxyProtocol
    host: string
    port: number
    username: string
    password: string
  }>
})

const createForm = reactive({
  name: '',
  protocol: 'http' as ProxyProtocol,
  host: '',
  port: 8080,
  username: '',
  password: '',
  expires_at: '' as string,
  fallback_mode: 'none' as 'none' | 'proxy' | 'direct',
  backup_proxy_id: null as number | null,
  expiry_warn_days: 7 as number,
})

const editForm = reactive({
  name: '',
  protocol: 'http' as ProxyProtocol,
  host: '',
  port: 8080,
  username: '',
  password: '',
  status: 'active' as 'active' | 'inactive' | 'expired',
  expires_at: '' as string,
  fallback_mode: 'none' as 'none' | 'proxy' | 'direct',
  backup_proxy_id: null as number | null,
  expiry_warn_days: 7 as number,
})

const allProxiesForBackup = ref<Proxy[]>([])
const loadBackupProxyOptions = async () => {
  allProxiesForBackup.value = await adminAPI.proxies.getAllWithCount()
}
const backupProxyOptions = (excludeId?: number) =>
  allProxiesForBackup.value
    .filter(p => p.id !== excludeId)
    .map(p => ({ label: `${p.name} (${p.host}:${p.port})`, value: p.id }))

let abortController: AbortController | null = null

const isAbortError = (error: unknown) => {
  if (!error || typeof error !== 'object') return false
  const maybeError = error as { name?: string; code?: string }
  return maybeError.name === 'AbortError' || maybeError.code === 'ERR_CANCELED'
}

const handleSelectedKeysUpdate = (keys: Array<string | number>) => {
  setSelectedIds(keys.filter((key): key is number => typeof key === 'number'))
}

const proxySelectionLabel = (proxy: Proxy) => proxy.name

const dataExportLabel = computed(() =>
  selectedCount.value > 0 ? t('admin.proxies.dataExportSelected') : t('admin.proxies.dataExport')
)

const buildProxyQueryFilters = () => ({
  protocol: filters.protocol || undefined,
  status: (filters.status || undefined) as 'active' | 'inactive' | 'expired' | undefined,
  search: searchQuery.value || undefined,
  sort_by: sortState.sort_by,
  sort_order: sortState.sort_order
})

const loadProxies = async () => {
  if (abortController) {
    abortController.abort()
  }
  const currentAbortController = new AbortController()
  abortController = currentAbortController
  loading.value = true
  try {
    const response = await adminAPI.proxies.list(
      pagination.page,
      pagination.page_size,
      buildProxyQueryFilters(),
      { signal: currentAbortController.signal }
    )
    if (currentAbortController.signal.aborted || abortController !== currentAbortController) {
      return
    }
    proxies.value = response.items
    pagination.total = response.total
    pagination.pages = response.pages
    syncedAt.value = Date.now()
  } catch (error) {
    if (isAbortError(error)) {
      return
    }
    appStore.showError(t('admin.proxies.failedToLoad'))
    console.error('Error loading proxies:', error)
  } finally {
    if (abortController === currentAbortController) {
      loading.value = false
      abortController = null
    }
  }
}

const handleFilterChange = () => {
  pagination.page = 1
  scrollToList()
  loadProxies()
}

let searchTimeout: ReturnType<typeof setTimeout>
const handleSearch = () => {
  clearTimeout(searchTimeout)
  searchTimeout = setTimeout(() => {
    pagination.page = 1
    scrollToList()
    loadProxies()
  }, 300)
}

const handlePageChange = (page: number) => {
  pagination.page = page
  scrollToList()
  loadProxies()
}

const handlePageSizeChange = (pageSize: number) => {
  pagination.page_size = pageSize
  pagination.page = 1
  scrollToList()
  loadProxies()
}

const handleSort = (key: string, order: 'asc' | 'desc') => {
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  loadProxies()
}

// ---- The floating bar: "updated at" (each list read), the chosen filters as chips ----
const syncedAt = ref<number | null>(null)
const barStamp = computed(() => (syncedAt.value === null ? null : stampTime(new Date(syncedAt.value))))
const bulkOn = computed(() => selectedCount.value > 0 && (canManage.value || isSuperAdmin.value))
const protocolLabel = (value: string) => protocolOptions.value.find((option) => option.value === value)?.label ?? value
const statusLabel = (value: string) => statusOptions.value.find((option) => option.value === value)?.label ?? value
const barChips = computed<BarChip[]>(() => {
  const chips: BarChip[] = []
  if (filters.protocol) chips.push({ key: 'protocol', label: t('admin.proxies.columns.protocol'), value: protocolLabel(filters.protocol) })
  if (filters.status) chips.push({ key: 'status', label: t('admin.proxies.columns.status'), value: statusLabel(filters.status) })
  if (searchQuery.value.trim()) chips.push({ key: 'search', label: t('admin.proxiesDesk.searchChip'), value: searchQuery.value.trim() })
  return chips
})
const removeBarChip = (key: string) => {
  if (key === 'search') {
    searchQuery.value = ''
    handleFilterChange()
    return
  }
  setFilter(key as 'protocol' | 'status', '')
}
/** A phone's chosen filters, under its toolbar (its search shows in the field itself). */
const sheetChips = computed(() => barChips.value.filter((chip) => chip.key !== 'search'))
const clearSheetFilters = () => {
  filters.protocol = ''
  filters.status = ''
  handleFilterChange()
}
const setFilter = (key: 'protocol' | 'status', value: string) => {
  if (filters[key] === value) return
  filters[key] = value
  handleFilterChange()
}
const onSearchInput = (value: string) => {
  searchQuery.value = value
  handleSearch()
}
/** The protocol as the tool row's segments: all, then each protocol. */
const protocolSegments = computed(() => protocolOptions.value.map((option) => ({ value: option.value, label: option.value ? option.label : t('admin.proxiesDesk.all') })))
/** The page's rows on the tool row: "21–40 / 128". */
const pageRange = computed(() => {
  const count = proxies.value.length
  const from = count ? (pagination.page - 1) * pagination.page_size + 1 : 0
  return { from, to: count ? from + count - 1 : 0, total: pagination.total }
})
/** The sort while no shown column carries it; the page's own order (newest first) needs no word. */
const sortHint = computed(() => {
  if (sortState.sort_by === 'id' && sortState.sort_order === 'desc') return null
  if (columns.value.some((column) => column.key === sortState.sort_by)) return null
  return { label: sortState.sort_by === 'id' ? 'ID' : sortState.sort_by, order: sortState.sort_order }
})

// ---- The paper: from 1024px the page scrolls and the header sticks under the bar while the table fits ----
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => dataTableRef.value?.tableWrapperEl ?? null, desktop })
const scrollToList = () => paper.scrollToList(() => dataTableRef.value?.scrollToTop?.())

const createModeOptions = computed(() => [
  { value: 'standard' as const, label: t('admin.proxies.standardAdd') },
  { value: 'batch' as const, label: t('admin.proxies.batchAdd') }
])
const fallbackOptions = computed(() => [
  { label: t('admin.proxies.fallbackNone'), value: 'none' },
  { label: t('admin.proxies.fallbackProxy'), value: 'proxy' },
  { label: t('admin.proxies.fallbackDirect'), value: 'direct' }
])

const closeCreateModal = () => {
  showCreateModal.value = false
  createMode.value = 'standard'
  createForm.name = ''
  createForm.protocol = 'http'
  createForm.host = ''
  createForm.port = 8080
  createForm.username = ''
  createForm.password = ''
  createForm.expires_at = ''
  createForm.fallback_mode = 'none'
  createForm.backup_proxy_id = null
  createForm.expiry_warn_days = 7
  createPasswordVisible.value = false
  batchInput.value = ''
  batchParseResult.total = 0
  batchParseResult.valid = 0
  batchParseResult.invalid = 0
  batchParseResult.duplicate = 0
  batchParseResult.proxies = []
}

const handleDataImported = () => {
  showImportData.value = false
  loadProxies()
}

// Parse proxy URL: protocol://user:pass@host:port or protocol://host:port
// Host may be a domain, IPv4, or bracketed IPv6 ([2001:db8::1]).
const parseProxyUrl = (
  line: string
): {
  protocol: ProxyProtocol
  host: string
  port: number
  username: string
  password: string
} | null => {
  const trimmed = line.trim()
  if (!trimmed) return null

  // Regex to parse proxy URL (supports http, https, socks5, socks5h).
  // Host alternatives: [bracketed-IPv6] | hostname/IPv4 (colon-free, so the
  // match stops before the final :port).
  const regex =
    /^(https?|socks5h?):\/\/(?:([^:@\[\]]+):([^@\[\]]+)@)?(\[[0-9a-f:.]+\]|[^:\[\]]+):(\d+)$/i
  const match = trimmed.match(regex)

  if (!match) return null

  const [, protocol, username, password, rawHost, port] = match
  const portNum = parseInt(port, 10)

  if (portNum < 1 || portNum > 65535) return null

  // Strip brackets from IPv6 literals; the backend re-brackets via net.JoinHostPort.
  const host = rawHost.replace(/^\[|\]$/g, '').trim()

  return {
    protocol: protocol.toLowerCase() as ProxyProtocol,
    host,
    port: portNum,
    username: username?.trim() || '',
    password: password?.trim() || ''
  }
}

const parseBatchInput = () => {
  const lines = batchInput.value.split('\n').filter((l) => l.trim())
  const seen = new Set<string>()
  const proxies: typeof batchParseResult.proxies = []
  let invalid = 0
  let duplicate = 0

  for (const line of lines) {
    const parsed = parseProxyUrl(line)
    if (!parsed) {
      invalid++
      continue
    }

    // Check for duplicates (same host:port:username:password)
    const key = `${parsed.host}:${parsed.port}:${parsed.username}:${parsed.password}`
    if (seen.has(key)) {
      duplicate++
      continue
    }
    seen.add(key)
    proxies.push(parsed)
  }

  batchParseResult.total = lines.length
  batchParseResult.valid = proxies.length
  batchParseResult.invalid = invalid
  batchParseResult.duplicate = duplicate
  batchParseResult.proxies = proxies
}

const handleBatchCreate = async () => {
  if (batchParseResult.valid === 0) return

  submitting.value = true
  try {
    const result = await adminAPI.proxies.batchCreate(batchParseResult.proxies)
    const created = result.created || 0
    const skipped = result.skipped || 0

    if (created > 0) {
      appStore.showSuccess(t('admin.proxies.batchImportSuccess', { created, skipped }))
    } else {
      appStore.showInfo(t('admin.proxies.batchImportAllSkipped', { skipped }))
    }

    closeCreateModal()
    loadProxies()
  } catch (error: any) {
    appStore.showError(operatorAccountErrorMessage(error, t) || error.response?.data?.detail || t('admin.proxies.failedToImport'))
    console.error('Error batch creating proxies:', error)
  } finally {
    submitting.value = false
  }
}

const handleCreateProxy = async () => {
  if (!createForm.name.trim()) {
    appStore.showError(t('admin.proxies.nameRequired'))
    return
  }
  if (!createForm.host.trim()) {
    appStore.showError(t('admin.proxies.hostRequired'))
    return
  }
  if (createForm.port < 1 || createForm.port > 65535) {
    appStore.showError(t('admin.proxies.portInvalid'))
    return
  }
  submitting.value = true
  try {
    await adminAPI.proxies.create({
      name: createForm.name.trim(),
      protocol: createForm.protocol,
      host: createForm.host.trim(),
      port: createForm.port,
      username: createForm.username.trim() || null,
      password: createForm.password.trim() || null,
      expires_at: createForm.expires_at ? Math.floor(new Date(createForm.expires_at).getTime() / 1000) : null,
      fallback_mode: createForm.fallback_mode,
      backup_proxy_id: createForm.fallback_mode === 'proxy' ? createForm.backup_proxy_id : null,
      expiry_warn_days: createForm.expiry_warn_days,
    })
    appStore.showSuccess(t('admin.proxies.proxyCreated'))
    closeCreateModal()
    loadProxies()
  } catch (error: any) {
    appStore.showError(operatorAccountErrorMessage(error, t) || error.response?.data?.detail || t('admin.proxies.failedToCreate'))
    console.error('Error creating proxy:', error)
  } finally {
    submitting.value = false
  }
}

const handleEdit = (proxy: Proxy) => {
  editingProxy.value = proxy
  editForm.name = proxy.name
  editForm.protocol = proxy.protocol
  editForm.host = proxy.host
  editForm.port = proxy.port
  editForm.username = proxy.username || ''
  editForm.password = proxy.password || ''
  editForm.status = proxy.status === 'expired' ? 'inactive' : proxy.status
  editForm.expires_at = proxy.expires_at ? proxy.expires_at.slice(0, 10) : ''
  editForm.fallback_mode = proxy.fallback_mode || 'none'
  editForm.backup_proxy_id = proxy.backup_proxy_id ?? null
  editForm.expiry_warn_days = proxy.expiry_warn_days ?? 7
  editLoaded.status = editForm.status
  editLoaded.expires_at = editForm.expires_at
  editPasswordVisible.value = false
  editPasswordDirty.value = false
  showEditModal.value = true
}

const closeEditModal = () => {
  showEditModal.value = false
  editingProxy.value = null
  editPasswordVisible.value = false
  editPasswordDirty.value = false
}

const handleUpdateProxy = async () => {
  if (!editingProxy.value) return
  if (!editForm.name.trim()) {
    appStore.showError(t('admin.proxies.nameRequired'))
    return
  }
  if (canEditNetwork.value && !editForm.host.trim()) {
    appStore.showError(t('admin.proxies.hostRequired'))
    return
  }
  if (canEditNetwork.value && (editForm.port < 1 || editForm.port > 65535)) {
    appStore.showError(t('admin.proxies.portInvalid'))
    return
  }

  submitting.value = true
  try {
    const updateData: any = {
      name: editForm.name.trim(),
      protocol: editForm.protocol,
      host: editForm.host.trim(),
      port: editForm.port,
      username: editForm.username.trim(),
      status: editForm.status,
      expires_at: editForm.expires_at ? Math.floor(new Date(editForm.expires_at).getTime() / 1000) : null,
      fallback_mode: editForm.fallback_mode,
      backup_proxy_id: editForm.fallback_mode === 'proxy' ? editForm.backup_proxy_id : null,
      expiry_warn_days: editForm.expiry_warn_days,
    }

    // Only include password if user actually modified the field
    if (editPasswordDirty.value) {
      updateData.password = editForm.password.trim()
    }
    // 没有“显示上游地址”权限：网络字段只读，不随保存提交（后端保留原值）
    if (!canEditNetwork.value) {
      for (const field of PROXY_NETWORK_FIELDS) delete updateData[field]
    }
    // 普通管理员：状态和到期日只在本次修改时提交
    if (adminAccess.isOperator) {
      if (editForm.status === editLoaded.status) delete updateData.status
      if (editForm.expires_at === editLoaded.expires_at) delete updateData.expires_at
    }

    await adminAPI.proxies.update(editingProxy.value.id, updateData)
    appStore.showSuccess(t('admin.proxies.proxyUpdated'))
    closeEditModal()
    loadProxies()
  } catch (error: any) {
    appStore.showError(operatorAccountErrorMessage(error, t) || error.response?.data?.detail || t('admin.proxies.failedToUpdate'))
    console.error('Error updating proxy:', error)
  } finally {
    submitting.value = false
  }
}

const applyLatencyResult = (
  proxyId: number,
  result: {
    success: boolean
    latency_ms?: number
    message?: string
    ip_address?: string
    country?: string
    country_code?: string
    region?: string
    city?: string
  }
) => {
  const target = proxies.value.find((proxy) => proxy.id === proxyId)
  if (!target) return
  if (result.success) {
    target.latency_status = 'success'
    target.latency_ms = result.latency_ms
    target.ip_address = result.ip_address
    target.country = result.country
    target.country_code = result.country_code
    target.region = result.region
    target.city = result.city
  } else {
    target.latency_status = 'failed'
    target.latency_ms = undefined
    target.ip_address = undefined
    target.country = undefined
    target.country_code = undefined
    target.region = undefined
    target.city = undefined
  }
  target.latency_message = result.message
}

const summarizeQualityStatus = (result: ProxyQualityCheckResult): Proxy['quality_status'] => {
  if (result.challenge_count > 0) return 'challenge'
  if (result.failed_count > 0) return 'failed'
  if (result.warn_count > 0) return 'warn'
  return 'healthy'
}

const applyQualityResult = (proxyId: number, result: ProxyQualityCheckResult) => {
  const target = proxies.value.find((proxy) => proxy.id === proxyId)
  if (!target) return
  target.quality_status = summarizeQualityStatus(result)
  target.quality_score = result.score
  target.quality_grade = result.grade
  target.quality_summary = result.summary
  target.quality_checked = result.checked_at
}

// A city-state's country and city are one name ("Singapore · Singapore"): written once.
const locationParts = (proxy: Proxy): string[] => {
  const parts = [proxy.country, proxy.city].filter(Boolean) as string[]
  return parts.filter((part, i) => parts.indexOf(part) === i)
}

const formatLocation = (proxy: Proxy) => locationParts(proxy).join(' · ')

const flagUrl = (code: string) =>
  `https://unpkg.com/flag-icons/flags/4x3/${code.toLowerCase()}.svg`

const startTestingProxy = (proxyId: number) => {
  testingProxyIds.value = new Set([...testingProxyIds.value, proxyId])
}

const stopTestingProxy = (proxyId: number) => {
  const next = new Set(testingProxyIds.value)
  next.delete(proxyId)
  testingProxyIds.value = next
}

const startQualityCheckingProxy = (proxyId: number) => {
  qualityCheckingProxyIds.value = new Set([...qualityCheckingProxyIds.value, proxyId])
}

const stopQualityCheckingProxy = (proxyId: number) => {
  const next = new Set(qualityCheckingProxyIds.value)
  next.delete(proxyId)
  qualityCheckingProxyIds.value = next
}

const runProxyTest = async (proxyId: number, notify: boolean) => {
  startTestingProxy(proxyId)
  try {
    const result = await adminAPI.proxies.testProxy(proxyId)
    applyLatencyResult(proxyId, result)
    if (notify) {
      if (result.success) {
        const message = result.latency_ms
          ? t('admin.proxies.proxyWorkingWithLatency', { latency: result.latency_ms })
          : t('admin.proxies.proxyWorking')
        appStore.showSuccess(message)
      } else {
        appStore.showError(result.message || t('admin.proxies.proxyTestFailed'))
      }
    }
    return result
  } catch (error: any) {
    const message = error.response?.data?.detail || t('admin.proxies.failedToTest')
    applyLatencyResult(proxyId, { success: false, message })
    if (notify) {
      appStore.showError(message)
    }
    console.error('Error testing proxy:', error)
    return null
  } finally {
    stopTestingProxy(proxyId)
  }
}

const handleTestConnection = async (proxy: Proxy) => {
  await runProxyTest(proxy.id, true)
}

const handleQualityCheck = async (proxy: Proxy) => {
  startQualityCheckingProxy(proxy.id)
  try {
    const result = await adminAPI.proxies.checkProxyQuality(proxy.id)
    qualityReportProxy.value = proxy
    qualityReport.value = result
    showQualityReportDialog.value = true

    const baseStep = result.items.find((item) => item.target === 'base_connectivity')
    if (baseStep && baseStep.status === 'pass') {
      applyLatencyResult(proxy.id, {
        success: true,
        latency_ms: result.base_latency_ms,
        message: result.summary,
        ip_address: result.exit_ip,
        country: result.country,
        country_code: result.country_code
      })
    }
    applyQualityResult(proxy.id, result)

    appStore.showSuccess(
      t('admin.proxies.qualityCheckDone', { score: result.score, grade: result.grade })
    )
  } catch (error: any) {
    const message = error.response?.data?.detail || t('admin.proxies.qualityCheckFailed')
    appStore.showError(message)
    console.error('Error checking proxy quality:', error)
  } finally {
    stopQualityCheckingProxy(proxy.id)
  }
}

const runBatchProxyQualityChecks = async (ids: number[]) => {
  if (ids.length === 0) return { total: 0, healthy: 0, warn: 0, challenge: 0, failed: 0 }

  const concurrency = 3
  let index = 0
  let healthy = 0
  let warn = 0
  let challenge = 0
  let failed = 0

  const worker = async () => {
    while (index < ids.length) {
      const current = ids[index]
      index++
      startQualityCheckingProxy(current)
      try {
        const result = await adminAPI.proxies.checkProxyQuality(current)
        const target = proxies.value.find((proxy) => proxy.id === current)
        if (target) {
          const baseStep = result.items.find((item) => item.target === 'base_connectivity')
          if (baseStep && baseStep.status === 'pass') {
            applyLatencyResult(current, {
              success: true,
              latency_ms: result.base_latency_ms,
              message: result.summary,
              ip_address: result.exit_ip,
              country: result.country,
              country_code: result.country_code
            })
          }
        }
        applyQualityResult(current, result)
        if (result.challenge_count > 0) {
          challenge++
        } else if (result.failed_count > 0) {
          failed++
        } else if (result.warn_count > 0) {
          warn++
        } else {
          healthy++
        }
      } catch {
        failed++
      } finally {
        stopQualityCheckingProxy(current)
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, ids.length) }, () => worker())
  await Promise.all(workers)
  return {
    total: ids.length,
    healthy,
    warn,
    challenge,
    failed
  }
}

const closeQualityReportDialog = () => {
  showQualityReportDialog.value = false
  qualityReportProxy.value = null
  qualityReport.value = null
}

const qualityStatusLabel = (status: string) => {
  if (status === 'pass') return t('admin.proxies.qualityStatusPass')
  if (status === 'warn') return t('admin.proxies.qualityStatusWarn')
  if (status === 'challenge') return t('admin.proxies.qualityStatusChallenge')
  return t('admin.proxies.qualityStatusFail')
}

// 有效期「选天数」⇄ 日历联动:天数自 base 起算(创建=今天;编辑=代理创建日),本地日历日 round-trip 稳定;canonical 仍是 expires_at 日期串
const EXPIRY_PRESETS = [7, 30, 90, 180]
const toLocalDateStr = (dt: Date): string => {
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
// base 为空 → 今天本地 00:00;否则该日期本地 00:00
const baseDateOrToday = (baseDateStr: string): Date => {
  const base = baseDateStr ? new Date(`${baseDateStr}T00:00:00`) : new Date()
  base.setHours(0, 0, 0, 0)
  return base
}
// base + N 天 → 本地 YYYY-MM-DD;N≤0/空 → '' 表示永不过期
const addDaysToBase = (baseDateStr: string, n: number | null): string => {
  const days = Number(n)
  if (!days || days <= 0) return ''
  const dt = baseDateOrToday(baseDateStr)
  dt.setDate(dt.getDate() + days)
  return toLocalDateStr(dt)
}
// target 相对 base 的整天数(本地日历差,避免时区/时刻抖动)
const daysFromBase = (baseDateStr: string, targetDateStr: string): number | null => {
  if (!targetDateStr) return null
  const target = new Date(`${targetDateStr}T00:00:00`)
  return Math.round((target.getTime() - baseDateOrToday(baseDateStr).getTime()) / 86400000)
}
// 编辑时有效期自「代理创建日」起算;创建时无 created_at → base='' 用今天
const editBaseDate = computed(() =>
  editingProxy.value?.created_at ? editingProxy.value.created_at.slice(0, 10) : '',
)
const createExpiresDays = computed<number | null>({
  get: () => daysFromBase('', createForm.expires_at),
  set: (v) => {
    createForm.expires_at = addDaysToBase('', v)
  },
})
const editExpiresDays = computed<number | null>({
  get: () => daysFromBase(editBaseDate.value, editForm.expires_at),
  set: (v) => {
    editForm.expires_at = addDaysToBase(editBaseDate.value, v)
  },
})

const expiryLabel = (row: Proxy): string => {
  const { key, params } = proxyExpiryLabelKey(row.expires_at, row.status)
  return params ? t(key, params) : t(key)
}

/** The time left in the status ink: ≤3 days (or expired) red, ≤7 days amber, else quiet (utils/proxyExpiry). */
const expiryTone = (row: Proxy): string => {
  if (row.status === 'expired') return 'ld-err'
  if (!row.expires_at) return 'ld-muted'
  const days = daysUntil(row.expires_at)
  return days <= EXPIRY_DANGER_DAYS ? 'ld-err' : days <= EXPIRY_WARN_DAYS ? 'ld-warn' : 'ld-muted'
}

const qualityTone = (status?: string) => (status === 'healthy' ? 'ld-ok' : status === 'warn' ? 'ld-warn' : 'ld-err')

const qualityOverallLabel = (status?: string) => {
  if (status === 'healthy') return t('admin.proxies.qualityStatusHealthy')
  if (status === 'warn') return t('admin.proxies.qualityStatusWarn')
  if (status === 'challenge') return t('admin.proxies.qualityStatusChallenge')
  return t('admin.proxies.qualityStatusFail')
}

const qualityTargetLabel = (target: string) => {
  switch (target) {
    case 'base_connectivity':
      return t('admin.proxies.qualityTargetBase')
    case 'openai':
      return 'OpenAI'
    case 'anthropic':
      return 'Anthropic'
    case 'gemini':
      return 'Gemini'
    case 'grok':
      return 'Grok'
    case 'kimi':
      return 'Kimi'
    case 'zhipu':
      return 'Zhipu GLM'
    case 'deepseek':
      return 'DeepSeek'
    case 'minimax':
      return 'MiniMax'
    default:
      return target
  }
}

const fetchAllProxiesForBatch = async (): Promise<Proxy[]> => {
  const pageSize = 200
  const result: Proxy[] = []
  let page = 1
  let totalPages = 1

  while (page <= totalPages) {
    const response = await adminAPI.proxies.list(
      page,
      pageSize,
      {
        protocol: filters.protocol || undefined,
        status: filters.status as any,
        search: searchQuery.value || undefined,
        sort_by: sortState.sort_by,
        sort_order: sortState.sort_order
      }
    )
    result.push(...response.items)
    totalPages = response.pages || 1
    page++
  }

  return result
}

const runBatchProxyTests = async (ids: number[]) => {
  if (ids.length === 0) return
  const concurrency = 5
  let index = 0

  const worker = async () => {
    while (index < ids.length) {
      const current = ids[index]
      index++
      await runProxyTest(current, false)
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, ids.length) }, () => worker())
  await Promise.all(workers)
}

const handleBatchTest = async () => {
  if (batchTesting.value) return

  batchTesting.value = true
  try {
    let ids: number[] = []
    if (selectedCount.value > 0) {
      ids = Array.from(selectedProxyIds.value)
    } else {
      const allProxies = await fetchAllProxiesForBatch()
      ids = allProxies.map((proxy) => proxy.id)
    }

    if (ids.length === 0) {
      appStore.showInfo(t('admin.proxies.batchTestEmpty'))
      return
    }

    await runBatchProxyTests(ids)
    appStore.showSuccess(t('admin.proxies.batchTestDone', { count: ids.length }))
    loadProxies()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.proxies.batchTestFailed'))
    console.error('Error batch testing proxies:', error)
  } finally {
    batchTesting.value = false
  }
}

const handleBatchQualityCheck = async () => {
  if (batchQualityChecking.value) return

  batchQualityChecking.value = true
  try {
    let ids: number[] = []
    if (selectedCount.value > 0) {
      ids = Array.from(selectedProxyIds.value)
    } else {
      const allProxies = await fetchAllProxiesForBatch()
      ids = allProxies.map((proxy) => proxy.id)
    }

    if (ids.length === 0) {
      appStore.showInfo(t('admin.proxies.batchQualityEmpty'))
      return
    }

    const summary = await runBatchProxyQualityChecks(ids)
    appStore.showSuccess(
      t('admin.proxies.batchQualityDone', {
        count: summary.total,
        healthy: summary.healthy,
        warn: summary.warn,
        challenge: summary.challenge,
        failed: summary.failed
      })
    )
    loadProxies()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.proxies.batchQualityFailed'))
    console.error('Error batch checking quality:', error)
  } finally {
    batchQualityChecking.value = false
  }
}

const formatExportTimestamp = () => {
  const now = new Date()
  const pad2 = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`
}

const handleExportData = async () => {
  if (exportingData.value) return
  exportingData.value = true
  try {
    const dataPayload = await adminAPI.proxies.exportData(
      selectedCount.value > 0
        ? { ids: Array.from(selectedProxyIds.value) }
        : {
            filters: buildProxyQueryFilters()
          }
    )
    const timestamp = formatExportTimestamp()
    const filename = `xy2api-proxy-${timestamp}.json`
    const blob = new Blob([JSON.stringify(dataPayload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
    appStore.showSuccess(t('admin.proxies.dataExported'))
  } catch (error: any) {
    appStore.showError(error?.message || t('admin.proxies.dataExportFailed'))
  } finally {
    exportingData.value = false
    showExportDataDialog.value = false
  }
}

const handleDelete = (proxy: Proxy) => {
  if ((proxy.account_count || 0) > 0) {
    appStore.showError(t('admin.proxies.deleteBlockedInUse'))
    return
  }
  deletingProxy.value = proxy
  showDeleteDialog.value = true
}

const openBatchDelete = () => {
  if (selectedCount.value === 0) {
    return
  }
  showBatchDeleteDialog.value = true
}

const confirmDelete = async () => {
  if (!deletingProxy.value) return

  try {
    await adminAPI.proxies.delete(deletingProxy.value.id)
    appStore.showSuccess(t('admin.proxies.proxyDeleted'))
    showDeleteDialog.value = false
    removeSelectedProxies([deletingProxy.value.id])
    deletingProxy.value = null
    loadProxies()
  } catch (error: any) {
    appStore.showError(operatorAccountErrorMessage(error, t) || error.response?.data?.detail || t('admin.proxies.failedToDelete'))
    console.error('Error deleting proxy:', error)
  }
}

const confirmBatchDelete = async () => {
  const ids = Array.from(selectedProxyIds.value)
  if (ids.length === 0) {
    showBatchDeleteDialog.value = false
    return
  }

  try {
    const result = await adminAPI.proxies.batchDelete(ids)
    const deleted = result.deleted_ids?.length || 0
    const skipped = result.skipped?.length || 0

    if (deleted > 0) {
      appStore.showSuccess(t('admin.proxies.batchDeleteDone', { deleted, skipped }))
    } else if (skipped > 0) {
      appStore.showInfo(t('admin.proxies.batchDeleteSkipped', { skipped }))
    }

    clearSelectedProxies()
    showBatchDeleteDialog.value = false
    loadProxies()
  } catch (error: any) {
    appStore.showError(operatorAccountErrorMessage(error, t) || error.response?.data?.detail || t('admin.proxies.batchDeleteFailed'))
    console.error('Error batch deleting proxies:', error)
  }
}

// ---- The drawer: a row opens it (the accounts count opens its accounts tab), the row stays marked ----
const drawer = reactive<{ open: boolean; id: number | null; tab: ProxyDrawerTab }>({ open: false, id: null, tab: 'overview' })
const drawerProxy = computed(() => (drawer.id === null ? null : proxies.value.find((proxy) => proxy.id === drawer.id) ?? null))
const drawerBackupName = computed(() => {
  const id = drawerProxy.value?.backup_proxy_id
  return id ? allProxiesForBackup.value.find((proxy) => proxy.id === id)?.name ?? `#${id}` : ''
})
const rowIds = computed(() => proxies.value.map((proxy) => proxy.id))
const openDrawer = (proxy: Proxy, tab: ProxyDrawerTab = 'overview') => {
  drawer.id = proxy.id
  drawer.tab = tab
  drawer.open = true
}
const openAccountsModal = (proxy: Proxy) => openDrawer(proxy, 'accounts')
const closeDrawerThen = (next: () => void) => {
  drawer.open = false
  next()
}
// The drawer closes when its proxy leaves the page (a filter, a delete).
watch(drawerProxy, (proxy) => {
  if (!proxy && drawer.open) drawer.open = false
})
/** A quick edit saved: the row takes the new values in place. */
const mergeProxy = (next: Proxy) => {
  const target = proxies.value.find((proxy) => proxy.id === next.id)
  if (target) Object.assign(target, next)
}
/** A click on a control in a row (a button, a link, a check box) is that control's, not the row's. */
let rowClickOnControl = false
const noteRowClickTarget = (event: MouseEvent) => {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [data-stop]')
}
const onRowClick = (row: Proxy) => {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  openDrawer(row)
}
const proxyRowClass = (row: Proxy) => ({ 'is-active': drawer.open && drawer.id === row.id })

// ---- A row's "⋯" (a phone's first items: test and edit, the row's own buttons from 768px) ----
// `picked` outlives the menu: the menu reports its closing before the chosen item, and the close clears `row`.
const rowMenu = reactive<{ row: Proxy | null; anchor: HTMLElement | null; picked: Proxy | null }>({ row: null, anchor: null, picked: null })
const openRowMenu = (row: Proxy, event: MouseEvent) => {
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
  if (phone.value && canManage.value) {
    items.push({ key: 'test', label: t('admin.proxies.testConnection'), icon: 'play', disabled: testingProxyIds.value.has(row.id) })
    items.push({ key: 'edit', label: t('common.edit'), icon: 'edit' })
  }
  if (canManage.value) items.push({ key: 'quality', label: t('admin.proxies.qualityCheck'), icon: 'shield', disabled: qualityCheckingProxyIds.value.has(row.id) })
  items.push({ key: 'copy', label: t('admin.proxies.copyProxyUrl'), icon: 'copy' })
  items.push({ key: 'accounts', label: t('admin.proxiesDesk.drawer.tabs.accounts'), icon: 'users' })
  if (canManage.value) items.push({ key: 'delete', label: t('common.delete'), icon: 'trash', danger: true, separator: true })
  return items
})
const runRowItem = (item: MenuItem) => {
  const row = rowMenu.picked
  closeRowMenu()
  if (!row) return
  if (item.key === 'test') void handleTestConnection(row)
  else if (item.key === 'edit') handleEdit(row)
  else if (item.key === 'quality') void handleQualityCheck(row)
  else if (item.key === 'copy') copyProxyUrl(row)
  else if (item.key === 'accounts') openAccountsModal(row)
  else if (item.key === 'delete') handleDelete(row)
}

// ---- "More actions": the checks over every proxy (the ticked ones, when some are), import and export ----
const toolItems = computed<MenuItem[]>(() => {
  const items: MenuItem[] = []
  if (canManage.value) {
    const n = selectedCount.value
    items.push({ key: 'test', label: n ? t('admin.proxiesDesk.tools.testSelected', { n }) : t('admin.proxiesDesk.tools.testAll'), icon: 'play', disabled: batchTesting.value || loading.value })
    items.push({ key: 'quality', label: n ? t('admin.proxiesDesk.tools.qualitySelected', { n }) : t('admin.proxiesDesk.tools.qualityAll'), icon: 'shield', disabled: batchQualityChecking.value || loading.value })
  }
  if (isSuperAdmin.value) {
    items.push({ key: 'import', label: t('admin.proxies.dataImport'), icon: 'upload', separator: items.length > 0 })
    items.push({ key: 'export', label: dataExportLabel.value, icon: 'download' })
  }
  if (phone.value && canManage.value && selectedCount.value > 0) {
    items.push({ key: 'delete', label: t('admin.proxies.batchDeleteAction'), icon: 'trash', danger: true, separator: true })
  }
  return items
})
const runTool = (item: MenuItem) => {
  if (item.key === 'test') void handleBatchTest()
  else if (item.key === 'quality') void handleBatchQualityCheck()
  else if (item.key === 'import') showImportData.value = true
  else if (item.key === 'export') showExportDataDialog.value = true
  else if (item.key === 'delete') openBatchDelete()
}

// ── Proxy URL copy ──
function buildAuthPart(row: any): string {
  const user = row.username ? encodeURIComponent(row.username) : ''
  const pass = row.password ? encodeURIComponent(row.password) : ''
  if (user && pass) return `${user}:${pass}@`
  if (user) return `${user}@`
  if (pass) return `:${pass}@`
  return ''
}

function buildProxyUrl(row: any): string {
  return `${row.protocol}://${buildAuthPart(row)}${row.host}:${row.port}`
}

function getCopyFormats(row: any) {
  const hasAuth = row.username || row.password
  const fullUrl = buildProxyUrl(row)
  const formats = [
    { label: fullUrl, value: fullUrl },
  ]
  if (hasAuth) {
    const withoutProtocol = fullUrl.replace(/^[^:]+:\/\//, '')
    formats.push({ label: withoutProtocol, value: withoutProtocol })
  }
  formats.push({ label: `${row.host}:${row.port}`, value: `${row.host}:${row.port}` })
  return formats
}

function copyProxyUrl(row: any) {
  copyToClipboard(buildProxyUrl(row), t('admin.proxies.urlCopied'))
  copyMenu.value = null
}

function toggleCopyMenu(row: Proxy, event: MouseEvent) {
  const button = event.currentTarget as HTMLElement
  copyMenu.value = copyMenu.value?.row.id === row.id ? null : { row, button, anchor: button.getBoundingClientRect() }
}

function copyFormat(value: string) {
  copyToClipboard(value, t('admin.proxies.urlCopied'))
  copyMenu.value = null
}

function closeMenus() {
  copyMenu.value = null
}

onMounted(() => {
  loadProxies()
  loadBackupProxyOptions()
  document.addEventListener('click', closeMenus)
})

onUnmounted(() => {
  clearTimeout(searchTimeout)
  abortController?.abort()
  document.removeEventListener('click', closeMenus)
})
</script>

<style scoped>
/* ---- The cells ---- */
/* A long name wraps (two lines at most for a usual name) rather than push the table past the page at 1440. */
.px-name {
  max-width: 11em;
}
/* The protocol: its name in small caps of the secondary ink; SOCKS in the body ink. No coloured chip. */
.px-proto {
  color: var(--ink-2);
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  letter-spacing: 0.06em;
  white-space: nowrap;
}
.px-proto.is-socks {
  color: var(--ink-1);
}
.px-addr {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.px-addr__v {
  color: var(--ink-1);
  font-size: var(--fs-small);
  white-space: nowrap;
}
.px-auth {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: 2px;
}
.px-loc {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: 200px;
}
.px-loc__flag {
  width: 18px;
  height: 13px;
  margin-top: 2.5px;
  flex: none;
  border-radius: 1px;
  box-shadow: 0 0 0 1px var(--line);
}

/* ---- The dialogs ---- */
.px-mode {
  margin-bottom: 18px;
}
.px-port {
  max-width: 140px;
}
.px-secret {
  display: flex;
  align-items: center;
  gap: 4px;
}
.px-expiry {
  display: grid;
  gap: 8px;
}
.px-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
/* An expiry preset: a quiet 28px chip; the one matching the date reads chosen (the accent's soft fill and edge). */
.px-preset {
  position: relative;
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--line-strong);
  color: var(--ink-2);
  font-size: var(--fs-small);
  white-space: nowrap;
  cursor: pointer;
}
.px-preset::after {
  content: '';
  position: absolute;
  inset: -6px 0;
}
.px-preset:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.px-preset[aria-pressed='true'] {
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--accent) 45%, var(--line-strong));
  color: var(--ink-1);
}
.px-preset:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
@media (pointer: coarse) {
  .px-preset {
    height: 40px;
  }
}
.px-expiry__inputs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
/* The days take the row when their hint needs it; the date keeps its 180px (it wraps under the days). */
.px-days {
  min-width: 0;
  flex: 1 1 240px;
}
.px-date {
  flex: 0 0 180px;
}
.px-parse {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  margin: 10px 0 0;
  font-size: var(--fs-small);
}

/* The quality report: the verdict and the score, the four readings, then one row per target. */
.px-report__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 14px;
}
.px-report__verdict {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.px-report__name {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.px-report__summary {
  color: var(--ink-1);
  font-size: var(--fs-ui);
  overflow-wrap: anywhere;
}
.px-report__score {
  display: grid;
  flex: none;
  justify-items: end;
  gap: 2px;
  font-size: var(--fs-micro);
}
.px-report__n {
  color: var(--ink-1);
  font-size: 28px;
  font-weight: var(--fw-medium);
  line-height: 1.1;
}
.px-report__kv {
  margin-bottom: 16px;
}
.px-report__table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fs-small);
}
.px-report__table th {
  height: 32px;
  padding: 0 10px;
  border-bottom: 1px solid var(--line-strong);
  color: var(--ink-3);
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  text-align: left;
  white-space: nowrap;
}
.px-report__table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  color: var(--ink-1);
  vertical-align: top;
}
.px-report__table tr:last-child td {
  border-bottom: 0;
}
.px-report__table .text-right {
  text-align: right;
}
.px-report__msg {
  color: var(--ink-2);
  overflow-wrap: anywhere;
}

/* The copy-format menu: the kit's menu material, kept on screen by its own placement. */
.px-copy-menu {
  overflow-y: auto;
}
</style>
