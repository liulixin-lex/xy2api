<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): "updated at", refresh, "generate"; the chosen filters as chips from
         768px; the bulk bar in place of all that while codes are ticked. -->
    <PageBar :stamp="barStamp" :refreshing="loading" :bulk="bulkOn" @clear-bulk="clearSelectedCodes">
      <template v-if="!phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeChip" />
      </template>
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :label="t('admin.commerceDesk.refresh')" :disabled="loading" data-test="redeem-refresh" @click="loadCodes" />
        <UiButton v-if="canIssue" variant="primary" icon="plus" class="btn--foldable" :label="t('admin.redeem.generateCodes')" data-test="redeem-generate" @click="openGenerate" />
      </template>
      <template v-if="bulkOn" #bulk>
        <UiBulkBar :count="selectedCount" data-test="bulk-bar" @clear="clearSelectedCodes">
          <button type="button" class="btn btn--secondary btn--sm" data-test="batch-update-open" :aria-label="t('admin.redeem.batchUpdate')" :disabled="batchUpdating" @click="openBatchUpdateDialog">
            <Icon name="edit" size="sm" /><span>{{ t('admin.redeem.batchUpdate') }}</span>
          </button>
        </UiBulkBar>
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the toolbar's phone form, the type and the status in its bottom sheet. -->
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="barChips.length" @clear-filters="clearFilters">
          <template #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ searchPlaceholder }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input :value="searchQuery" type="text" :placeholder="searchPlaceholder" class="table-toolbar__input" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
            </label>
          </template>
          <template #sheet>
            <div class="ld-sheet__field" data-filter="type">
              <span class="ld-sheet__k">{{ t('admin.redeem.columns.type') }}</span>
              <Select :model-value="filters.type" :options="filterTypeOptions" :aria-label="t('admin.redeem.columns.type')" @update:model-value="setFilter('type', $event)" />
            </div>
            <div class="ld-sheet__field" data-filter="status">
              <span class="ld-sheet__k">{{ t('admin.redeem.columns.status') }}</span>
              <Select :model-value="filters.status" :options="filterStatusOptions" :aria-label="t('admin.redeem.columns.status')" @update:model-value="setFilter('status', $event)" />
            </div>
          </template>
          <template #tags>
            <UiChip v-for="chip in barChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeChip(chip.key)" />
          </template>
          <template #info>
            <span>{{ t('common.table.count', { n: pagination.total.toLocaleString() }) }}</span>
            <span v-if="searchNeedsEmail" class="cd-note" data-test="redeem-search-needs-email">{{ t('admin.redeemDesk.searchByEmail') }}</span>
          </template>
          <template #actions>
            <ListColumnSettings :columns="toggleableColumns" :is-visible="columnVisibility.isVisible" :at-default="columnVisibility.atDefault.value" test-id="redeem-columns" @toggle="columnVisibility.toggle" @reset="columnVisibility.reset" />
            <button v-if="toolItems.length" ref="phoneToolsRef" type="button" class="table-toolbar__icon-btn table-toolbar__icon" :aria-label="t('admin.commerceDesk.moreActions')" aria-haspopup="menu" :aria-expanded="toolsOpen ? 'true' : 'false'" @click="openTools(phoneToolsRef)">
              <Icon name="more" size="sm" />
            </button>
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <!-- From 768px the paper's first block: search, the type, the status; the tools on the right. -->
        <ListToolRow
          v-if="!phone"
          :search="searchQuery"
          :placeholder="searchPlaceholder"
          :range="pageRange"
          :sort-hint="null"
          @update:search="onSearchInput"
        >
          <span v-if="searchNeedsEmail" class="cd-note" data-test="redeem-search-needs-email">{{ t('admin.redeemDesk.searchByEmail') }}</span>
          <UiSegmented size="sm" :model-value="filters.type" :options="typeSegments" :aria-label="t('admin.redeem.columns.type')" data-test="redeem-type-seg" @update:model-value="setFilter('type', String($event))" />
          <Select size="sm" class="cd-filter" :model-value="filters.status" :options="filterStatusOptions" :aria-label="t('admin.redeem.columns.status')" data-filter="status" @update:model-value="setFilter('status', $event)" />
          <template #tools>
            <ListColumnSettings :columns="toggleableColumns" :is-visible="columnVisibility.isVisible" :at-default="columnVisibility.atDefault.value" test-id="redeem-columns" @toggle="columnVisibility.toggle" @reset="columnVisibility.reset" />
            <button v-if="toolItems.length" ref="toolsRef" type="button" class="ld-tool-icon" :aria-label="t('admin.commerceDesk.moreActions')" v-tip="t('admin.commerceDesk.moreActions')" aria-haspopup="menu" :aria-expanded="toolsOpen ? 'true' : 'false'" data-test="redeem-tools" @click="openTools(toolsRef)">
              <Icon name="more" size="sm" />
            </button>
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
          <DataTable
            :head-class="paper.headClass.value"
            ref="tableRef"
            :scroll-label="t('admin.redeem.title')"
            :columns="columns"
            :data="codes"
            :loading="loading"
            row-key="id"
            :row-class="rowClass"
            clickable-rows
            :server-side-sort="true"
            default-sort-key="id"
            default-sort-order="desc"
            class="redeem-table"
            :sticky-first-column="!phone"
            :sticky-actions-column="!phone"
            @sort="handleSort"
            @row-click="onRowClick"
          >
            <template #header-select>
              <label class="redeem-check">
                <input
                  data-test="select-all-codes"
                  type="checkbox"
                  class="ld-check"
                  :checked="allVisibleSelected"
                  :indeterminate="someVisibleSelected"
                  :disabled="!canIssue"
                  :aria-label="t('common.selectAll')"
                  @click.stop
                  @change="toggleSelectAllVisible($event)"
                />
              </label>
            </template>
            <template #cell-select="{ row }">
              <label class="redeem-check" @click.stop>
                <input
                  data-test="select-code"
                  type="checkbox"
                  class="ld-check"
                  :checked="selectedCodeIds.has(row.id)"
                  :disabled="!canIssue"
                  :aria-label="row.code"
                  @click.stop
                  @change="toggleSelectRow(row.id, $event)"
                />
              </label>
            </template>

            <template #cell-code="{ row }">
              <span class="cd-code cd-code--pill redeem-code" data-test="redeem-code">
                <span class="cd-code__t ld-c__p--strong">{{ row.code }}</span>
                <button
                  type="button"
                  class="cd-copy row-tool"
                  :class="{ 'is-done': copiedCode === row.code }"
                  :aria-label="copiedCode === row.code ? t('admin.redeem.copied') : t('keys.copyToClipboard')"
                  v-tip="copiedCode === row.code ? t('admin.commerceDesk.copied') : t('admin.commerceDesk.copy')"
                  data-test="redeem-copy"
                  @click="copyToClipboard(row.code)"
                >
                  <Icon :name="copiedCode === row.code ? 'check' : 'copy'" size="sm" />
                </button>
              </span>
            </template>

            <template #cell-id="{ row }">
              <span class="ld-num ld-muted" data-test="redeem-id">{{ row.id }}</span>
            </template>

            <template #cell-type="{ value }">
              <CategoryTag kind="redeemType" :value="value" data-test="redeem-type">{{ t('admin.redeem.types.' + value) }}</CategoryTag>
            </template>

            <!-- The value alone, right-aligned: an amount, a count of days or a concurrency step (the subscription's
                 group is a column of its own). -->
            <template #cell-value="{ value, row }">
              <span v-if="row.type === 'balance' || row.type === 'admin_balance'" class="ld-c__p ld-num ld-c__p--strong" :class="value < 0 ? 'ld-err' : value > 0 ? 'amt-paid' : ''" data-test="redeem-value">{{ moneyText(row.type, value) }}</span>
              <span v-else-if="row.type === 'subscription'" class="ld-c__p ld-num ld-c__p--strong" data-test="redeem-value">{{ row.validity_days || 30 }} {{ t('admin.redeem.days') }}</span>
              <span v-else-if="row.type === 'invitation'" class="ld-muted" data-test="redeem-value">—</span>
              <span v-else class="ld-c__p ld-num ld-c__p--strong" data-test="redeem-value">{{ value }}</span>
            </template>

            <!-- A subscription code's group, in its platform's ink; whole words, never inside its brackets. -->
            <template #cell-group="{ row }">
              <span v-if="row.type === 'subscription' && row.group" class="redeem-group" :data-pf="row.group.platform || undefined" data-test="redeem-group"><BreakText :text="row.group.name" kind="name" /></span>
              <CellEmpty v-else />
            </template>

            <template #cell-status="{ value }">
              <span class="ld-state" :class="{ 'is-quiet': value === 'unused' || value === 'used' }">
                <StatusDot :tone="statusTone(value)" />{{ t('admin.redeem.status.' + value) }}
              </span>
            </template>

            <!-- Who used it: the e-mail (it breaks before its "@" when the column is at its cap), or the user's id. -->
            <template #cell-used_by="{ row }">
              <BreakText v-if="row.user?.email" :text="row.user.email" kind="email" data-test="redeem-user" />
              <span v-else-if="row.used_by" data-test="redeem-user">{{ t('admin.redeem.userPrefix', { id: row.used_by }) }}</span>
              <CellEmpty v-else />
            </template>

            <!-- When: the time over its day. -->
            <template #cell-used_at="{ value }">
              <div v-if="value" class="ld-c" data-test="redeem-used-at">
                <span class="ld-c__p ld-num">{{ timeOf(value) }}</span>
                <span class="ld-c__s ld-num">{{ dayOf(value) }}</span>
              </div>
              <CellEmpty v-else />
            </template>

            <template #cell-expires_at="{ value, row }">
              <div v-if="value" class="ld-c" data-test="redeem-expires">
                <span class="ld-c__p ld-num" :class="row.status === 'expired' ? 'ld-err' : 'ld-muted'">{{ timeOf(value) }}</span>
                <span class="ld-c__s ld-num">{{ dayOf(value) }}</span>
              </div>
              <span v-else class="ld-muted">{{ t('admin.redeem.neverExpires') }}</span>
            </template>

            <template #cell-notes="{ row }">
              <BreakText v-if="row.notes" :text="row.notes" kind="name" class="redeem-notes" data-test="redeem-notes" />
              <CellEmpty v-else />
            </template>

            <template #cell-actions="{ row }">
              <div class="ld-ops">
                <button v-if="canIssue" type="button" class="ld-op cd-op--text cd-op--stack" :aria-label="`${t('common.edit')} ${row.code}`" data-test="row-edit" @click="openDrawer(row, 'edit')">
                  <Icon name="edit" size="sm" /><span class="cd-op__w">{{ t('common.edit') }}</span>
                </button>
                <button v-if="canManage && row.status === 'unused'" type="button" class="ld-op cd-op--text cd-op--stack cd-op--danger" :aria-label="`${t('common.delete')} ${row.code}`" data-test="row-delete" @click="handleDelete(row)">
                  <Icon name="trash" size="sm" /><span class="cd-op__w">{{ t('common.delete') }}</span>
                </button>
                <CellEmpty v-if="!canIssue && !(canManage && row.status === 'unused')" />
              </div>
            </template>
            <template #empty><p class="tbl-empty" data-test="table-empty">{{ t('admin.redeem.noCodes') }}</p></template>
          </DataTable>
        </div>
        <!-- The page scrolls (from 1024px, the table fitting its paper): the pager is the paper's foot. -->
        <Pagination v-if="paper.pageScroll.value && pagination.total > 0" class="ld-pager" :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>

      <template v-if="!paper.pageScroll.value && (pagination.total > 0 || loading)" #pagination>
        <Pagination :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </TablePageLayout>

    <UiMenu v-model:open="toolsOpen" :anchor="toolsAnchor" :items="toolItems" :aria-label="t('admin.commerceDesk.moreActions')" @select="onTool" />

    <RedeemDrawer
      v-model:open="drawer.open"
      v-model:tab="drawer.tab"
      :code="drawerCode"
      :ids="rowIds"
      :groups="subscriptionGroupOptions"
      :can-edit="canIssue"
      :can-delete="canManage"
      @navigate="(id: number) => (drawer.id = id)"
      @saved="loadCodes"
      @copy="copyToClipboard"
      @delete="(code: RedeemCode) => closeDrawerThen(() => handleDelete(code))"
    />

    <!-- Delete Confirmation Dialog -->
    <ConfirmDialog
      :show="showDeleteDialog"
      :title="t('admin.redeem.deleteCode')"
      :message="t('admin.redeem.deleteCodeConfirm')"
      :confirm-text="t('common.delete')"
      :cancel-text="t('common.cancel')"
      danger
      @confirm="confirmDelete"
      @cancel="showDeleteDialog = false"
    />

    <!-- Delete Unused Codes Dialog -->
    <ConfirmDialog
      :show="showDeleteUnusedDialog"
      :title="t('admin.redeem.deleteAllUnused')"
      :message="t('admin.redeem.deleteUnusedCountConfirm', { count: unusedSnapshot.length })"
      :confirm-text="t('admin.redeem.deleteAll')"
      :cancel-text="t('common.cancel')"
      danger
      @confirm="confirmDeleteUnused"
      @cancel="cancelDeleteUnused"
    />

    <!-- Generate: the type first, then what it needs, the code's own expiry and the count. -->
    <BaseDialog :show="showGenerateDialog" :title="t('admin.redeem.generateCodesTitle')" width="normal" @close="showGenerateDialog = false">
      <form id="redeem-generate-form" ref="generateFormRef" class="fd space-y-5" novalidate data-test="generate-form" @submit.prevent="handleGenerateCodes">
        <div class="fd-row" data-field="type">
          <label class="input-label">{{ t('admin.redeem.codeType') }}</label>
          <div>
            <UiSegmented :model-value="generateForm.type" :options="typeOptions" :aria-label="t('admin.redeem.codeType')" data-test="generate-type" @update:model-value="generateForm.type = $event as RedeemCodeType" />
            <p v-if="generateForm.type === 'invitation'" class="input-hint mt-2">{{ t('admin.redeem.invitationHint') }}</p>
          </div>
        </div>
        <div class="fd-row" v-if="generateForm.type !== 'subscription' && generateForm.type !== 'invitation'" data-field="value">
          <label class="input-label" for="redeem-generate-value">{{ generateForm.type === 'balance' ? t('admin.redeem.amount') : t('admin.redeem.columns.value') }}</label>
          <input
            id="redeem-generate-value"
            v-model.number="generateForm.value"
            type="number"
            :step="generateForm.type === 'balance' ? '0.01' : '1'"
            :min="generateForm.type === 'balance' ? '0.01' : '1'"
            class="input fd-num"
          />
          <FormIssueText :issues="issues" field="value" />
        </div>
        <template v-if="generateForm.type === 'subscription'">
          <div class="fd-row" data-field="group">
            <label class="input-label">{{ t('admin.redeem.selectGroup') }}</label>
            <Select v-model="generateForm.group_id" :options="subscriptionGroupOptions" :placeholder="t('admin.redeem.selectGroupPlaceholder')" :error="issues.is('group')" data-test="generate-group">
              <template #selected="{ option }">
                <GroupBadge
                  v-if="option"
                  :name="(option as unknown as GroupOption).label"
                  :platform="(option as unknown as GroupOption).platform"
                  :subscription-type="(option as unknown as GroupOption).subscriptionType"
                  :rate-multiplier="(option as unknown as GroupOption).rate"
                />
                <span v-else class="ld-muted">{{ t('admin.redeem.selectGroupPlaceholder') }}</span>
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
            <FormIssueText :issues="issues" field="group" data-test="generate-group-error" />
          </div>
          <div class="fd-row" data-field="validity">
            <label class="input-label" for="redeem-generate-validity">{{ t('admin.redeem.validityDays') }}</label>
            <input id="redeem-generate-validity" v-model.number="generateForm.validity_days" type="number" min="1" max="36500" class="input fd-num" />
            <FormIssueText :issues="issues" field="validity" />
          </div>
        </template>
        <div class="fd-row" data-field="expiry">
          <label class="input-label">{{ t('admin.redeem.codeExpiry') }}</label>
          <div class="grid gap-2">
            <UiSegmented :model-value="generateForm.expiry_option" :options="redeemCodeExpiryOptions" :aria-label="t('admin.redeem.codeExpiry')" data-test="generate-expiry" @update:model-value="generateForm.expiry_option = $event as RedeemCodeExpiryOption" />
            <input
              v-if="generateForm.expiry_option === 'custom'"
              v-model.number="generateForm.custom_expiry_days"
              type="number"
              min="1"
              max="3650"
              class="input fd-num"
              :aria-label="t('admin.redeem.customExpiryDays')"
              :placeholder="t('admin.redeem.customExpiryDays')"
              data-test="generate-custom-days"
            />
          </div>
          <FormIssueText :issues="issues" field="expiry" data-test="generate-expiry-error" />
        </div>
        <div class="fd-row" data-field="count">
          <label class="input-label" for="redeem-generate-count">{{ t('admin.redeem.count') }}</label>
          <input id="redeem-generate-count" v-model.number="generateForm.count" type="number" min="1" max="100" class="input fd-num" />
          <FormIssueText :issues="issues" field="count" />
        </div>
      </form>
      <template #footer>
        <div class="fd-foot">
          <button type="button" class="btn btn--secondary" @click="showGenerateDialog = false">{{ t('common.cancel') }}</button>
          <button type="submit" form="redeem-generate-form" :disabled="generating" class="btn btn--primary" data-test="generate-submit">
            {{ generating ? t('admin.redeem.generating') : t('admin.redeem.generate') }}
          </button>
        </div>
      </template>
    </BaseDialog>

    <!-- Batch update: each field is changed only when its box is ticked. -->
    <BaseDialog :show="showBatchUpdateDialog" :title="t('admin.redeem.batchUpdateTitle')" width="normal" @close="closeBatchUpdateDialog">
      <template #title>
        {{ t('admin.redeem.batchUpdateTitle') }}<span class="fd-title-n num">{{ t('admin.redeemDesk.batchCount', { n: selectedCount }) }}</span>
      </template>
      <form id="redeem-batch-form" ref="batchFormRef" data-test="batch-update-form" class="fd space-y-5" novalidate @submit.prevent="handleBatchUpdate">
        <div class="fd-row" data-field="status">
          <label class="input-label fd-pick">
            <input data-test="batch-field-status" v-model="batchUpdateForm.update_status" type="checkbox" class="ld-check" />
            {{ t('admin.redeem.batchFields.status') }}
          </label>
          <Select v-if="batchUpdateForm.update_status" v-model="batchUpdateForm.status" data-test="batch-status-select" :options="batchStatusOptions" />
          <span v-else class="fd-keep">{{ t('admin.redeemDesk.batchKeep') }}</span>
        </div>
        <div class="fd-row" data-field="expires">
          <label class="input-label fd-pick">
            <input v-model="batchUpdateForm.update_expires_at" type="checkbox" class="ld-check" data-test="batch-field-expires" />
            {{ t('admin.redeem.batchFields.expiresAt') }}
          </label>
          <div v-if="batchUpdateForm.update_expires_at" class="grid gap-2">
            <UiSegmented :model-value="batchUpdateForm.expires_mode" :options="batchExpiryModeOptions" :aria-label="t('admin.redeem.batchFields.expiresAt')" @update:model-value="batchUpdateForm.expires_mode = $event as 'clear' | 'custom'" />
            <template v-if="batchUpdateForm.expires_mode === 'custom'">
              <input v-model="batchUpdateForm.expires_at_local" type="datetime-local" class="input" :aria-label="t('admin.redeem.batchFields.expiresAt')" />
              <p class="input-hint">{{ t('admin.redeem.localTimeZoneHint', { timezone: browserTimeZone }) }}</p>
            </template>
            <FormIssueText :issues="issues" field="expires" />
          </div>
          <span v-else class="fd-keep">{{ t('admin.redeemDesk.batchKeep') }}</span>
        </div>
        <div class="fd-row" data-field="notes">
          <label class="input-label fd-pick">
            <input data-test="batch-field-notes" v-model="batchUpdateForm.update_notes" type="checkbox" class="ld-check" />
            {{ t('admin.redeem.batchFields.notes') }}
          </label>
          <textarea
            v-if="batchUpdateForm.update_notes"
            data-test="batch-notes-input"
            v-model="batchUpdateForm.notes"
            rows="3"
            class="input"
            :placeholder="t('admin.redeem.batchNotesPlaceholder')"
          ></textarea>
          <span v-else class="fd-keep">{{ t('admin.redeemDesk.batchKeep') }}</span>
        </div>
        <div class="fd-row" data-field="group">
          <label class="input-label fd-pick">
            <input v-model="batchUpdateForm.update_group_id" type="checkbox" class="ld-check" data-test="batch-field-group" />
            {{ t('admin.redeem.batchFields.group') }}
          </label>
          <Select v-if="batchUpdateForm.update_group_id" v-model="batchUpdateForm.group_id" :options="batchGroupOptions" :placeholder="t('admin.redeem.selectGroupPlaceholder')" />
          <span v-else class="fd-keep">{{ t('admin.redeemDesk.batchKeep') }}</span>
        </div>
      </form>
      <template #footer>
        <div class="fd-foot">
          <p class="fd-foot__msg" :class="{ 'is-err': !!batchMessage }" role="status" data-test="batch-message">{{ batchMessage }}</p>
          <button type="button" class="btn btn--secondary" @click="closeBatchUpdateDialog">{{ t('common.cancel') }}</button>
          <button data-test="batch-update-submit" type="submit" form="redeem-batch-form" :disabled="batchUpdating" class="btn btn--primary">
            {{ batchUpdating ? t('common.submitting') : t('admin.redeem.batchUpdate') }}
          </button>
        </div>
      </template>
    </BaseDialog>

    <!-- The generated codes: all of them, one per line, to copy or download. -->
    <BaseDialog :show="showResultDialog" :title="t('admin.redeem.generatedSuccessfully')" width="normal" @close="closeResultDialog">
      <template #title>
        {{ t('admin.redeem.generatedSuccessfully') }}<span class="fd-title-n num">{{ t('admin.redeemDesk.resultCount', { n: generatedCodes.length }) }}</span>
      </template>
      <textarea readonly :value="generatedCodesText" :style="{ height: textareaHeight }" class="input redeem-result" :aria-label="t('admin.redeem.codesCreated', { count: generatedCodes.length })" data-test="redeem-result"></textarea>
      <template #footer>
        <div class="fd-foot">
          <button type="button" class="btn btn--secondary" @click="copyGeneratedCodes">
            <Icon :name="copiedAll ? 'check' : 'copy'" size="sm" />
            {{ copiedAll ? t('admin.redeem.copied') : t('admin.redeem.copyAll') }}
          </button>
          <button type="button" class="btn btn--primary" @click="downloadGeneratedCodes">
            <Icon name="download" size="sm" />
            {{ t('admin.redeem.download') }}
          </button>
        </div>
      </template>
    </BaseDialog>
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * Redeem codes (batch 3 page guide §1, after the accounts page): the list on paper, the tool row (search, the type, the
 * status, the tools: export, delete all unused), two-line cells, a drawer per code (its facts and a quick edit through
 * the batch update of that one code), the bulk bar for the batch update, and the form dialogs: generate, batch update,
 * and the generated codes.
 */
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { useClipboard } from '@/composables/useClipboard'
import { useTableSelection } from '@/composables/useTableSelection'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { useTableViewport } from '@/composables/useTableViewport'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import { useFormIssues } from '@/composables/useFormIssues'
import FormIssueText from '@/components/desk/list/FormIssueText.vue'
import { adminAPI } from '@/api/admin'
import { formatListDateTime, getBrowserTimeZone, parseDateTimeLocalInput } from '@/utils/format'
import type { RedeemCode, RedeemCodeType, Group, GroupPlatform, SubscriptionType, BatchUpdateRedeemCodeFields } from '@/types'
import type { Column } from '@/components/common/types'
import type { MenuItem, SegmentedOption } from '@/components/ui/types'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Select from '@/components/common/Select.vue'
import GroupBadge from '@/components/common/GroupBadge.vue'
import BreakText from '@/components/common/BreakText.vue'
import GroupOptionItem from '@/components/common/GroupOptionItem.vue'
import StatusDot, { type StatusDotTone } from '@/components/common/StatusDot.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiBulkBar from '@/components/ui/UiBulkBar.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import AccountBarChips, { type BarChip } from '@/components/desk/AccountBarChips.vue'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import '@/components/desk/list/formDialog.css'
import '@/components/admin/rowTools.css'
import '@/components/admin/commerceDesk/commerceDesk.css'
import CategoryTag from '@/components/common/CategoryTag.vue'
import RedeemDrawer from '@/components/admin/redeem/RedeemDrawer.vue'
import type { RedeemDrawerTab } from '@/components/admin/redeem/redeemDrawer'
import { vTip } from '@/utils/tip'
import { useAdminPermission } from '@/composables/useAdminPermission'

const { t } = useI18n()
const appStore = useAppStore()
const { canManage, has } = useAdminPermission('redeem_codes')
// 生成兑换码、批量修改和按兑换码搜索需要“生成兑换码”权限；没有时只能按用户邮箱搜索
const hasIssue = computed(() => has('redeem_codes.issue'))
const canIssue = computed(() => canManage.value && hasIssue.value)
const { copiedKey: copiedCode, copyToClipboard: clipboardCopy } = useClipboard()
const browserTimeZone = getBrowserTimeZone()
const { phone, desktop } = useTableViewport()

type GroupOption = {
  value: number
  label: string
  description: string | null
  platform: GroupPlatform
  subscriptionType: SubscriptionType
  rate: number
}

const showGenerateDialog = ref(false)
const showResultDialog = ref(false)
const generatedCodes = ref<RedeemCode[]>([])
const subscriptionGroups = ref<Group[]>([])

// 订阅类型分组选项
const subscriptionGroupOptions = computed<GroupOption[]>(() => {
  return subscriptionGroups.value
    .filter((g) => g.subscription_type === 'subscription')
    .map((g) => ({
      value: g.id,
      label: g.name,
      description: g.description,
      platform: g.platform,
      subscriptionType: g.subscription_type,
      rate: g.rate_multiplier
    }))
})

const batchGroupOptions = computed(() => [{ value: null, label: t('admin.redeem.clearGroup') }, ...subscriptionGroupOptions.value])

const generatedCodesText = computed(() => generatedCodes.value.map((code) => code.code).join('\n'))

const textareaHeight = computed(() => {
  const lineCount = generatedCodes.value.length
  const lineHeight = 22
  const padding = 20
  return `${Math.min(Math.max(lineCount * lineHeight + padding, 64), 264)}px`
})

/** The copy key of the result dialog's "copy all" (a row's code is its own key). */
const GENERATED = 'generated-codes'
const copiedAll = computed(() => copiedCode.value === GENERATED)

const closeResultDialog = () => {
  showResultDialog.value = false
  generatedCodes.value = []
}

const copyGeneratedCodes = () => {
  void clipboardCopy(generatedCodesText.value, { key: GENERATED })
}

const downloadBlob = (blob: Blob, name: string) => {
  const url = window.URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.URL.revokeObjectURL(url)
}

const downloadGeneratedCodes = () => {
  downloadBlob(new Blob([generatedCodesText.value], { type: 'text/plain' }), `redeem-codes-${new Date().toISOString().split('T')[0]}.txt`)
}

const allColumns = computed<Column[]>(() => [
  { key: 'select', label: '', width: 44, align: 'center', class: '!px-0' },
  { key: 'code', label: t('admin.redeem.columns.code') },
  { key: 'id', label: t('admin.redeem.columns.id') },
  { key: 'type', label: t('admin.redeem.columns.type'), sortable: true },
  { key: 'value', label: t('admin.redeem.columns.value'), sortable: true, align: 'right' },
  { key: 'group', label: t('admin.redeem.columns.group'), wrap: 160 },
  { key: 'status', label: t('admin.redeem.columns.status'), sortable: true },
  { key: 'used_by', label: t('admin.redeem.columns.usedBy'), wrap: 180 },
  { key: 'used_at', label: t('admin.redeem.columns.usedAt'), sortable: true },
  { key: 'expires_at', label: t('admin.redeem.columns.expiresAt'), sortable: true },
  { key: 'notes', label: t('admin.redeem.columns.notes'), wrap: 160 },
  { key: 'actions', label: t('admin.redeem.columns.actions'), align: 'right' }
])

/** The check boxes, the code and the actions always show; the rest can be hidden (the id and the group are, by default). */
const PINNED_COLUMNS = new Set(['select', 'code', 'actions'])
const REDEEM_HIDDEN_COLUMNS_KEY = 'redeem-hidden-columns'
const toggleableColumns = computed(() => allColumns.value.filter((column) => !PINNED_COLUMNS.has(column.key)))
const columnVisibility = useColumnVisibility({
  keys: computed(() => toggleableColumns.value.map((column) => column.key)),
  wide: { storageKey: REDEEM_HIDDEN_COLUMNS_KEY, defaultHidden: ['id', 'group'] },
  narrow: { storageKey: `${REDEEM_HIDDEN_COLUMNS_KEY}-narrow`, defaultHidden: ['id', 'group'] }
})
const columns = computed<Column[]>(() =>
  allColumns.value.filter((column) => PINNED_COLUMNS.has(column.key) || columnVisibility.isVisible(column.key))
)

/** A time over its day: two short lines instead of one long one (as the risk-control and affiliate lists). */
const timeOf = (value: string) => formatListDateTime(value).split(' ').pop() ?? ''
const dayOf = (value: string) => formatListDateTime(value).split(' ').slice(0, -1).join(' ')

const typeOptions = computed<SegmentedOption<RedeemCodeType>[]>(() => [
  { value: 'balance', label: t('admin.redeem.balance') },
  { value: 'concurrency', label: t('admin.redeem.concurrency') },
  { value: 'subscription', label: t('admin.redeem.subscription') },
  { value: 'invitation', label: t('admin.redeem.invitation') }
])
const typeSegments = computed<SegmentedOption<string>[]>(() => [{ value: '', label: t('admin.redeemDesk.allTypes') }, ...typeOptions.value])

const filterTypeOptions = computed(() => [
  { value: '', label: t('admin.redeem.allTypes') },
  { value: 'balance', label: t('admin.redeem.balance') },
  { value: 'concurrency', label: t('admin.redeem.concurrency') },
  { value: 'subscription', label: t('admin.redeem.subscription') },
  { value: 'invitation', label: t('admin.redeem.invitation') }
])

const filterStatusOptions = computed(() => [
  { value: '', label: t('admin.redeem.allStatus') },
  { value: 'unused', label: t('admin.redeem.unused') },
  { value: 'used', label: t('admin.redeem.used') },
  { value: 'expired', label: t('admin.redeem.status.expired') },
  { value: 'disabled', label: t('admin.redeem.status.disabled') }
])

const batchStatusOptions = computed(() => [
  { value: 'unused', label: t('admin.redeem.status.unused') },
  { value: 'disabled', label: t('admin.redeem.status.disabled') }
])

const batchExpiryModeOptions = computed<SegmentedOption<'clear' | 'custom'>[]>(() => [
  { value: 'clear', label: t('admin.redeem.neverExpires') },
  { value: 'custom', label: t('admin.redeem.customExpiry') }
])

/**
 * A balance code's amount in dollars, two decimals; an admin's balance adjustment (a ledger record, eight decimals
 * kept) keeps the digits it has, at least two.
 */
const moneyText = (type: string, value: number) => {
  if (type !== 'admin_balance') return `$${value.toFixed(2)}`
  const [whole, fraction = ''] = Math.abs(value).toFixed(8).replace(/0+$/, '').split('.')
  return `${value < 0 ? '−' : ''}$${whole}.${fraction.padEnd(2, '0')}`
}

/** Unused and used read quiet; expired takes the amber, disabled the hollow ring. */
const statusTone = (status: string): StatusDotTone =>
  status === 'unused' ? 'ok' : status === 'used' ? 'observe' : status === 'expired' ? 'back' : 'off'

const codes = ref<RedeemCode[]>([])
const loading = ref(false)
const generating = ref(false)
const batchUpdating = ref(false)
const searchQuery = ref('')
const searchNeedsEmail = computed(() => !hasIssue.value && searchQuery.value.trim() !== '' && !searchQuery.value.includes('@'))
const searchPlaceholder = computed(() => (hasIssue.value ? t('admin.redeemDesk.search') : t('admin.operatorAccess.searchByEmail')))
const filters = reactive({
  type: '',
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
const syncedAt = ref<number | null>(null)

let abortController: AbortController | null = null

const showDeleteDialog = ref(false)
const showDeleteUnusedDialog = ref(false)
const showBatchUpdateDialog = ref(false)
const deletingCode = ref<RedeemCode | null>(null)

const {
  selectedSet: selectedCodeIds,
  selectedCount,
  allVisibleSelected,
  select,
  deselect,
  clear: clearSelectedCodes,
  toggleVisible
} = useTableSelection<RedeemCode>({
  rows: codes,
  getId: (code) => code.id
})
/** Some but not all of this page's rows ticked: the header box shows half checked. */
const someVisibleSelected = computed(() => !allVisibleSelected.value && codes.value.some((code) => selectedCodeIds.value.has(code.id)))

const batchUpdateForm = reactive({
  update_status: false,
  status: 'disabled' as 'unused' | 'disabled',
  update_expires_at: false,
  expires_mode: 'clear' as 'clear' | 'custom',
  expires_at_local: '',
  update_notes: false,
  notes: '',
  update_group_id: false,
  group_id: null as number | null
})
const batchMessage = ref('')

type RedeemCodeExpiryOption = 'never' | '1' | '3' | '7' | 'custom'

const redeemCodeExpiryOptions = computed<SegmentedOption<RedeemCodeExpiryOption>[]>(() => [
  { value: 'never', label: t('admin.redeem.neverExpires') },
  { value: '1', label: t('admin.redeem.expiryPresetDays', { days: 1 }) },
  { value: '3', label: t('admin.redeem.expiryPresetDays', { days: 3 }) },
  { value: '7', label: t('admin.redeem.expiryPresetDays', { days: 7 }) },
  { value: 'custom', label: t('admin.redeem.customExpiry') }
])

const generateForm = reactive({
  type: 'balance' as RedeemCodeType,
  value: 10,
  count: 1,
  group_id: null as number | null,
  validity_days: 30,
  expiry_option: 'never' as RedeemCodeExpiryOption,
  custom_expiry_days: 7
})

// 监听类型变化，邀请码类型时自动设置 value 为 0
watch(
  () => generateForm.type,
  (newType) => {
    issues.clear()
    if (newType === 'invitation') {
      generateForm.value = 0
    } else if (generateForm.value === 0) {
      generateForm.value = 10
    }
  }
)

// ---- In-place checks of the two form dialogs ----
const generateFormRef = ref<HTMLElement | null>(null)
const batchFormRef = ref<HTMLElement | null>(null)
const issues = useFormIssues({
  root: () => (showBatchUpdateDialog.value ? batchFormRef.value : generateFormRef.value),
  fallback: (message) => appStore.showError(message)
})
// A Select's list is outside the field, so choosing a group or the expiry option clears the field's message here.
watch(() => [generateForm.group_id, generateForm.expiry_option], () => issues.clear())

const buildRedeemQueryFilters = () => ({
  type: (filters.type || undefined) as RedeemCodeType | undefined,
  status: (filters.status || undefined) as 'used' | 'expired' | 'unused' | 'disabled' | undefined,
  search: (searchNeedsEmail.value ? '' : searchQuery.value) || undefined,
  sort_by: sortState.sort_by,
  sort_order: sortState.sort_order
})

const loadCodes = async () => {
  if (abortController) {
    abortController.abort()
  }
  const currentController = new AbortController()
  abortController = currentController
  loading.value = true
  try {
    const response = await adminAPI.redeem.list(pagination.page, pagination.page_size, buildRedeemQueryFilters(), {
      signal: currentController.signal
    })
    if (currentController.signal.aborted) {
      return
    }
    codes.value = response.items
    pagination.total = response.total
    pagination.pages = response.pages
    syncedAt.value = Date.now()
  } catch (error: any) {
    if (currentController.signal.aborted || error?.name === 'AbortError' || error?.code === 'ERR_CANCELED') {
      return
    }
    appStore.showError(t('admin.redeem.failedToLoad'))
    console.error('Error loading redeem codes:', error)
  } finally {
    if (abortController === currentController && !currentController.signal.aborted) {
      loading.value = false
      abortController = null
    }
  }
}

let searchTimeout: ReturnType<typeof setTimeout>
const handleSearch = () => {
  clearTimeout(searchTimeout)
  searchTimeout = setTimeout(() => {
    if (searchNeedsEmail.value) return
    pagination.page = 1
    toList()
    loadCodes()
  }, 300)
}
const onSearchInput = (value: string) => {
  searchQuery.value = value
  handleSearch()
}

const handlePageChange = (page: number) => {
  pagination.page = page
  toList()
  loadCodes()
}

const handlePageSizeChange = (pageSize: number) => {
  pagination.page_size = pageSize
  pagination.page = 1
  toList()
  loadCodes()
}

const handleSort = (key: string, order: 'asc' | 'desc') => {
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  loadCodes()
}

// ---- Filters: the tool row's (or the phone sheet's) type and status, shown as chips in the bar ----
const setFilter = (key: 'type' | 'status', value: unknown) => {
  const next = String(value ?? '')
  if (filters[key] === next) return
  filters[key] = next
  pagination.page = 1
  toList()
  loadCodes()
}
const clearFilters = () => {
  filters.type = ''
  filters.status = ''
  pagination.page = 1
  toList()
  loadCodes()
}
const barChips = computed<BarChip[]>(() => {
  const chips: BarChip[] = []
  if (filters.type) chips.push({ key: 'type', label: t('admin.redeem.columns.type'), value: t('admin.redeem.types.' + filters.type) })
  if (filters.status) chips.push({ key: 'status', label: t('admin.redeem.columns.status'), value: t('admin.redeem.status.' + filters.status) })
  return chips
})
const removeChip = (key: string) => setFilter(key as 'type' | 'status', '')

// ---- The bar: "updated at" and the bulk bar ----
const barStamp = computed(() => (syncedAt.value === null ? null : stampTime(new Date(syncedAt.value))))
const bulkOn = computed(() => canIssue.value && selectedCount.value > 0)
const pageRange = computed(() => {
  const count = codes.value.length
  const from = count ? (pagination.page - 1) * pagination.page_size + 1 : 0
  return { from, to: count ? from + count - 1 : 0, total: pagination.total }
})

// ---- The tools ("more actions"): export, delete all unused (while the list shows the unused ones) ----
const toolsRef = ref<HTMLElement | null>(null)
const phoneToolsRef = ref<HTMLElement | null>(null)
const toolsAnchor = ref<HTMLElement | null>(null)
const toolsOpen = ref(false)
const openTools = (anchor: HTMLElement | null) => {
  toolsAnchor.value = anchor
  toolsOpen.value = !toolsOpen.value
}
const toolItems = computed<MenuItem[]>(() => {
  const items: MenuItem[] = []
  if (has('data.export') && hasIssue.value) items.push({ key: 'export', label: t('admin.redeem.exportCsv'), icon: 'download' })
  if (canManage.value && filters.status === 'unused') items.push({ key: 'deleteUnused', label: t('admin.redeem.deleteAllUnused'), icon: 'trash', danger: true, separator: items.length > 0 })
  return items
})
const onTool = (item: MenuItem) => {
  if (item.key === 'export') void handleExportCodes()
  else if (item.key === 'deleteUnused') void openDeleteUnused()
}

// ---- The paper: from 1024px the page scrolls and the header sticks under the bar while the table fits ----
const tableAreaRef = ref<HTMLElement | null>(null)
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => (tableRef.value as { tableWrapperEl?: HTMLElement } | null)?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(columns.value) })
const toList = () => paper.scrollToList(() => (tableRef.value as { scrollToTop?: () => void } | null)?.scrollToTop?.())

// ---- The drawer: a row opens it, the row stays marked; previous / next walk the page's rows ----
const drawer = reactive<{ open: boolean; id: number | null; tab: RedeemDrawerTab }>({ open: false, id: null, tab: 'overview' })
const drawerCode = computed(() => (drawer.id === null ? null : codes.value.find((code) => code.id === drawer.id) ?? null))
const rowIds = computed(() => codes.value.map((code) => code.id))
const rowClass = (row: RedeemCode) => ({ 'is-active': drawer.open && drawer.id === row.id })
const openDrawer = (row: RedeemCode, tab: RedeemDrawerTab = 'overview') => {
  drawer.id = row.id
  drawer.tab = tab
  drawer.open = true
}
const closeDrawerThen = (next: () => void) => {
  drawer.open = false
  next()
}
/** A click on a control in a row (a check box, a button) is that control's, not the row's. */
let rowClickOnControl = false
const noteRowClickTarget = (event: MouseEvent) => {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [data-stop]')
}
const onRowClick = (row: RedeemCode) => {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  openDrawer(row)
}

const toggleSelectRow = (id: number, event: Event) => {
  const target = event.target as HTMLInputElement
  if (target.checked) {
    select(id)
    return
  }
  deselect(id)
}

const toggleSelectAllVisible = (event: Event) => {
  const target = event.target as HTMLInputElement
  toggleVisible(target.checked)
}

const getRedeemCodeExpiresInDays = () => {
  if (generateForm.expiry_option === 'never') {
    return undefined
  }
  if (generateForm.expiry_option === 'custom') {
    if (!Number.isFinite(generateForm.custom_expiry_days) || generateForm.custom_expiry_days < 1) {
      return null
    }
    return Math.floor(generateForm.custom_expiry_days)
  }
  return Number(generateForm.expiry_option)
}

const toDatetimeLocalInputValue = (date: Date) => {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const resetBatchUpdateForm = () => {
  batchUpdateForm.update_status = false
  batchUpdateForm.status = 'disabled'
  batchUpdateForm.update_expires_at = false
  batchUpdateForm.expires_mode = 'clear'
  batchUpdateForm.expires_at_local = toDatetimeLocalInputValue(new Date(Date.now() + 24 * 60 * 60 * 1000))
  batchUpdateForm.update_notes = false
  batchUpdateForm.notes = ''
  batchUpdateForm.update_group_id = false
  batchUpdateForm.group_id = null
  batchMessage.value = ''
}

const openBatchUpdateDialog = () => {
  if (selectedCount.value === 0) {
    appStore.showInfo(t('admin.redeem.selectCodesFirst'))
    return
  }
  resetBatchUpdateForm()
  issues.clear()
  showBatchUpdateDialog.value = true
}

const closeBatchUpdateDialog = () => {
  showBatchUpdateDialog.value = false
}
watch(() => [batchUpdateForm.update_status, batchUpdateForm.update_expires_at, batchUpdateForm.update_notes, batchUpdateForm.update_group_id], () => (batchMessage.value = ''))

const buildBatchUpdateFields = (): BatchUpdateRedeemCodeFields | null => {
  const fields: BatchUpdateRedeemCodeFields = {}

  if (batchUpdateForm.update_status) {
    fields.status = batchUpdateForm.status
  }
  if (batchUpdateForm.update_expires_at) {
    if (batchUpdateForm.expires_mode === 'clear') {
      fields.expires_at = null
    } else {
      const expiresAt = parseDateTimeLocalInput(batchUpdateForm.expires_at_local)
      if (expiresAt === null) {
        issues.fail('expires', t('admin.redeem.expiryDateRequired'))
        return null
      }
      fields.expires_at = new Date(expiresAt * 1000).toISOString()
    }
  }
  if (batchUpdateForm.update_notes) {
    fields.notes = batchUpdateForm.notes
  }
  if (batchUpdateForm.update_group_id) {
    fields.group_id = batchUpdateForm.group_id == null ? null : Number(batchUpdateForm.group_id)
  }

  return Object.keys(fields).length > 0 ? fields : null
}

const openGenerate = () => {
  issues.clear()
  showGenerateDialog.value = true
}

const handleGenerateCodes = async () => {
  if (generateForm.type !== 'subscription' && generateForm.type !== 'invitation') {
    const min = generateForm.type === 'balance' ? 0.01 : 1
    if (!Number.isFinite(generateForm.value) || generateForm.value < min) {
      issues.fail('value', t('admin.redeemDesk.valueRequired'))
      return
    }
  }
  // 订阅类型必须选择分组
  if (generateForm.type === 'subscription') {
    if (!generateForm.group_id) {
      issues.fail('group', t('admin.redeem.groupRequired'))
      return
    }
    if (!Number.isFinite(generateForm.validity_days) || generateForm.validity_days < 1 || generateForm.validity_days > 36500) {
      issues.fail('validity', t('admin.redeemDesk.validityRequired'))
      return
    }
  }

  const expiresInDays = getRedeemCodeExpiresInDays()
  if (expiresInDays === null || (expiresInDays !== undefined && expiresInDays > 3650)) {
    issues.fail('expiry', t('admin.redeem.expiryDaysRequired'))
    return
  }
  if (!Number.isInteger(generateForm.count) || generateForm.count < 1 || generateForm.count > 100) {
    issues.fail('count', t('admin.redeemDesk.countRequired'))
    return
  }

  generating.value = true
  try {
    const result = await adminAPI.redeem.generate(
      generateForm.count,
      generateForm.type,
      generateForm.value,
      generateForm.type === 'subscription' ? generateForm.group_id : undefined,
      generateForm.type === 'subscription' ? generateForm.validity_days : undefined,
      expiresInDays
    )
    showGenerateDialog.value = false
    generatedCodes.value = result
    showResultDialog.value = true
    // 重置表单
    generateForm.group_id = null
    generateForm.validity_days = 30
    generateForm.expiry_option = 'never'
    generateForm.custom_expiry_days = 7
    loadCodes()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.redeem.failedToGenerate'))
    console.error('Error generating codes:', error)
  } finally {
    generating.value = false
  }
}

const copyToClipboard = (text: string) => {
  void clipboardCopy(text)
}

const handleExportCodes = async () => {
  try {
    const blob = await adminAPI.redeem.exportCodes(buildRedeemQueryFilters())
    downloadBlob(blob, `redeem-codes-${new Date().toISOString().split('T')[0]}.csv`)
    appStore.showSuccess(t('admin.redeem.codesExported'))
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.redeem.failedToExport'))
    console.error('Error exporting codes:', error)
  }
}

const handleDelete = (code: RedeemCode) => {
  deletingCode.value = code
  showDeleteDialog.value = true
}

const confirmDelete = async () => {
  if (!deletingCode.value) return

  try {
    await adminAPI.redeem.delete(deletingCode.value.id)
    appStore.showSuccess(t('admin.redeem.codeDeleted'))
    showDeleteDialog.value = false
    deletingCode.value = null
    loadCodes()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.redeem.failedToDelete'))
    console.error('Error deleting code:', error)
  }
}

// ---- Delete all unused: every page is listed before asking, and the codes are listed again by status when confirmed,
// so only the ones still unused are sent (the server deletes by id alone). The answer tells deleted / skipped / left.
const UNUSED_PAGE_SIZE = 1000
const unusedSnapshot = ref<number[]>([])
let deleteUnusedBusy = false
const listAllUnusedIds = async (): Promise<number[]> => {
  const ids = new Set<number>()
  for (let page = 1; ; page++) {
    const res = await adminAPI.redeem.list(page, UNUSED_PAGE_SIZE, { status: 'unused' })
    const items = res.items ?? []
    for (const code of items) ids.add(code.id)
    if (!items.length || page >= (res.pages || Math.ceil(res.total / UNUSED_PAGE_SIZE))) break
  }
  return [...ids]
}
const openDeleteUnused = async () => {
  if (deleteUnusedBusy) return
  deleteUnusedBusy = true
  try {
    const ids = await listAllUnusedIds()
    if (!ids.length) {
      appStore.showInfo(t('admin.redeem.noUnusedCodes'))
      return
    }
    unusedSnapshot.value = ids
    showDeleteUnusedDialog.value = true
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.redeem.failedToDeleteUnused'))
    console.error('Error listing unused codes:', error)
  } finally {
    deleteUnusedBusy = false
  }
}
const cancelDeleteUnused = () => {
  showDeleteUnusedDialog.value = false
  unusedSnapshot.value = []
}
const confirmDeleteUnused = async () => {
  if (deleteUnusedBusy) return
  deleteUnusedBusy = true
  const listed = unusedSnapshot.value
  try {
    const stillUnused = new Set(await listAllUnusedIds())
    const targets = listed.filter((id) => stillUnused.has(id))
    let deleted = 0
    for (let from = 0; from < targets.length; from += UNUSED_PAGE_SIZE) {
      deleted += (await adminAPI.redeem.batchDelete(targets.slice(from, from + UNUSED_PAGE_SIZE))).deleted
    }
    const remaining = (await adminAPI.redeem.list(1, 1, { status: 'unused' })).total
    const message = t('admin.redeem.unusedCleanupDone', { deleted, skipped: listed.length - deleted, remaining })
    if (deleted) appStore.showSuccess(message)
    else appStore.showInfo(message)
    cancelDeleteUnused()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.redeem.failedToDeleteUnused'))
    console.error('Error deleting unused codes:', error)
  } finally {
    deleteUnusedBusy = false
    loadCodes()
  }
}

const handleBatchUpdate = async () => {
  const ids = Array.from(selectedCodeIds.value)
  if (ids.length === 0) {
    appStore.showInfo(t('admin.redeem.selectCodesFirst'))
    return
  }

  const hasSelectedFields =
    batchUpdateForm.update_status || batchUpdateForm.update_expires_at || batchUpdateForm.update_notes || batchUpdateForm.update_group_id
  if (!hasSelectedFields) {
    // Not one field's fault: told in the footer, beside the button.
    batchMessage.value = t('admin.redeem.noBatchFieldsSelected')
    return
  }

  const fields = buildBatchUpdateFields()
  if (!fields) {
    return
  }

  batchUpdating.value = true
  try {
    const result = await adminAPI.redeem.batchUpdate(ids, fields)
    appStore.showSuccess(t('admin.redeem.batchUpdateSuccess', { count: result.updated }))
    showBatchUpdateDialog.value = false
    clearSelectedCodes()
    loadCodes()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.redeem.failedToBatchUpdate'))
    console.error('Error batch updating codes:', error)
  } finally {
    batchUpdating.value = false
  }
}

// 加载订阅类型分组
const loadSubscriptionGroups = async () => {
  try {
    const groups = await adminAPI.groups.getAll()
    subscriptionGroups.value = groups
  } catch (error) {
    console.error('Error loading subscription groups:', error)
  }
}

onMounted(() => {
  loadCodes()
  loadSubscriptionGroups()
})

onUnmounted(() => {
  clearTimeout(searchTimeout)
  abortController?.abort()
})
</script>

<style scoped>
.redeem-table {
  --select-col-width: 44px;
}
/* A check box's label fills its column; on touch it is 40px high, its extra height taken from the cell's padding
   so the row keeps its height. */
.redeem-check {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
/* Let the entire code scroll with the table on a phone. */
.redeem-code {
  white-space: nowrap;
}
.redeem-code .cd-code__t {
  overflow-wrap: normal;
  /* The code face (Geist Mono: fx-typeset's "码", for real identifiers): every code the same width, so the column is
     one width whatever the codes on the page (--font-mono is the figures' Inter Tight there). */
  font-family: var(--tp-code, var(--font-mono));
}
.redeem-notes {
  color: var(--ink-2);
}
/* The subscription's group in its platform's ink (theme/accents.css). */
.redeem-group[data-pf] {
  color: var(--pf-ink);
}
@media (pointer: coarse) {
  .redeem-check {
    position: relative;
  }
  .redeem-check::after {
    content: '';
    position: absolute;
    inset: -12px 0;
  }
}
.cd-filter {
  width: 128px;
}
.redeem-result {
  width: 100%;
  min-height: 64px;
  resize: none;
  font-family: var(--font-mono);
  font-size: var(--fs-small);
  line-height: 22px;
}
</style>
