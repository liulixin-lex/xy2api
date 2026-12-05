<template>
  <AppLayout>
    <!-- The floating bar (list page type): refresh, the usage guide (a reading page in a dialog) and the one primary
         action; the chosen filters as chips from 768px; the bulk bar in place of all that while jobs are ticked. -->
    <PageBar :bulk="selectedJobIds.size > 0" @clear-bulk="clearSelection">
      <template v-if="!phone && filterTags.length" #filters>
        <UiChip v-for="c in filterTags" :key="c.key" :label="c.label" :value="c.text" tone="accent" @remove="removeFilterTag(c.key)" />
      </template>
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :loading="loadingKeys || loadingJobs" :label="t('common.refresh')" data-testid="batch-refresh" @click="refreshPage" />
        <UiButton variant="secondary" icon="book" :icon-only="phone" :label="t('batchImage.actions.usageGuide')" data-testid="batch-guide" @click="showGuideModal = true" />
        <UiButton variant="primary" icon="plus" :icon-only="phone" :label="t('batchImage.actions.createJob')" data-testid="batch-create" @click="openCreateModal" />
      </template>
      <template v-if="selectedJobIds.size" #bulk>
        <UiBulkBar :count="selectedJobIds.size" data-test="batch-bulk-bar" @clear="clearSelection">
          <button type="button" class="btn btn--secondary btn--sm" :disabled="bulkDownloading || selectedDownloadableRows.length === 0" data-test="batch-bulk-download" @click="downloadSelectedJobs">
            <Icon :name="bulkDownloading ? 'refresh' : 'download'" size="sm" :class="{ 'animate-spin': bulkDownloading }" />{{ t('batchImage.actions.downloadSelected') }}
          </button>
          <button type="button" class="btn btn--ghost btn--sm bd-danger" :disabled="bulkDeleting || selectedDeletableRows.length === 0" data-test="batch-bulk-delete" @click="deleteSelectedJobs">
            <Icon :name="bulkDeleting ? 'refresh' : 'trash'" size="sm" :class="{ 'animate-spin': bulkDeleting }" />{{ t('batchImage.actions.deleteRecords') }}
          </button>
        </UiBulkBar>
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the toolbar's phone form; the key, the state and the download state in its bottom
           sheet, the chosen ones as tags, the page's range beside them. -->
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="filterTags.filter((c) => c.key !== 'search').length" @clear-filters="resetFilters">
          <template #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ t('batchImage.filters.searchTaskName') }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input :value="filters.taskName" type="search" :placeholder="t('batchImage.filters.searchTaskName')" class="table-toolbar__input" data-test="batch-search" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
            </label>
          </template>
          <template #sheet>
            <div class="bd-sheet__field" data-filter="key">
              <span class="bd-sheet__k">{{ t('batchImage.columns.apiKey') }}</span>
              <Select :model-value="filters.apiKeyId" :options="apiKeyFilterOptions" :aria-label="t('batchImage.columns.apiKey')" @update:model-value="setFilter('apiKeyId', $event)" />
            </div>
            <div class="bd-sheet__field" data-filter="status">
              <span class="bd-sheet__k">{{ t('common.status') }}</span>
              <Select :model-value="filters.status" :options="statusFilterOptions" :aria-label="t('common.status')" @update:model-value="setFilter('status', $event)" />
            </div>
            <div class="bd-sheet__field" data-filter="downloaded">
              <span class="bd-sheet__k">{{ t('batchImage.columns.downloadStatus') }}</span>
              <Select :model-value="filters.downloaded" :options="downloadFilterOptions" :aria-label="t('batchImage.columns.downloadStatus')" @update:model-value="setFilter('downloaded', $event)" />
            </div>
          </template>
          <template #tags>
            <UsageFilterTags :tags="filterTags" @remove="removeFilterTag" />
          </template>
          <template #info>
            <span class="num" data-test="list-range">{{ rangeText }}</span>
          </template>
          <template #actions>
            <ListColumnSettings :columns="toggleableColumns" :is-visible="columnVisibility.isVisible" :at-default="columnVisibility.atDefault.value" test-id="batch-columns" @toggle="columnVisibility.toggle" @reset="columnVisibility.reset" />
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <!-- From 768px the paper's first block (the list desk's tool row): search, the key, the state and the download
             state, the page's range. The list counts by cursor (no total), so the range reads "1–20" while a next page
             exists. -->
        <ListToolRow
          v-if="!phone"
          :search="filters.taskName"
          :placeholder="t('batchImage.filters.searchTaskName')"
          :range="pageRange"
          @update:search="onSearchInput"
        >
          <Select size="sm" class="bd-filter bd-filter--key" :model-value="filters.apiKeyId" :options="apiKeyFilterOptions" :aria-label="t('batchImage.columns.apiKey')" data-filter="key" @update:model-value="setFilter('apiKeyId', $event)" />
          <Select size="sm" class="bd-filter" :model-value="filters.status" :options="statusFilterOptions" :aria-label="t('common.status')" data-filter="status" @update:model-value="setFilter('status', $event)" />
          <Select size="sm" class="bd-filter" :model-value="filters.downloaded" :options="downloadFilterOptions" :aria-label="t('batchImage.columns.downloadStatus')" data-filter="downloaded" @update:model-value="setFilter('downloaded', $event)" />
          <template #tools>
            <ListColumnSettings :columns="toggleableColumns" :is-visible="columnVisibility.isVisible" :at-default="columnVisibility.atDefault.value" test-id="batch-columns" @toggle="columnVisibility.toggle" @reset="columnVisibility.reset" />
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
          <DataTable
            :head-class="paper.headClass.value"
            ref="jobsTableRef"
            class="batch-jobs-table"
            :scroll-label="t('batchImageGuide.title')"
            :columns="columns"
            :data="visibleBatchJobs"
            :loading="loadingKeys || loadingJobs"
            :row-class="jobRowClass"
            clickable-rows
            :sticky-first-column="!phone"
            selectable
            row-key="id"
            :selected-keys="selectedKeys"
            :selection-label="jobSelectionLabel"
            :actions-count="phone ? 1 : 2"
            :expandable-actions="false"
            @update:selected-keys="onSelectionChange"
            @row-click="onRowClick"
          >
            <!-- Round 18 (G1): the header's label starts where the names do, after the expander's slot. -->
            <template #header-id>
              <span class="bd-head-name" :class="{ 'has-lead': listHasParents }" data-test="batch-head-name">{{ t('batchImage.columns.taskName') }}</span>
            </template>
            <template #cell-id="{ row }">
              <div class="bd-task" :class="{ 'is-child': row.is_child, 'has-lead': listHasParents }" data-test="batch-task">
                <button
                  v-if="row.child_count > 0 && !row.is_child"
                  type="button"
                  class="bd-expand"
                  :aria-label="expandedParentIds.has(row.id) ? t('batchImage.list.collapseChildren') : t('batchImage.list.expandChildren', { n: row.child_count }, row.child_count)"
                  :aria-expanded="expandedParentIds.has(row.id) ? 'true' : 'false'"
                  v-tip="expandedParentIds.has(row.id) ? t('batchImage.list.collapseChildren') : t('batchImage.list.expandChildren', { n: row.child_count }, row.child_count)"
                  data-test="batch-expand"
                  @click.stop="toggleChildRows(row.id)"
                >
                  <Icon :name="expandedParentIds.has(row.id) ? 'chevronDown' : 'chevronRight'" size="xs" />
                </button>
                <BreakText :text="taskTitle(row)" kind="name" class="bd-task__name" :class="{ 'is-unnamed': !row.task_name }" data-test="batch-task-name" />
              </div>
            </template>

            <!-- When it was created: the time over its day. -->
            <template #cell-created_at="{ row }">
              <div class="ld-c" data-test="batch-created">
                <span class="ld-c__p ld-num">{{ timeOf(row.created_at) }}</span>
                <span class="ld-c__s ld-num">{{ dayOf(row.created_at) }}</span>
              </div>
            </template>

            <!-- Retry count on a parent and the parent ID on a retry, including parents on another page. -->
            <template #cell-children="{ row }">
              <span v-if="row.child_count > 0 && !row.is_child" class="ld-num" data-test="batch-children">{{ row.child_count }}</span>
              <span v-else-if="row.parent_batch_id" class="ld-muted" v-tip="`${t('batchImage.list.parentTask')} ${row.parent_batch_id}`" :data-parent="row.parent_batch_id" data-test="batch-child-mark"><BreakText :text="row.parent_batch_id" kind="slug" /></span>
              <CellEmpty v-else />
            </template>

            <template #cell-model="{ row }">
              <span data-test="batch-model">{{ row.model }}</span>
            </template>

            <!-- The key the job went out with: whole words, wrapping inside the column's cap after a "-" or "_". -->
            <template #cell-api_key="{ row }">
              <BreakText v-if="row.api_key_name" :text="row.api_key_name" kind="slug" data-test="batch-key" />
              <span v-else class="ld-muted" data-test="batch-key">{{ t('batchImage.list.keyNotRecorded') }}</span>
            </template>

            <template #cell-status="{ row }">
              <span class="ld-state" :class="{ 'is-quiet': jobTone(displayJob(row)) === 'ok' }">
                <StatusDot :tone="jobTone(displayJob(row))" />{{ statusLabel(displayJob(row)) }}
              </span>
            </template>

            <!-- Succeeded / failed (the failed in the error ink when there are any), then the job's size. -->
            <template #cell-counts="{ row }">
              <div class="ld-c ld-c--end">
                <span class="ld-c__p ld-num">
                  {{ displayJob(row).success_count }}<span class="ld-sep">/</span><span :class="displayJob(row).fail_count > 0 ? 'bd-err' : 'ld-muted'">{{ displayJob(row).fail_count }}</span>
                </span>
                <span class="ld-c__s ld-num">{{ t('batchImage.list.totalCount', { n: displayJob(row).item_count }) }}</span>
              </div>
            </template>

            <template #cell-cost="{ row }">
              <span class="ld-num">{{ costLabel(displayJob(row)) }}</span>
            </template>

            <!-- When it was downloaded (the time over its day, as the created column), or not yet. -->
            <template #cell-downloaded="{ row }">
              <div v-if="row.downloaded_at" class="ld-c" data-test="batch-downloaded">
                <span class="ld-c__p ld-num">{{ timeOf(row.downloaded_at) }}</span>
                <span class="ld-c__s ld-num">{{ dayOf(row.downloaded_at) }}</span>
              </div>
              <span v-else class="ld-muted" data-test="batch-downloaded">{{ t('batchImage.list.notDownloaded') }}</span>
            </template>

            <!-- The row's end: the ZIP, then "⋯" (retry the failed items, delete the record); a phone's 44px column holds
                 "⋯" alone, the ZIP first in its menu. -->
            <template #cell-actions="{ row }">
              <div class="ld-ops">
                <button
                  v-if="!phone"
                  type="button"
                  class="ld-op"
                  v-tip="t('batchImage.actions.downloadZip')"
                  :aria-label="`${t('batchImage.actions.downloadZip')} ${taskTitle(row)}`"
                  :disabled="!canDownload(row) || downloading"
                  data-test="row-download"
                  @click.stop="downloadJob(row)"
                >
                  <Icon :name="isDownloadingJob(row.id) ? 'refresh' : 'download'" size="sm" :class="{ 'animate-spin': isDownloadingJob(row.id) }" />
                </button>
                <button
                  type="button"
                  class="ld-op"
                  :class="{ 'is-open': rowMenu.id === row.id }"
                  v-tip="t('batchImage.actions.moreActions')"
                  :aria-label="`${t('batchImage.actions.moreActions')} ${taskTitle(row)}`"
                  aria-haspopup="menu"
                  :aria-expanded="rowMenu.id === row.id ? 'true' : 'false'"
                  :disabled="!rowHasMenu(row)"
                  data-test="row-more"
                  @click.stop="openRowMenu(row, $event)"
                >
                  <Icon name="more" size="sm" />
                </button>
              </div>
            </template>

            <template #empty>
              <div class="empty bd-empty">
                <p class="empty__t">{{ t('batchImage.list.empty') }}</p>
                <UiButton variant="secondary" icon="plus" :label="t('batchImage.actions.createJob')" @click="openCreateModal" />
              </div>
            </template>
          </DataTable>
        </div>
        <Pagination v-if="paper.pageScroll.value && pagerTotal > 0" class="ld-pager" :page="pagination.page" :total="pagerTotal" :page-size="pagination.page_size" :total-exact="!pagination.has_more" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
        <UiMenu v-model:open="rowMenuOpen" :anchor="rowMenu.anchor" :items="rowMenuItems" @select="onRowMenu" />
      </template>

      <template v-if="!paper.pageScroll.value && pagerTotal > 0" #pagination>
        <Pagination :page="pagination.page" :total="pagerTotal" :page-size="pagination.page_size" :total-exact="!pagination.has_more" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </TablePageLayout>

    <Teleport to="body">
      <div
        v-if="promptPopover.visible"
        class="bd-prompt-pop"
        :style="promptPopover.style"
        @focusin="cancelPromptPopoverClose"
        @focusout="schedulePromptPopoverClose"
        @keydown.esc="closePromptPopover"
        @mouseenter="cancelPromptPopoverClose"
        @mouseleave="schedulePromptPopoverClose"
      >
        <div class="bd-prompt-pop__head">
          <span>{{ t('batchImage.promptPopover.title') }}</span>
          <button type="button" class="bd-prompt-pop__copy" @click="copyPromptPopover">{{ copiedKey === 'prompt' ? t('common.copied') : t('common.copy') }}</button>
        </div>
        <p class="bd-prompt-pop__text">{{ promptPopover.text }}</p>
      </div>
    </Teleport>

    <!-- A job's detail (list page type): the drawer from the row, previous / next walk the page's rows. The head reads
         the state, the result, the cost and the download, then the job's actions; below, each prompt with its preview. -->
    <UiDrawer
      :open="drawerOpen"
      :title="drawerTitle"
      :width="720"
      navigable
      :has-prev="drawerIndex > 0"
      :has-next="drawerIndex >= 0 && drawerIndex < visibleBatchJobs.length - 1"
      :position-text="drawerIndex >= 0 ? `${drawerIndex + 1} / ${visibleBatchJobs.length}` : undefined"
      @update:open="(v: boolean) => { if (!v) closeDetail() }"
      @prev="stepDrawer(-1)"
      @next="stepDrawer(1)"
    >
      <template #sub>
        <span v-if="drawerRow || currentJob" class="ld-muted" data-test="batch-detail-name">
          <span>{{ (currentJob || drawerRow)!.model }}</span><span class="ld-sep">·</span><span class="ld-num">{{ formatListDateTime((currentJob || drawerRow)!.created_at * 1000) }}</span>
          <!-- A retry names the job it retries on a line of its own (the id is long; the label stays with it). -->
          <span v-if="(currentJob || drawerRow)!.parent_batch_id" class="block" data-test="batch-detail-parent">{{ t('batchImage.list.parentTask') }} <span class="ld-num">{{ (currentJob || drawerRow)!.parent_batch_id }}</span></span>
        </span>
      </template>
      <template v-if="drawerDisplay" #header>
        <dl class="dkv ld-dhead bd-dhead" data-test="batch-drawer-head">
          <div>
            <dt>{{ t('common.status') }}</dt>
            <dd><span class="ld-state" :class="{ 'is-quiet': jobTone(drawerDisplay) === 'ok' }"><StatusDot :tone="jobTone(drawerDisplay)" />{{ statusLabel(drawerDisplay) }}</span></dd>
          </div>
          <div>
            <dt>{{ hasChildJobs(drawerDisplay.id) ? t('batchImage.detail.aggregatedResult') : t('batchImage.detail.result') }}</dt>
            <dd class="ld-num">
              {{ drawerDisplay.success_count }}<span class="ld-sep">/</span><span :class="drawerDisplay.fail_count > 0 ? 'bd-err' : 'ld-muted'">{{ drawerDisplay.fail_count }}</span>
              <small>{{ t('batchImage.list.totalCount', { n: drawerDisplay.item_count }) }}</small>
            </dd>
          </div>
          <div>
            <dt>{{ t('batchImage.detail.cost') }}</dt>
            <dd class="ld-num">{{ costLabel(drawerDisplay) }}</dd>
          </div>
          <div>
            <dt>{{ t('batchImage.detail.downloadStatus') }}</dt>
            <dd class="ld-num" :class="{ 'ld-muted': !drawerDownloadedAt }">{{ drawerDownloadedAt ? formatListDateTime(drawerDownloadedAt * 1000) : t('batchImage.list.notDownloaded') }}</dd>
          </div>
        </dl>
        <div class="bd-dacts" data-test="batch-drawer-actions">
          <button type="button" class="btn btn--secondary btn--sm" :disabled="!loadedDetailJob || !canCancel(loadedDetailJob) || cancelling" data-test="batch-drawer-cancel" @click="cancelSelected">
            <Icon v-if="cancelling" name="refresh" size="sm" class="animate-spin" />{{ t('batchImage.actions.cancelJob') }}
          </button>
          <button v-if="loadedDetailJob && canRetry(loadedDetailJob)" type="button" class="btn btn--secondary btn--sm" :disabled="retryingBatchId === loadedDetailJob.id" data-test="batch-drawer-retry" @click="retrySelected">
            <Icon name="refresh" size="sm" :class="{ 'animate-spin': retryingBatchId === loadedDetailJob.id }" />{{ t('batchImage.actions.retryFailedItems') }}
          </button>
          <span class="bd-dacts__sp"></span>
          <button type="button" class="btn btn--primary btn--sm" :disabled="!loadedDetailJob || !canDownload(loadedDetailJob) || downloading" data-test="batch-drawer-download" @click="downloadSelected">
            <Icon :name="loadedDetailJob && isDownloadingJob(loadedDetailJob.id) ? 'refresh' : 'download'" size="sm" :class="{ 'animate-spin': loadedDetailJob && isDownloadingJob(loadedDetailJob.id) }" />{{ t('batchImage.actions.downloadZip') }}
          </button>
        </div>
      </template>

      <section class="dsec bd-items" data-test="batch-drawer-items">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('batchImage.detail.items') }}</span>
          <span v-if="items.length" class="dsec__read num">{{ items.length }}</span>
          <button type="button" class="ld-op bd-items__refresh" v-tip="t('common.refresh')" :aria-label="t('common.refresh')" :disabled="refreshing || loadingItems" @click="refreshDetail">
            <Icon name="refresh" size="sm" :class="{ 'animate-spin': refreshing || loadingItems }" />
          </button>
        </div>
        <ul v-if="items.length" class="bd-items__list">
          <li v-for="item in items" :key="itemPreviewKey(item)" class="bd-item" :class="{ 'is-recovered': isRecoveredOriginalFailure(item) }">
            <div class="bd-item__thumb">
              <button
                v-if="itemPreviewUrls[itemPreviewKey(item)] && !previewErrorIds.has(itemPreviewKey(item))"
                type="button"
                class="bd-item__shot"
                :aria-label="t('batchImage.detail.previewZoom', { id: item.custom_id })"
                v-tip="t('batchImage.detail.previewZoom', { id: item.custom_id })"
                @click="openImagePreview(item)"
              >
                <img :src="itemPreviewUrls[itemPreviewKey(item)]" alt="" @error="handlePreviewError(itemPreviewKey(item))" />
              </button>
              <button
                v-else-if="canLoadItemPreview(item)"
                type="button"
                class="bd-item__load"
                :disabled="previewLoadingIds.has(itemPreviewKey(item))"
                :aria-label="previewErrorIds.has(itemPreviewKey(item)) ? t('batchImage.detail.previewReload') : t('batchImage.detail.previewLoad')"
                v-tip="previewErrorIds.has(itemPreviewKey(item)) ? t('batchImage.detail.previewReload') : t('batchImage.detail.previewLoad')"
                @click="loadItemPreview(item)"
              >
                <Icon :name="previewLoadingIds.has(itemPreviewKey(item)) ? 'refresh' : 'eye'" size="sm" :class="{ 'animate-spin': previewLoadingIds.has(itemPreviewKey(item)) }" />
              </button>
              <span v-else class="bd-item__none" v-tip="item.image_count > 0 ? t('batchImage.detail.previewUnavailable') : t('batchImage.detail.noImage')">
                <Icon name="document" size="sm" />
              </span>
            </div>
            <div class="bd-item__body">
              <!-- The id, the state and the source job: three columns down the list (round 18, G1). -->
              <div class="bd-item__line" data-test="batch-item-line">
                <code class="bd-item__id" data-test="batch-item-id"><BreakText :text="item.custom_id" kind="slug" /></code>
                <span class="ld-state" :class="{ 'is-quiet': itemTone(item) === 'ok' }" data-test="batch-item-state"><StatusDot :tone="itemTone(item)" />{{ itemDisplayStatusLabel(item) }}</span>
                <span v-if="drawerHasChildren" class="ld-c__s bd-item__src" data-test="batch-item-source">{{ item.source_task_name }}</span>
              </div>
              <p
                class="bd-item__prompt"
                tabindex="0"
                @pointerenter="schedulePromptPopoverOpen($event, item.prompt_preview || '—')"
                @pointerleave="schedulePromptPopoverClose"
                @click="showPromptPopover($event, item.prompt_preview || '—')"
                @focus="showPromptPopover($event, item.prompt_preview || '—')"
                @blur="schedulePromptPopoverClose"
              >{{ item.prompt_preview || '—' }}</p>
              <p class="bd-item__result" :class="itemResultTone(item)">{{ itemResultLabel(item) }}</p>
            </div>
          </li>
        </ul>
        <div v-else class="ld-dempty">
          <p class="bd-dempty__t">{{ loadingItems ? t('batchImage.detail.loadingItems') : t('batchImage.detail.noItems') }}</p>
          <p v-if="!loadingItems">{{ t('batchImage.detail.noItemsHint') }}</p>
        </div>
      </section>
    </UiDrawer>

    <BaseDialog :show="!!previewImageItem" :title="previewImageItem?.custom_id || t('batchImage.imagePreview.title')" width="extra-wide" :z-index="60" @close="closeImagePreview">
      <figure class="bd-shot">
        <div class="bd-shot__frame">
          <img v-if="previewImageUrl" :src="previewImageUrl" :alt="previewImageItem?.custom_id || ''" />
        </div>
        <figcaption class="bd-shot__note">{{ t('batchImage.imagePreview.notice') }}</figcaption>
      </figure>
    </BaseDialog>

    <BaseDialog :show="showCreateModal" :title="t('batchImage.create.title')" width="wide" @close="closeCreateModal">
      <form class="space-y-5" @submit.prevent="submitJob">
        <div class="grid gap-4 md:grid-cols-2">
          <div class="md:col-span-2">
            <label class="input-label">{{ t('batchImage.create.taskName') }}</label>
            <input
              v-model="form.taskName"
              type="text"
              maxlength="255"
              class="input"
              :placeholder="t('batchImage.create.taskNamePlaceholder')"
            />
          </div>

          <div class="md:col-span-2">
            <label class="input-label">API Key</label>
            <select v-model.number="form.apiKeyId" class="input" :disabled="loadingKeys">
              <option :value="0">{{ loadingKeys ? t('batchImage.create.loadingKeys') : t('batchImage.create.selectKeyPlaceholder') }}</option>
              <option v-for="key in geminiApiKeys" :key="key.id" :value="key.id">
                {{ key.name }} · {{ key.group?.name || 'Gemini' }}
              </option>
            </select>
            <p v-if="!loadingKeys && geminiApiKeys.length === 0" class="input-hint text-amber-600 dark:text-amber-400">
              {{ t('batchImage.create.noKeysHint') }}
            </p>
          </div>

          <div>
            <label class="input-label">{{ t('batchImage.create.model') }}</label>
            <select v-model="form.model" class="input" :disabled="loadingModels || availableBatchImageModels.length === 0">
              <option v-if="loadingModels" value="">{{ batchImageText('loadingModels') }}</option>
              <option v-else-if="availableBatchImageModels.length === 0" value="">{{ batchImageText('noModels') }}</option>
              <option v-for="model in availableBatchImageModels" :key="model.value" :value="model.value">
                {{ model.label }}
              </option>
            </select>
            <p v-if="modelLoadError" class="input-hint text-amber-600 dark:text-amber-400">
              {{ modelLoadError }}
            </p>
            <p v-else-if="selectedApiKey && !loadingModels && availableBatchImageModels.length === 0" class="input-hint text-amber-600 dark:text-amber-400">
              {{ batchImageText('noModelsHint') }}
            </p>
          </div>

          <div>
            <label class="input-label">{{ t('batchImage.create.imageSize') }}</label>
            <div class="input flex items-center bg-gray-50 text-gray-600 dark:bg-dark-900 dark:text-gray-300">
              1K
            </div>
            <p class="input-hint">{{ t('batchImage.create.imageSizeHint') }}</p>
          </div>

          <div>
            <label class="input-label">{{ t('batchImage.create.outputFormat') }}</label>
            <select v-model="form.responseMimeType" class="input">
              <option value="image/png">PNG</option>
              <option value="image/jpeg">JPEG</option>
              <option value="image/webp">WebP</option>
            </select>
          </div>

          <div>
            <label class="input-label">{{ t('batchImage.create.estimatedOutput') }}</label>
            <div class="input flex items-center bg-gray-50 text-gray-600 dark:bg-dark-900 dark:text-gray-300">
              {{ t('batchImage.create.estimatedOutputValue', { images: estimatedOutputCount, prompts: promptRows.length }) }}
            </div>
          </div>
        </div>

        <div class="space-y-3">
          <div class="flex items-center justify-between gap-3">
            <label class="input-label mb-0">Prompt</label>
            <span class="text-xs text-gray-500 dark:text-gray-400">{{ t('batchImage.create.promptAdded', { count: promptRows.length }) }}</span>
          </div>
          <div class="rounded-lg border border-gray-200 p-3 dark:border-dark-700">
            <textarea
              v-model="promptDraft"
              rows="3"
              class="h-[76px] w-full resize-y rounded-md border border-gray-300 px-3 py-2 text-sm leading-5 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100 dark:border-dark-600 dark:bg-dark-900 dark:text-fg-primary dark:focus:border-primary-500 dark:focus:ring-primary-900/40"
              :placeholder="t('batchImage.create.promptPlaceholder')"
            />
            <div class="mt-2 grid gap-2 md:grid-cols-[minmax(0,1fr)_112px_132px_112px] md:items-center">
              <input
                v-model="customIdDraft"
                type="text"
                maxlength="255"
                class="input h-9 text-sm"
                :placeholder="t('batchImage.create.customIdPlaceholder')"
              />
              <select
                v-model.number="outputCountDraft"
                class="batch-output-count-select input h-9 text-sm"
                :title="t('batchImage.create.outputCountPerPrompt')"
                :aria-label="t('batchImage.create.outputCountPerPrompt')"
              >
                <option v-for="count in outputCountOptions" :key="count" :value="count">
                  {{ t('batchImage.create.outputCountOption', { n: count }, count) }}
                </option>
              </select>
              <label
                class="btn btn-secondary h-9 cursor-pointer justify-center text-sm"
                :class="referenceImageDrafts.length >= selectedModelReferenceLimit ? 'pointer-events-none opacity-60' : ''"
              >
                <Icon name="upload" size="sm" class="mr-1.5" />
                {{ t('batchImage.create.referenceImage') }}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  class="hidden"
                  :disabled="referenceImageDrafts.length >= selectedModelReferenceLimit"
                  @change="handleReferenceImageFiles"
                />
              </label>
              <button type="button" class="btn btn-secondary h-9 justify-center whitespace-nowrap px-4 text-sm" :disabled="!promptDraft.trim()" @click="addPromptRow">
                <Icon name="plus" size="sm" class="mr-1.5" />
                {{ t('common.add') }}
              </button>
            </div>
            <div v-if="referenceImageDrafts.length" class="mt-3 flex flex-wrap gap-2">
              <span
                v-for="(ref, refIndex) in referenceImageDrafts"
                :key="`${ref.name}-${refIndex}`"
                class="inline-flex max-w-full items-center gap-1 rounded-md border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-700 dark:border-dark-700 dark:bg-dark-900 dark:text-gray-200"
              >
                <span class="max-w-[180px] wrap-anywhere">{{ ref.name }}</span>
                <button type="button" class="text-gray-400 hover:text-red-600" :title="t('batchImage.create.removeReferenceImage')" @click="removeReferenceImageDraft(refIndex)">
                  <Icon name="x" size="xs" />
                </button>
              </span>
            </div>
            <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
              {{ t('batchImage.create.limitsHint', { maxPerItem: BATCH_IMAGE_MAX_OUTPUTS_PER_ITEM, maxPerJob: BATCH_IMAGE_MAX_OUTPUTS_PER_JOB, refLimit: selectedModelReferenceLimit }) }}
            </p>
          </div>
          <div v-if="promptRows.length" class="overflow-hidden rounded-lg border border-gray-200 dark:border-dark-700">
            <div
              v-for="(row, index) in promptRows"
              :key="row.localId"
              class="flex items-center gap-3 border-b border-gray-100 px-3 py-2 last:border-b-0 dark:border-dark-700"
            >
              <span class="w-20 flex-shrink-0 font-mono text-xs text-gray-500 dark:text-gray-400">{{ row.custom_id }}</span>
              <p class="min-w-0 flex-1 wrap-anywhere text-sm text-gray-800 dark:text-fg-primary">{{ row.prompt }}</p>
              <span v-if="row.output_count > 1" class="flex-shrink-0 text-xs text-gray-500 dark:text-gray-400">
                x{{ row.output_count }}
              </span>
              <span v-if="row.reference_images.length" class="flex-shrink-0 text-xs text-gray-500 dark:text-gray-400">
                {{ t('batchImage.create.referenceCount', { n: row.reference_images.length }, row.reference_images.length) }}
              </span>
              <button type="button" class="btn-ghost btn-icon flex-shrink-0 text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20" :title="t('common.delete')" @click="removePromptRow(index)">
                <Icon name="trash" size="sm" />
              </button>
            </div>
          </div>
          <div v-else class="rounded-lg border border-dashed border-gray-200 px-3 py-6 text-center text-sm text-gray-500 dark:border-dark-700 dark:text-gray-400">
            {{ t('batchImage.create.noPrompts') }}
          </div>
        </div>

	        <div class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
	          {{ t('batchImage.create.cancelNotice') }}
	        </div>
	        <div v-if="submitting" class="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm leading-6 text-sky-800 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-100">
	          {{ t('batchImage.create.submittingNotice') }}
	        </div>
	      </form>

      <template #footer>
        <div class="flex justify-end gap-3">
          <button type="button" class="btn btn-secondary" :disabled="submitting" @click="closeCreateModal">{{ t('common.cancel') }}</button>
	          <button type="button" class="btn btn-primary inline-flex min-w-[120px] justify-center" :disabled="submitting || loadingModels || (parsedItems.length === 0 && !promptDraft.trim()) || !selectedApiKey || !form.model" @click="submitJob">
            <Icon v-if="submitting" name="refresh" size="sm" class="mr-2 animate-spin" />
            {{ submitting ? t('common.submitting') : t('batchImage.actions.submitJob') }}
          </button>
        </div>
      </template>
    </BaseDialog>

    <BaseDialog :show="showGuideModal" :title="t('batchImage.guide.title')" width="wide" @close="showGuideModal = false">
      <!-- The usage guide as a reading page: the shared reading styles (components/public/prose.css), the agent
           instruction as a code block that wraps. -->
      <article class="pub-prose bd-guide" data-testid="batch-guide-reading">
        <h2>{{ t('batchImage.guide.uiTitle') }}</h2>
        <ol>
          <li>{{ t('batchImage.guide.step1') }}</li>
          <li>{{ t('batchImage.guide.step2') }}</li>
          <li>{{ t('batchImage.guide.step3') }}</li>
          <li>{{ t('batchImage.guide.step4') }}</li>
        </ol>
        <h2>{{ t('batchImage.guide.skillTitle') }}</h2>
        <p>{{ t('batchImage.guide.skillDesc') }}</p>
        <pre class="bd-guide__code" tabindex="0" :aria-label="t('batchImage.guide.skillTitle')" data-testid="batch-guide-instruction"><code>{{ agentInstruction }}</code></pre>
      </article>
      <template #footer>
        <div class="flex justify-end gap-3">
          <button type="button" class="btn btn-secondary" @click="showGuideModal = false">{{ t('common.close') }}</button>
          <button type="button" class="btn btn-primary" @click="copyInstruction">
            <Icon :name="copiedKey === 'instruction' ? 'check' : 'copy'" size="sm" class="mr-2" />
            {{ copiedKey === 'instruction' ? t('common.copied') : t('batchImage.actions.copyInstruction') }}
          </button>
        </div>
      </template>
    </BaseDialog>
  </AppLayout>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import UiButton from '@/components/ui/UiButton.vue'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiBulkBar from '@/components/ui/UiBulkBar.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import type { MenuItem } from '@/components/ui/types'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import UsageFilterTags, { type UsageFilterTag } from '@/components/admin/usage/UsageFilterTags.vue'
import StatusDot, { type StatusDotTone } from '@/components/common/StatusDot.vue'
import BreakText from '@/components/common/BreakText.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import { useTableViewport } from '@/composables/useTableViewport'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import { formatListDateTime } from '@/utils/format'
import { followAnchor, vTip } from '@/utils/tip'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Select, { type SelectOption } from '@/components/common/Select.vue'
import Icon from '@/components/icons/Icon.vue'
import '@/components/desk/list/listDesk.css'
import '@/components/public/prose.css'
import '@/components/user/batchImage/batchDesk.css'
import { useClipboard } from '@/composables/useClipboard'
import { getPersistedPageSize, setPersistedPageSize } from '@/composables/usePersistedPageSize'
import { useAppStore } from '@/stores/app'
import { keysAPI } from '@/api'
import { keyAllowsBatchImage } from '@/composables/useBatchImageAccess'
import {
  cancelBatchImageJob,
  deleteBatchImageJobRecord,
  downloadBatchImageZip,
  getBatchImageItemContent,
  getBatchImageJob,
  listBatchImageJobs,
  listBatchImageItems,
  listBatchImageModels,
  saveBlob,
  submitBatchImageJob,
  type BatchImageItem,
  type BatchImageJob,
  type BatchImageJobsListOptions,
  type BatchImageReferenceImage,
  type BatchImageStatus,
  type BatchImageSubmitItem,
} from '@/api/batchImage'
import type { ApiKey } from '@/types'
import type { Column } from '@/components/common/types'

type BatchImageJobRow = Pick<BatchImageJob, 'id' | 'task_name' | 'parent_batch_id' | 'status' | 'model' | 'provider' | 'item_count' | 'success_count' | 'fail_count' | 'estimated_cost' | 'hold_amount' | 'actual_cost' | 'created_at' | 'downloaded_at'> & {
  api_key_id: number
  api_key_name: string
  child_count: number
  is_child?: boolean
}

type BatchImageDetailItem = BatchImageItem & {
  batch_id: string
  source_task_name: string
}

type PromptRow = {
  localId: string
  custom_id: string
  prompt: string
  output_count: number
  reference_images: BatchImageReferenceImage[]
}

type ReferenceImageDraft = BatchImageReferenceImage & {
  name: string
  size: number
}

type PreviewCacheRecord = {
  key: string
  blob: Blob
  size: number
  createdAt: number
  lastAccessedAt: number
}

type PreviewImageSource = ImageBitmap | HTMLImageElement

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'output_deleted'])
// Persistent compatibility name: existing IndexedDB thumbnails must remain readable.
const PREVIEW_CACHE_DB_NAME = 'sub2api-batch-image-preview-cache'
const PREVIEW_CACHE_STORE_NAME = 'thumbnails'
const PREVIEW_THUMBNAIL_MAX_EDGE = 360
const PREVIEW_THUMBNAIL_QUALITY = 0.72
const PREVIEW_CACHE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000
const PREVIEW_CACHE_MAX_ENTRIES = 120
const PREVIEW_CACHE_MAX_BYTES = 48 * 1024 * 1024
const BATCH_IMAGE_MAX_OUTPUTS_PER_ITEM = 4
const BATCH_IMAGE_MAX_OUTPUTS_PER_JOB = 200
const outputCountOptions = Array.from({ length: BATCH_IMAGE_MAX_OUTPUTS_PER_ITEM }, (_, index) => index + 1)
/** The keys list's page: the page walks every page of active keys, as the sidebar's entry does. */
const KEYS_PAGE_SIZE = 100
/** The items list's page: the backend's largest (it answers 100 without a limit); the pages are read to the end. */
const ITEMS_PAGE_LIMIT = 500
/** The jobs list's largest page, used to read a job's retries. */
const JOBS_PAGE_LIMIT = 100

const appStore = useAppStore()
const { copiedKey, copyToClipboard } = useClipboard()
const { t, locale } = useI18n()
const { desktop, phone } = useTableViewport()

const allColumns = computed<Column[]>(() => [
  { key: 'id', label: t('batchImage.columns.taskName'), sortable: false, wrap: 240 },
  { key: 'created_at', label: t('batchImage.columns.createdAt'), sortable: false },
  { key: 'children', label: t('batchImage.columns.children'), sortable: false, align: 'right', wrap: 180 },
  { key: 'model', label: t('batchImage.columns.model'), sortable: false },
  { key: 'api_key', label: t('batchImage.columns.apiKey'), sortable: false, wrap: 150 },
  { key: 'status', label: t('common.status'), sortable: false },
  { key: 'counts', label: t('batchImage.columns.result'), sortable: false, align: 'right' },
  { key: 'cost', label: t('batchImage.columns.cost'), sortable: false, align: 'right' },
  { key: 'downloaded', label: t('batchImage.columns.downloadStatus'), sortable: false },
  { key: 'actions', label: t('common.actions'), sortable: false, align: 'right' },
])
/** The name and the actions always show; the rest can be hidden (the retries are, by default). */
const PINNED_COLUMNS = new Set(['id', 'actions'])
const BATCH_HIDDEN_COLUMNS_KEY = 'batch-image-hidden-columns'
const toggleableColumns = computed(() => allColumns.value.filter((column) => !PINNED_COLUMNS.has(column.key)))
const columnVisibility = useColumnVisibility({
  keys: computed(() => toggleableColumns.value.map((column) => column.key)),
  wide: { storageKey: BATCH_HIDDEN_COLUMNS_KEY, defaultHidden: ['children'] },
  narrow: { storageKey: `${BATCH_HIDDEN_COLUMNS_KEY}-narrow`, defaultHidden: ['children'] },
})
const columns = computed<Column[]>(() =>
  allColumns.value.filter((column) => PINNED_COLUMNS.has(column.key) || columnVisibility.isVisible(column.key)),
)
/** A job's time (seconds) over its day: two short lines (as the other lists' times). */
const timeOf = (seconds: number) => formatListDateTime(seconds * 1000).split(' ').pop() ?? ''
const dayOf = (seconds: number) => formatListDateTime(seconds * 1000).split(' ').slice(0, -1).join(' ')
const statusFilterOptions = computed<SelectOption[]>(() => [
  { value: '', label: t('batchImage.filters.allStatuses') },
  { value: 'queued', label: t('batchImage.status.queued') },
  { value: 'running', label: t('batchImage.status.running') },
  { value: 'processing_results', label: t('batchImage.status.processingResults') },
  { value: 'settling', label: t('batchImage.status.settling') },
  { value: 'completed', label: t('batchImage.status.completed') },
  { value: 'failed', label: t('batchImage.status.failed') },
  { value: 'cancelled', label: t('batchImage.status.cancelled') },
  { value: 'output_deleted', label: t('batchImage.status.outputDeleted') },
])

const downloadFilterOptions = computed<SelectOption[]>(() => [
  { value: '', label: t('batchImage.filters.allDownloadStates') },
  { value: 'true', label: t('batchImage.filters.downloaded') },
  { value: 'false', label: t('batchImage.filters.notDownloaded') },
])

const form = reactive({
  apiKeyId: 0,
  taskName: '',
  model: '',
  responseMimeType: 'image/png',
})

const filters = reactive({
  taskName: '',
  apiKeyId: '',
  status: '',
  downloaded: '',
})

const pagination = reactive({
  page: 1,
  page_size: Math.min(getPersistedPageSize(20), 100),
  has_more: false,
})

const apiKeys = ref<ApiKey[]>([])
const loadingKeys = ref(false)
const loadingJobs = ref(false)
const submitting = ref(false)
const refreshing = ref(false)
const cancelling = ref(false)
const downloading = ref(false)
const downloadingBatchId = ref('')
const retryingBatchId = ref('')
const bulkDownloading = ref(false)
const bulkDeleting = ref(false)
const deletingBatchId = ref('')
const loadingItems = ref(false)
const loadingModels = ref(false)
const showCreateModal = ref(false)
const showGuideModal = ref(false)
const currentJob = ref<BatchImageJob | null>(null)
const selectedBatchId = ref('')
const selectedBatchApiKeyId = ref(0)
const items = ref<BatchImageDetailItem[]>([])
const batchJobs = ref<BatchImageJobRow[]>([])
const selectedJobIds = ref(new Set<string>())
const expandedParentIds = ref(new Set<string>())
const promptRows = ref<PromptRow[]>([])
const promptDraft = ref('')
const customIdDraft = ref('')
const outputCountDraft = ref(1)
const referenceImageDrafts = ref<ReferenceImageDraft[]>([])
const itemPreviewUrls = reactive<Record<string, string>>({})
const previewLoadingIds = ref(new Set<string>())
const previewErrorIds = ref(new Set<string>())
const previewImageItem = ref<BatchImageItem | null>(null)
const availableBatchImageModels = ref<Array<{ value: string; label: string }>>([])
const modelLoadError = ref('')
const promptPopover = reactive({
  visible: false,
  text: '',
  style: {} as Record<string, string>,
})
let modelRequestSeq = 0
/* The drawer's reads answer to the job they were sent for: a new pick (or a close) retires every read in flight, and a
   read is kept only while it is the newest of its kind. */
let detailToken = 0
let jobReadSeq = 0
let itemsReadSeq = 0
let jobsRequestSeq = 0
/**
 * "All keys" merges each key's own list: page n starts at an offset for each key, the count of that key's jobs the pages
 * before it took. pageStarts[n - 1] is page n's (page 1 starts at 0 for every key); a page's load writes the next one.
 */
type KeyOffsets = Record<number, number>
let pageStarts: KeyOffsets[] = [{}]
/** A root job's retries, read in full for its drawer or a retry (they may sit on other pages, or other keys' pages). */
const familyChildren = ref(new Map<string, BatchImageJobRow[]>())
/** The failed items a job still has to retry, counted from all its family's items once they are read (drawer or retry). */
const pendingRetryCounts = ref(new Map<string, number>())
let pollTimer: ReturnType<typeof setInterval> | null = null
let previewCacheDBPromise: Promise<IDBDatabase | null> | null = null
let previewCacheCleanupTimer: ReturnType<typeof setInterval> | null = null
let promptPopoverCloseTimer: ReturnType<typeof setTimeout> | null = null
let promptPopoverOpenTimer: ReturnType<typeof setTimeout> | null = null
let promptFollower: ReturnType<typeof followAnchor> | undefined
let activePromptPopoverTarget: HTMLElement | null = null

const geminiApiKeys = computed(() => apiKeys.value.filter(keyAllowsBatchImage))

const selectedApiKey = computed(() =>
  geminiApiKeys.value.find((key) => key.id === Number(form.apiKeyId)) || null,
)

const filteredApiKeys = computed(() => {
  const selectedFilterID = Number(filters.apiKeyId || 0)
  if (!selectedFilterID) return geminiApiKeys.value
  return geminiApiKeys.value.filter(key => key.id === selectedFilterID)
})

const apiKeyFilterOptions = computed<SelectOption[]>(() => [
  { value: '', label: t('batchImage.filters.allApiKeys') },
  ...geminiApiKeys.value.map(key => ({
    value: String(key.id),
    label: key.name || `API Key #${key.id}`,
  })),
])

const selectedRows = computed(() =>
  batchJobs.value.filter(job => selectedJobIds.value.has(job.id)),
)

const childrenByParent = computed(() => {
  const groups = new Map<string, BatchImageJobRow[]>()
  for (const job of batchJobs.value) {
    if (!job.parent_batch_id) continue
    const rows = groups.get(job.parent_batch_id) || []
    rows.push(job)
    groups.set(job.parent_batch_id, rows)
  }
  for (const rows of groups.values()) {
    rows.sort((a, b) => a.created_at - b.created_at)
  }
  return groups
})

/** The page's rows: a retry folds under its job when the job is on the page, and stands on its own (marked) when not. */
const visibleBatchJobs = computed(() => {
  const ids = new Set(batchJobs.value.map(job => job.id))
  const rows: BatchImageJobRow[] = []
  for (const job of batchJobs.value) {
    if (job.parent_batch_id && ids.has(job.parent_batch_id)) continue
    rows.push(job)
    if (!job.parent_batch_id && expandedParentIds.value.has(job.id)) {
      rows.push(...(childrenByParent.value.get(job.id) || []).map(child => ({ ...child, is_child: true })))
    }
  }
  return rows
})
/** Whether a row on the page has children: only then do the other rows keep the expander's space before their names. */
const listHasParents = computed(() => visibleBatchJobs.value.some(job => job.child_count > 0 && !job.is_child))

const selectedDownloadableRows = computed(() =>
  selectedRows.value.filter(job => canDownload(job)),
)

const selectedDeletableRows = computed(() =>
  selectedRows.value.filter(job => canDeleteRecord(job)),
)

/** DataTable's controlled selection: the ticked ids as an array (the page keeps them in a Set). */
const selectedKeys = computed(() => [...selectedJobIds.value])

function onSelectionChange(keys: Array<string | number>) {
  selectedJobIds.value = new Set(keys.map(String))
}

function clearSelection() {
  selectedJobIds.value = new Set()
}

function jobSelectionLabel(row: BatchImageJobRow) {
  return taskTitle(row)
}

/** A job's name, or for an unnamed one its time in the site's time format (the same the list writes elsewhere). */
function taskTitle(job: Pick<BatchImageJob, 'task_name' | 'created_at'>) {
  return job.task_name || formatListDateTime(job.created_at * 1000)
}

const previewImageUrl = computed(() => {
  const item = previewImageItem.value
  if (!item) return ''
  return itemPreviewUrls[itemPreviewKey(item)] || ''
})

const recoveredOriginalCustomIds = computed(() => {
  const rootBatchId = detailRootBatchId()
  if (!rootBatchId) return new Set<string>()
  const ids = new Set<string>()
  for (const item of items.value) {
    if (!isChildDetailItem(item) || !isSuccessfulImageItem(item)) continue
    const sourceCustomID = retrySourceCustomID(item.custom_id)
    if (sourceCustomID) ids.add(sourceCustomID)
  }
  return ids
})

const endpointBase = computed(() => {
  const configured = appStore.apiBaseUrl?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  if (typeof window !== 'undefined') return window.location.origin.replace(/\/+$/, '')
  return '<你的 XY2API API 端点>'
})

const selectedModelReferenceLimit = computed(() => referenceImageLimitForModel(form.model))

const estimatedOutputCount = computed(() =>
  promptRows.value.reduce((sum, row) => sum + normalizeOutputCount(row.output_count), 0),
)

const parsedItems = computed<BatchImageSubmitItem[]>(() => {
  const used = new Set<string>()
  return promptRows.value
    .map((row, index) => {
      const customID = uniqueCustomID(row.custom_id || `img_${String(index + 1).padStart(3, '0')}`, used, index)
      const item: BatchImageSubmitItem = { custom_id: customID, prompt: row.prompt.trim() }
      const outputCount = normalizeOutputCount(row.output_count)
      if (outputCount > 1) {
        item.output_count = outputCount
      }
      if (row.reference_images.length) {
        item.reference_images = row.reference_images
      }
      return item
    })
    .filter(item => item.prompt)
})

function referenceImageLimitForModel(model: string) {
  const normalized = String(model || '').toLowerCase()
  if (normalized.includes('pro-image')) return 14
  if (normalized.includes('flash-image')) return 3
  return 0
}

const agentInstruction = computed(() => `---
name: xy2api-batch-image
description: 当用户希望用 Gemini/Vertex 批量生成图片、批量跑提示词、下载批量生图结果、重试失败图片时使用。
---

你是 Codex 中的批量生图执行 Agent。用户不需要手动填写页面表单；你应从当前聊天、用户给的文件、目录或上下文中整理任务名称、prompt 列表和输出目录，只有缺少关键决策时才向用户提问。

默认端点：
${endpointBase.value}

你需要自己完成：
1. 从用户聊天或附件中提取 prompt。每条 prompt 保留完整文本，按顺序生成稳定 custom_id，例如 img_001、img_002。
2. 从用户要求或上下文推断任务名称；没有明确名称时用当前时间生成任务名。
3. 从用户要求或上下文推断输出目录；如果用户没有说保存到哪里，才询问用户。
4. 提交前必须先计算 expected_output_count = 所有 item 的 output_count 之和。单个批量任务硬性最多 200 张输出图；超过 200 张必须拆成多组任务，不能提交一个超大任务，也不能把参考图附件上限当成生成张数上限。
5. 如果用户提供参考图，把参考图按用途绑定到具体 item。参考图只是输入附件，不是输出图数量。模型单条限制必须按模型执行：Gemini 2.5 Flash Image 每条最多 3 张参考图；Gemini 3 Pro Image 每条最多 14 张参考图。不要把后端附件风控理解成 Pro 单条能力：按 output_count 展开后，所有 item 的参考图附件总数还有内部保护阈值 1000 个，inline base64 参考图解码后总量最多 128MB。这个 1000 只是服务器拒绝异常请求的保护阈值，不是推荐规模；参考图很多或总请求体较大时应主动拆分任务。
6. 参考图会按 output_count 重复消耗输入 token；大量任务、重复复用同一张参考图或参考图总体积较大时，优先使用 gs:// file_uri 或拆分成多组任务。
7. 选择 API Key 和模型：先获取当前可用的批量生图 Key/模型；如果用户指定模型且该 Key 支持，则使用用户指定模型；否则使用该 Key 可用模型中的默认/第一个。不要展示或询问内部 provider 名称。
8. 调用批量生图 API 提交、轮询、下载，不要求用户去页面里手填。

API 调用规范：
- 模型：GET ${joinEndpointPath(endpointBase.value, '/v1/images/batches/models')}
- 提交：POST ${joinEndpointPath(endpointBase.value, '/v1/images/batches')}
- 查询：GET ${joinEndpointPath(endpointBase.value, '/v1/images/batches/{id}')}
- 明细：GET ${joinEndpointPath(endpointBase.value, '/v1/images/batches/{id}/items')}
- 下载：GET ${joinEndpointPath(endpointBase.value, '/v1/images/batches/{id}/download')}
- 取消：POST ${joinEndpointPath(endpointBase.value, '/v1/images/batches/{id}/cancel')}

提交请求体：
{
  "model": "<按所选 Key 可用模型填写>",
  "task_name": "<从聊天推断；为空则用当前时间>",
  "image_size": "1K",
  "response_mime_type": "image/png",
  "items": [
    {
      "custom_id": "img_001",
      "prompt": "<第一条完整 prompt>",
      "output_count": 1,
      "reference_images": [
        {
          "id": "face",
          "type": "subject",
          "mime_type": "image/png",
          "data": "<base64，不含 data:image/png;base64, 前缀>"
        }
      ]
    }
  ]
}

必须遵守：
- 不要把 API Key 写入仓库、日志、提交记录或最终回复。
- 不要把参考图 base64 写入最终回复、日志或公开文件。恢复记录中只保存参考图文件名、用途、数量和请求 JSON 文件路径；若请求 JSON 文件包含 base64，应保存在用户指定输出目录且不要提交到仓库。
- output_count 表示同一 prompt 和参考图重复生成几张，默认 1，每条最多 4；这不是依赖 Gemini 单次请求返回多图，而是系统展开成多个真实任务项。提交前必须确认预计输出图总数不超过 200，超过就拆分成多组任务。绝不能因为参考图附件有更高的内部保护阈值，就提交会生成超过 200 张图的任务。
- 当前对用户的批量生图计费仍按成功输出图片数量结算，不单独对参考图加价。可以向用户说明：参考图会产生少量上游输入 token 和临时存储成本，且会随 output_count 重复计算；页面显示的冻结/结算金额按输出图片数量计算。
- 提交成功后，必须立刻在输出目录写入本地恢复记录，例如 batch-image-resume.json。不要在恢复记录里保存 API Key。
- 恢复记录至少包含：endpoint、task_name、batch_id、model、output_dir、request_file、submitted_at、last_status、status_url、items_url、download_url、prompt_count、expected_output_count，以及可用于失败重试的 custom_id 到 prompt 映射或请求 JSON 文件路径。
- 每次查询状态后更新恢复记录，写入 last_checked_at、last_status、成功数、失败数、实际扣费和失败摘要。会话中断或暂停后，下次必须能凭该文件继续查询、下载或重试。
- 不要高频轮询。首次查询等待约 20 到 30 秒；queued 状态每 60 到 120 秒查询一次；如果连续 3 次仍是 queued，就先停止主动查询，告诉用户任务仍在排队，并保留恢复记录，之后可继续其他任务或等待用户稍后让你恢复。
- running 状态每约 60 秒查询一次，服务器压力大或大批量任务时可以更久；processing_results 等接近完成的状态可每 20 到 45 秒查询一次。
- 任务完成后报告任务名、任务 id、成功数、失败数、实际扣费和保存路径。
- 只下载成功图片。部分失败时，先展示失败 custom_id、错误码、错误来源和简要原因。
- 重试只能重试失败项，不能重复提交已成功项。若历史任务没有保存失败项 prompt，必须告诉用户无法自动重试，并询问用户是否提供原 prompt。
- 取消任务前必须提醒：已被系统索引为成功的图片仍会按成功项结算扣费，其余冻结金额会释放。
- 图片预览按需加载；不要为了查看列表自动批量加载图片内容。`)

function joinEndpointPath(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

function uniqueCustomID(raw: string, used: Set<string>, index: number): string {
  const base = raw.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || `img_${String(index + 1).padStart(3, '0')}`
  let candidate = base
  let suffix = 2
  while (used.has(candidate)) {
    candidate = `${base}_${suffix}`
    suffix += 1
  }
  used.add(candidate)
  return candidate
}

function normalizeOutputCount(value: unknown): number {
  const parsed = Math.floor(Number(value || 1))
  if (!Number.isFinite(parsed)) return 1
  return Math.min(BATCH_IMAGE_MAX_OUTPUTS_PER_ITEM, Math.max(1, parsed))
}

function addPromptRow() {
  const prompt = promptDraft.value.trim()
  if (!prompt) return
  const outputCount = normalizeOutputCount(outputCountDraft.value)
  const used = new Set(promptRows.value.map(row => row.custom_id))
  const customID = uniqueCustomID(customIdDraft.value || `img_${String(promptRows.value.length + 1).padStart(3, '0')}`, used, promptRows.value.length)
  promptRows.value = [
    ...promptRows.value,
    {
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      custom_id: customID,
      prompt,
      output_count: outputCount,
      reference_images: referenceImageDrafts.value.map(({ name: _name, size: _size, ...ref }) => ref),
    },
  ]
  promptDraft.value = ''
  customIdDraft.value = ''
  outputCountDraft.value = 1
  referenceImageDrafts.value = []
}

function removePromptRow(index: number) {
  promptRows.value = promptRows.value.filter((_, currentIndex) => currentIndex !== index)
}

function removeReferenceImageDraft(index: number) {
  referenceImageDrafts.value = referenceImageDrafts.value.filter((_, currentIndex) => currentIndex !== index)
}

async function handleReferenceImageFiles(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (files.length === 0) return
  const limit = selectedModelReferenceLimit.value
  if (limit <= 0) {
    appStore.showError(t('batchImage.create.modelNoReferenceImages'))
    return
  }
  const slots = Math.max(0, limit - referenceImageDrafts.value.length)
  if (slots <= 0) {
    appStore.showError(t('batchImage.create.refLimitReached', { limit }))
    return
  }
  const accepted = files.slice(0, slots)
  if (accepted.length < files.length) {
    appStore.showError(t('batchImage.create.refLimitExceededIgnored', { limit }))
  }
  const next: ReferenceImageDraft[] = []
  for (const file of accepted) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      appStore.showError(t('batchImage.create.refFormatUnsupported'))
      continue
    }
    if (file.size > 10 * 1024 * 1024) {
      appStore.showError(t('batchImage.create.refFileTooLarge', { name: file.name }))
      continue
    }
    const data = await readFileAsBase64(file)
    next.push({
      id: file.name,
      type: 'reference',
      mime_type: file.type,
      data,
      name: file.name,
      size: file.size,
    })
  }
  referenceImageDrafts.value = [...referenceImageDrafts.value, ...next]
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'))
    reader.onload = () => {
      const result = String(reader.result || '')
      resolve(result.includes(',') ? result.slice(result.indexOf(',') + 1) : result)
    }
    reader.readAsDataURL(file)
  })
}

async function loadApiKeys() {
  loadingKeys.value = true
  try {
    const keys: ApiKey[] = []
    for (let page = 1; ; page += 1) {
      const response = await keysAPI.list(page, KEYS_PAGE_SIZE, { status: 'active', sort_by: 'created_at', sort_order: 'desc' })
      const rows = response.items || []
      keys.push(...rows)
      if (!rows.length || page >= (response.pages || 1)) break
    }
    apiKeys.value = keys
    if (!selectedApiKey.value && geminiApiKeys.value.length > 0) {
      form.apiKeyId = geminiApiKeys.value[0].id
    }
    if (filters.apiKeyId && !geminiApiKeys.value.some(key => String(key.id) === filters.apiKeyId)) {
      filters.apiKeyId = ''
    }
    if (!selectedApiKey.value) {
      availableBatchImageModels.value = []
      form.model = ''
    }
  } catch (error: any) {
    appStore.showError(batchImageErrorMessage(error, batchImageText('loadKeysFailed')))
  } finally {
    loadingKeys.value = false
  }
}

async function loadAvailableModels() {
  const key = selectedApiKey.value
  const requestID = ++modelRequestSeq
  modelLoadError.value = ''
  availableBatchImageModels.value = []
  form.model = ''
  if (!key) return

  loadingModels.value = true
  try {
    const result = await listBatchImageModels(key.key)
    if (requestID !== modelRequestSeq) return
    const seen = new Set<string>()
    availableBatchImageModels.value = (result.data || [])
      .map(model => String(model.id || '').trim())
      .filter((model) => {
        if (!model || seen.has(model)) return false
        seen.add(model)
        return true
      })
      .map(model => ({ value: model, label: model }))
    form.model = availableBatchImageModels.value[0]?.value || ''
  } catch (error: any) {
    if (requestID !== modelRequestSeq) return
    modelLoadError.value = batchImageErrorMessage(error, batchImageText('loadModelsFailed'))
  } finally {
    if (requestID === modelRequestSeq) {
      loadingModels.value = false
    }
  }
}

async function refreshPage() {
  await loadApiKeys()
  await loadBatchJobs()
}

function applyFilters() {
  clearTimeout(searchTimer)
  pagination.page = 1
  pageStarts = [{}]
  selectedJobIds.value = new Set()
  paper.scrollToList(() => jobsTableRef.value?.tableWrapperEl?.scrollTo({ top: 0 }))
  void loadBatchJobs()
}

function resetFilters() {
  filters.taskName = ''
  filters.apiKeyId = ''
  filters.status = ''
  filters.downloaded = ''
  applyFilters()
}

function listOptions(): BatchImageJobsListOptions {
  const options: BatchImageJobsListOptions = { limit: pagination.page_size }
  if (filters.taskName.trim()) options.taskName = filters.taskName.trim()
  if (filters.status) options.status = filters.status
  if (filters.downloaded) options.downloaded = filters.downloaded
  return options
}

function toJobRow(job: BatchImageJob, key = selectedApiKey.value): BatchImageJobRow {
  return {
    id: job.id,
    task_name: job.task_name || '',
    parent_batch_id: job.parent_batch_id || null,
    status: job.status,
    model: job.model,
    provider: job.provider,
    item_count: job.item_count,
    success_count: job.success_count,
    fail_count: job.fail_count,
    estimated_cost: job.estimated_cost,
    hold_amount: job.hold_amount,
    actual_cost: job.actual_cost,
    created_at: job.created_at,
    downloaded_at: job.downloaded_at,
    api_key_id: key?.id || 0,
    api_key_name: key?.name || '',
    child_count: 0,
  }
}

function applyChildCounts(rows: BatchImageJobRow[]) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (!row.parent_batch_id) continue
    counts.set(row.parent_batch_id, (counts.get(row.parent_batch_id) || 0) + 1)
  }
  return rows.map(row => ({ ...row, child_count: counts.get(row.id) || 0 }))
}

function displayJob<T extends Pick<BatchImageJob, 'id' | 'parent_batch_id' | 'status' | 'item_count' | 'success_count' | 'fail_count' | 'estimated_cost' | 'hold_amount' | 'actual_cost'>>(job: T): T {
  if (job.parent_batch_id) return job
  const children = childrenOf(job.id)
  if (!children.length) return job

  const childSuccess = children.reduce((sum, child) => sum + child.success_count, 0)
  const childEstimated = children.reduce((sum, child) => sum + child.estimated_cost, 0)
  const childHold = children.reduce((sum, child) => sum + child.hold_amount, 0)
  const childActual = children.reduce((sum, child) => sum + (child.actual_cost || 0), 0)
  const childActualReady = children.every(child => child.actual_cost !== null)
  const successCount = Math.min(job.item_count, job.success_count + childSuccess)
  const failCount = Math.max(0, job.item_count - successCount)
  const actualCost = job.actual_cost === null
    ? (childActualReady ? childActual : null)
    : job.actual_cost + childActual

  return {
    ...job,
    success_count: successCount,
    fail_count: failCount,
    status: failCount === 0 && TERMINAL_STATUSES.has(job.status) ? 'completed' : job.status,
    estimated_cost: job.estimated_cost + childEstimated,
    hold_amount: job.hold_amount + childHold,
    actual_cost: actualCost,
  }
}

/** A root job's retries: all of them once read in full (drawer or retry), else the page's. */
function childrenOf(batchId: string) {
  return familyChildren.value.get(batchId) || childrenByParent.value.get(batchId) || []
}

function hasChildJobs(batchId: string) {
  return childrenOf(batchId).length > 0
}

function toggleChildRows(batchId: string) {
  const next = new Set(expandedParentIds.value)
  if (next.has(batchId)) next.delete(batchId)
  else next.add(batchId)
  expandedParentIds.value = next
}

/* The row's "⋯": retry the failed items, delete the record. The pick (reported before the
   close) acts on the row held from the opening. */
const rowMenu = reactive<{ id: string | null; anchor: HTMLElement | null; row: BatchImageJobRow | null }>({ id: null, anchor: null, row: null })
const rowMenuOpen = computed({
  get: () => rowMenu.id !== null,
  set: (v: boolean) => {
    if (!v) rowMenu.id = null
  },
})
const rowMenuItems = computed<MenuItem[]>(() => {
  const job = rowMenu.row
  if (!job) return []
  const items: MenuItem[] = []
  if (phone.value && canDownload(job)) items.push({ key: 'download', label: t('batchImage.actions.downloadZip'), icon: 'download', disabled: downloading.value })
  if (canRetry(job)) items.push({ key: 'retry', label: t('batchImage.actions.retryFailedItems'), icon: 'refresh', disabled: retryingBatchId.value === job.id })
  if (canDeleteRecord(job)) items.push({ key: 'delete', label: t('batchImage.actions.deleteRecords'), icon: 'trash', danger: true, separator: items.length > 0, disabled: deletingBatchId.value === job.id })
  return items
})

function closeMoreMenu() {
  rowMenu.id = null
}

/** Whether "⋯" has anything to offer the row (a phone's holds the ZIP as well). */
function rowHasMenu(job: BatchImageJobRow) {
  return canRetry(job) || canDeleteRecord(job) || (phone.value && canDownload(job))
}

function openRowMenu(job: BatchImageJobRow, event: MouseEvent) {
  if (rowMenu.id === job.id) {
    rowMenu.id = null
    return
  }
  rowMenu.anchor = event.currentTarget as HTMLElement
  rowMenu.row = job
  rowMenu.id = job.id
}

function onRowMenu(item: MenuItem) {
  const job = rowMenu.row
  rowMenu.id = null
  rowMenu.row = null
  if (!job) return
  if (item.key === 'download') void downloadJob(job)
  if (item.key === 'retry') void retryFailedJob(job)
  if (item.key === 'delete') void deleteJob(job)
}

/* The list on paper: from 1024px the page scrolls and the header sticks under the bar (usePaperList). */
const tableAreaRef = ref<HTMLElement | null>(null)
const jobsTableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => jobsTableRef.value?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(columns.value) })

/* The filters: the search waits for typing to pause; the selects apply at once. */
let searchTimer: ReturnType<typeof setTimeout> | undefined
function onSearchInput(value: string) {
  filters.taskName = value
  clearTimeout(searchTimer)
  searchTimer = setTimeout(applyFilters, 300)
}

function setFilter(key: 'apiKeyId' | 'status' | 'downloaded', value: unknown) {
  filters[key] = value == null ? '' : String(value)
  applyFilters()
}

const optionText = (options: SelectOption[], value: unknown) => options.find((o) => o.value === value)?.label ?? String(value)

/** The chosen filters: chips on the bar from 768px, tags under the phone toolbar. */
const filterTags = computed<UsageFilterTag[]>(() => {
  const out: UsageFilterTag[] = []
  if (filters.taskName.trim()) out.push({ key: 'search', label: t('common.search'), text: filters.taskName.trim() })
  if (filters.apiKeyId) out.push({ key: 'apiKeyId', label: t('batchImage.columns.apiKey'), text: optionText(apiKeyFilterOptions.value, filters.apiKeyId) })
  if (filters.status) out.push({ key: 'status', label: t('common.status'), text: optionText(statusFilterOptions.value, filters.status) })
  if (filters.downloaded) out.push({ key: 'downloaded', label: t('batchImage.columns.downloadStatus'), text: optionText(downloadFilterOptions.value, filters.downloaded) })
  return out
})

function removeFilterTag(key: string) {
  if (key === 'search') filters.taskName = ''
  if (key === 'apiKeyId' || key === 'status' || key === 'downloaded') filters[key] = ''
  applyFilters()
}

/**
 * The list counts by cursor: no total. While a next page exists the pager takes "a full page, plus one" (Pagination's
 * totalExact = false), so a record deleted from this page does not take the next page away; the tool row reads
 * "1–20" then, "1–14 / 14" on the last page.
 */
const pageFrom = computed(() => (batchJobs.value.length ? (pagination.page - 1) * pagination.page_size + 1 : 0))
const pageTo = computed(() => (pagination.page - 1) * pagination.page_size + batchJobs.value.length)
const pagerTotal = computed(() => (pagination.has_more ? pagination.page * pagination.page_size + 1 : pageTo.value))
/** The page's rows for the tool row: no total while a next page exists (the list counts by cursor). */
const pageRange = computed(() =>
  batchJobs.value.length
    ? { from: pageFrom.value, to: pageTo.value, total: pagination.has_more ? null : pageTo.value }
    : { from: 0, to: 0, total: 0 }
)
const rangeText = computed(() => {
  if (!batchJobs.value.length) return '0 / 0'
  return pagination.has_more
    ? `${pageFrom.value}–${pageTo.value}`
    : t('admin.listDesk.range', { from: pageFrom.value, to: pageTo.value, total: pageTo.value })
})

/* The drawer: a row click (not on its controls) opens it; J / K walk the page's rows. */
const drawerOpen = computed(() => !!selectedBatchId.value)
const drawerRow = computed(() => visibleBatchJobs.value.find(job => job.id === selectedBatchId.value) || null)
const drawerIndex = computed(() => visibleBatchJobs.value.findIndex(job => job.id === selectedBatchId.value))
const drawerTitle = computed(() => {
  const job = currentJob.value || drawerRow.value
  return job ? taskTitle(job) : ''
})
/** The head's figures: the row's (with its retries summed) until the job itself has loaded. */
const drawerDisplay = computed(() => {
  if (currentJob.value) return displayJob(currentJob.value)
  return drawerRow.value ? displayJob(drawerRow.value) : null
})
const drawerDownloadedAt = computed(() => currentJob.value?.downloaded_at ?? drawerRow.value?.downloaded_at ?? null)
const drawerHasChildren = computed(() => !!selectedBatchId.value && hasChildJobs(detailRootBatchId()))

let rowClickOnControl = false
function noteRowClickTarget(event: MouseEvent) {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [data-stop], .dt-select')
}

function onRowClick(row: BatchImageJobRow) {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  selectJob(row.id)
}

function stepDrawer(dir: -1 | 1) {
  const next = visibleBatchJobs.value[drawerIndex.value + dir]
  if (next) selectJob(next.id)
}

function jobRowClass(row: BatchImageJobRow) {
  return selectedBatchId.value === row.id ? 'is-active' : undefined
}

function cancelPromptPopoverClose() {
  if (!promptPopoverCloseTimer) return
  clearTimeout(promptPopoverCloseTimer)
  promptPopoverCloseTimer = null
}

function cancelPromptPopoverOpen() {
  if (!promptPopoverOpenTimer) return
  clearTimeout(promptPopoverOpenTimer)
  promptPopoverOpenTimer = null
}

function closePromptPopover() {
  promptFollower?.stop()
  promptFollower = undefined
  cancelPromptPopoverOpen()
  cancelPromptPopoverClose()
  promptPopover.visible = false
  promptPopover.text = ''
  promptPopover.style = {}
  activePromptPopoverTarget = null
}

function schedulePromptPopoverClose() {
  cancelPromptPopoverOpen()
  cancelPromptPopoverClose()
  promptPopoverCloseTimer = setTimeout(() => {
    closePromptPopover()
  }, 180)
}

function schedulePromptPopoverOpen(event: MouseEvent | PointerEvent, text: string) {
  const target = event.currentTarget as HTMLElement | null
  if (!target) return
  const value = String(text || '').trim()
  if (!value || value === '-') return
  activePromptPopoverTarget = target
  cancelPromptPopoverOpen()
  cancelPromptPopoverClose()
  promptPopoverOpenTimer = setTimeout(() => {
    if (activePromptPopoverTarget !== target || !document.body.contains(target)) return
    openPromptPopover(target, value)
  }, 520)
}

function showPromptPopover(event: MouseEvent | FocusEvent, text: string) {
  const value = String(text || '').trim()
  if (!value || value === '-') return
  const target = event.currentTarget as HTMLElement | null
  cancelPromptPopoverClose()
  cancelPromptPopoverOpen()
  if (!target) return
  activePromptPopoverTarget = target
  openPromptPopover(target, value)
}

function openPromptPopover(target: HTMLElement, value: string) {
  promptFollower?.stop()
  promptFollower = followAnchor(target, placePromptPopover, closePromptPopover)
  promptPopover.text = value
  promptPopover.visible = true
  promptFollower.place()
}

function placePromptPopover(rect: DOMRect) {
  if ((rect.width || rect.height) && (rect.bottom <= 0 || rect.top >= window.innerHeight)) return closePromptPopover
  const inset = 12
  const gap = 8
  const width = Math.min(420, window.innerWidth - 2 * inset)
  const left = Math.max(inset, Math.min(rect.left, window.innerWidth - width - inset))
  const above = Math.max(0, rect.top - gap - inset)
  const below = Math.max(0, window.innerHeight - rect.bottom - gap - inset)
  const maxHeight = Math.max(above, below)
  const style = {
    width: `${width}px`,
    left: '0',
    top: below >= above ? '0' : 'auto',
    bottom: below >= above ? 'auto' : '0',
    translate: `${left}px ${below >= above ? rect.bottom + gap : rect.top - gap - window.innerHeight}px`,
    maxHeight: `${maxHeight}px`,
  }
  return () => {
    if (Object.entries(style).some(([key, val]) => promptPopover.style[key] !== val)) promptPopover.style = style
  }
}

function copyPromptPopover() {
  if (!promptPopover.text) return
  void copyToClipboard(promptPopover.text, { key: 'prompt' })
}

/**
 * One page of the merged list: each key's page from its own offset, merged newest first (a tie keeps the keys' order and
 * each key's own order), the page's size kept. What a key had over stays its for the next page, whose offsets this
 * page's take writes; a next page exists while any key has rows left.
 */
async function loadBatchJobs() {
  const keys = filteredApiKeys.value
  const seq = ++jobsRequestSeq
  if (!keys.length) {
    batchJobs.value = []
    pagination.has_more = false
    loadingJobs.value = false
    return
  }
  if (!pageStarts[pagination.page - 1]) {
    pagination.page = 1
    pageStarts = [{}]
  }
  const page = pagination.page
  const size = pagination.page_size
  const start = pageStarts[page - 1]
  loadingJobs.value = true
  closeMoreMenu()
  try {
    const options = listOptions()
    const lists = await Promise.all(keys.map(async (key) => {
      const result = await listBatchImageJobs(key.key, { ...options, limit: size, cursor: String(start[key.id] || 0) })
      return {
        key,
        hasMore: Boolean(result.has_more),
        rows: (result.data || []).map(job => toJobRow(job, key)),
      }
    }))
    if (seq !== jobsRequestSeq) return
    const merged = lists
      .flatMap((list, keyIndex) => list.rows.map((row, rowIndex) => ({ row, keyIndex, rowIndex })))
      .sort((a, b) => b.row.created_at - a.row.created_at || a.keyIndex - b.keyIndex || a.rowIndex - b.rowIndex)
      .slice(0, size)
    const taken = lists.map((_, keyIndex) => merged.filter(entry => entry.keyIndex === keyIndex).length)
    const next: KeyOffsets = { ...start }
    lists.forEach((list, keyIndex) => { next[list.key.id] = (start[list.key.id] || 0) + taken[keyIndex] })
    pageStarts = [...pageStarts.slice(0, page), next]
    batchJobs.value = applyChildCounts(merged.map(entry => entry.row))
    pagination.has_more = lists.some((list, keyIndex) => list.hasMore || taken[keyIndex] < list.rows.length)
    pendingRetryCounts.value = new Map()
    selectedJobIds.value = new Set([...selectedJobIds.value].filter(id => visibleBatchJobs.value.some(job => job.id === id)))
  } catch (error: any) {
    if (seq !== jobsRequestSeq) return
    appStore.showError(batchImageErrorMessage(error, batchImageText('loadJobsFailed')))
  } finally {
    if (seq === jobsRequestSeq) loadingJobs.value = false
  }
}

/** Moves the offsets of the pages from `fromPage` on for one key (a job made or deleted moves that key's list). */
function shiftPageStarts(keyId: number, delta: number, fromPage: number) {
  pageStarts = pageStarts.map((offsets, index) => {
    if (index + 1 < fromPage || offsets[keyId] === undefined) return offsets
    return { ...offsets, [keyId]: Math.max(0, offsets[keyId] + delta) }
  })
}

function upsertJob(job: BatchImageJob, key: ApiKey | null = selectedApiKey.value) {
  const next = toJobRow(job, key)
  const index = batchJobs.value.findIndex(item => item.id === job.id)
  if (index >= 0) {
    const rows = [...batchJobs.value]
    rows[index] = { ...next, is_child: rows[index].is_child }
    batchJobs.value = applyChildCounts(rows)
    return
  }
  // A new job is its key's newest: every page after the first starts one later in that key's list. The row it pushes
  // off this page's end opens the next page instead.
  const rows = [next, ...batchJobs.value]
  const dropped = rows.length > pagination.page_size ? rows[rows.length - 1] : null
  shiftPageStarts(next.api_key_id, 1, 2)
  if (dropped) shiftPageStarts(dropped.api_key_id, -1, pagination.page + 1)
  batchJobs.value = applyChildCounts(rows.slice(0, pagination.page_size))
}

function handlePageChange(page: number) {
  if (page < 1 || page === pagination.page) return
  pagination.page = page
  selectedJobIds.value = new Set()
  paper.scrollToList(() => jobsTableRef.value?.tableWrapperEl?.scrollTo({ top: 0 }))
  void loadBatchJobs()
}

function handlePageSizeChange(value: string | number | boolean | null) {
  if (value === null || typeof value === 'boolean') return
  const nextSize = Math.min(Math.max(Number(value) || 20, 1), 100)
  pagination.page_size = nextSize
  pagination.page = 1
  pageStarts = [{}]
  setPersistedPageSize(nextSize)
  selectedJobIds.value = new Set()
  void loadBatchJobs()
}

function openCreateModal() {
  showCreateModal.value = true
  if (!apiKeys.value.length) {
    void loadApiKeys()
  }
}

function closeCreateModal() {
  if (submitting.value) return
  showCreateModal.value = false
  resetCreateDraft()
}

function resetCreateDraft() {
  form.taskName = ''
  form.responseMimeType = 'image/png'
  promptRows.value = []
  promptDraft.value = ''
  customIdDraft.value = ''
  outputCountDraft.value = 1
  referenceImageDrafts.value = []
}

/** Points the drawer at a job (or at none): the reads still out for the one before are retired. */
function setDetail(batchId: string, keyId: number, job: BatchImageJob | null = null) {
  detailToken += 1
  jobReadSeq += 1
  itemsReadSeq += 1
  refreshing.value = false
  loadingItems.value = false
  closePromptPopover()
  currentJob.value = job
  selectedBatchId.value = batchId
  selectedBatchApiKeyId.value = keyId
  items.value = []
  clearItemPreviews()
}

function closeDetail() {
  stopPolling()
  setDetail('', 0)
}

function keyForSelectedBatch(): ApiKey | null {
  if (selectedBatchApiKeyId.value) {
    const key = geminiApiKeys.value.find(item => item.id === selectedBatchApiKeyId.value)
    if (key) return key
  }
  return selectedApiKey.value
}

function requireApiKey(): ApiKey | null {
  if (!selectedApiKey.value) {
    appStore.showError(batchImageText('selectApiKey'))
    return null
  }
  return selectedApiKey.value
}

function validateForm(): boolean {
  if (!requireApiKey()) return false
  if (!form.model) {
    appStore.showError(availableBatchImageModels.value.length === 0 ? batchImageText('noModelsForKey') : batchImageText('selectModel'))
    return false
  }
  if (parsedItems.value.length === 0) {
    appStore.showError(batchImageText('promptRequired'))
    return false
  }
  if (estimatedOutputCount.value > BATCH_IMAGE_MAX_OUTPUTS_PER_JOB) {
    appStore.showError(batchImageText('tooManyOutputImages'))
    return false
  }
  const refLimit = selectedModelReferenceLimit.value
  if (promptRows.value.some(row => row.reference_images.length > refLimit)) {
    appStore.showError(batchImageText('tooManyReferenceImages'))
    return false
  }
  return true
}

async function submitJob() {
  if (submitting.value) return
  if (promptDraft.value.trim()) addPromptRow()
  if (!validateForm()) return
  const key = requireApiKey()
  if (!key) return
	  submitting.value = true
	  try {
	    const job = await submitBatchImageJob(
	      key.key,
	      {
	        model: form.model,
        task_name: form.taskName.trim() || defaultTaskName(),
        image_size: '1K',
        response_mime_type: form.responseMimeType,
        items: parsedItems.value,
	      },
	      `xy2api-ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
	    )
	    setDetail(job.id, key.id, job)
	    upsertJob(job, key)
	    showCreateModal.value = false
	    resetCreateDraft()
	    appStore.showSuccess(batchImageText('submitted'))
	    void loadItems()
	    startPolling()
  } catch (error: any) {
    appStore.showError(batchImageErrorMessage(error, batchImageText('submitFailed')))
  } finally {
    submitting.value = false
  }
}

async function refreshSelected() {
  const batchId = selectedBatchId.value
  if (!batchId) return
  const key = keyForSelectedBatch() || requireApiKey()
  if (!key) return
  const token = detailToken
  const read = ++jobReadSeq
  refreshing.value = true
  try {
    const job = await getBatchImageJob(key.key, batchId)
    if (token !== detailToken || read !== jobReadSeq) return
    currentJob.value = job
    upsertJob(job, key)
    if (TERMINAL_STATUSES.has(job.status)) stopPolling()
  } catch (error: any) {
    if (token !== detailToken || read !== jobReadSeq) return
    appStore.showError(batchImageErrorMessage(error, batchImageText('refreshFailed')))
  } finally {
    if (token === detailToken && read === jobReadSeq) refreshing.value = false
  }
}

async function refreshDetail() {
  await Promise.all([
    refreshSelected(),
    loadItems(),
  ])
}

function selectJob(batchId: string) {
  const row = batchJobs.value.find(job => job.id === batchId)
  const keyId = row?.api_key_id && geminiApiKeys.value.some(key => key.id === row.api_key_id) ? row.api_key_id : 0
  if (keyId) form.apiKeyId = keyId
  setDetail(batchId, keyId)
  void refreshSelected()
  void loadItems()
}

function startPolling() {
  stopPolling()
  pollTimer = setInterval(() => {
    if (!currentJob.value || TERMINAL_STATUSES.has(currentJob.value.status)) {
      stopPolling()
      return
    }
    void refreshSelected()
  }, 8000)
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function canCancel(job: Pick<BatchImageJob, 'status'>) {
  return !TERMINAL_STATUSES.has(job.status)
}

function canDownload(job: Pick<BatchImageJob, 'status' | 'success_count'>) {
  return job.status === 'completed' && job.success_count > 0
}

/**
 * Whether a job offers the retry (its drawer and its row's menu ask the same): a finished job with failed items no retry
 * has made good. Counted from its family's items once they are read, from the figures until then.
 */
function canRetry(job: BatchImageJobRow | BatchImageJob) {
  const display = displayJob(job)
  if (!TERMINAL_STATUSES.has(display.status)) return false
  const pending = pendingRetryCounts.value.get(job.id)
  return pending === undefined ? display.fail_count > 0 : pending > 0
}

function setPendingRetryCount(batchId: string, count: number) {
  const next = new Map(pendingRetryCounts.value)
  next.set(batchId, count)
  pendingRetryCounts.value = next
}

function isDownloadingJob(batchId: string) {
  return downloading.value && downloadingBatchId.value === batchId
}

function applyJobApiKey(job: BatchImageJobRow | Pick<BatchImageJob, 'id'>) {
  if ('api_key_id' in job && job.api_key_id && geminiApiKeys.value.some(key => key.id === job.api_key_id)) {
    form.apiKeyId = job.api_key_id
  }
}

function apiKeyForJob(job: BatchImageJobRow | Pick<BatchImageJob, 'id'>): ApiKey | null {
  if ('api_key_id' in job && job.api_key_id) {
    return geminiApiKeys.value.find(key => key.id === job.api_key_id) || null
  }
  return selectedApiKey.value
}

function toggleJobSelection(batchId: string, checked: boolean) {
  const next = new Set(selectedJobIds.value)
  if (checked) next.add(batchId)
  else next.delete(batchId)
  selectedJobIds.value = next
}

function canDeleteRecord(job: Pick<BatchImageJob, 'status'>) {
  return TERMINAL_STATUSES.has(job.status)
}

/** The drawer's job once its own read has come back (the writes act on it alone, never on a row still loading). */
const loadedDetailJob = computed(() => (currentJob.value && currentJob.value.id === selectedBatchId.value ? currentJob.value : null))

async function cancelSelected() {
  const target = loadedDetailJob.value
  if (!target) return
  const key = keyForSelectedBatch() || requireApiKey()
  if (!key) return
  if (!window.confirm(batchImageText('cancelConfirm'))) return
  const token = detailToken
  cancelling.value = true
  try {
    const job = await cancelBatchImageJob(key.key, target.id)
    upsertJob(job, key)
    if (token === detailToken) {
      jobReadSeq += 1
      refreshing.value = false
      currentJob.value = job
    }
    appStore.showSuccess(batchImageText('cancelled'))
  } catch (error: any) {
    appStore.showError(batchImageErrorMessage(error, batchImageText('cancelFailed')))
  } finally {
    cancelling.value = false
  }
}

async function downloadSelected() {
  const target = loadedDetailJob.value
  if (!target) return
  await downloadJob(target)
}

async function retrySelected() {
  const target = loadedDetailJob.value
  if (!target) return
  await retryFailedJob(target)
}

async function retryFailedJob(job: BatchImageJobRow | BatchImageJob) {
  if (!canRetry(job) || retryingBatchId.value) return
  closeMoreMenu()
  const key = apiKeyForJob(job) || keyForSelectedBatch() || requireApiKey()
  if (!key) return
  retryingBatchId.value = job.id
  try {
    const pending = await pendingRetryItems(key, job)
    setPendingRetryCount(job.id, pending.length)
    if (pending.length === 0) {
      appStore.showError(batchImageText('retryNothingLeft'))
      return
    }
    const failedItems = pending
      .map(item => ({ custom_id: retryCustomID(item.custom_id), prompt: String(item.prompt_preview || '').trim() }))
      .filter(item => item.prompt)
    if (failedItems.length === 0) {
      appStore.showError(batchImageText('retryMissingPrompts'))
      return
    }
    const retryJob = await submitBatchImageJob(
      key.key,
      {
        model: job.model,
        task_name: `${job.task_name || defaultTaskName()} ${t('batchImage.messages.retryTaskNameSuffix')}`,
        parent_batch_id: rootBatchIdForRetry(job),
        provider: job.provider,
        image_size: '1K',
        response_mime_type: form.responseMimeType,
        items: failedItems,
      },
      `xy2api-ui-retry-${job.id}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    )
    // What was left now rides on the new retry.
    setPendingRetryCount(job.id, 0)
    if (retryJob.parent_batch_id) {
      const family = familyChildren.value.get(retryJob.parent_batch_id)
      if (family) setFamilyChildren(retryJob.parent_batch_id, [...family, toJobRow(retryJob, key)])
    }
    setDetail(retryJob.id, key.id, retryJob)
    upsertJob(retryJob, key)
    if (retryJob.parent_batch_id) {
      expandedParentIds.value = new Set([...expandedParentIds.value, retryJob.parent_batch_id])
    }
    appStore.showSuccess(batchImageText('retrySubmitted'))
    void loadItems()
    startPolling()
  } catch (error: any) {
    appStore.showError(batchImageErrorMessage(error, batchImageText('retryFailed')))
  } finally {
    retryingBatchId.value = ''
  }
}

/** Every item of a job, page by page to the end (the backend's page is capped; a job holds 200 by default). */
async function listAllItems(apiKey: string, batchId: string): Promise<BatchImageItem[]> {
  const all: BatchImageItem[] = []
  for (;;) {
    const result = await listBatchImageItems(apiKey, batchId, '', all.length ? { limit: ITEMS_PAGE_LIMIT, cursor: String(all.length) } : { limit: ITEMS_PAGE_LIMIT })
    const rows = result.data || []
    all.push(...rows)
    if (!result.has_more || !rows.length) return all
  }
}

/**
 * A root job's retries in full. They are newer than the job and go out with its key, so its key's list from the job's
 * creation holds them all, whatever page or filter the list shows.
 */
async function loadFamilyChildren(key: ApiKey, root: Pick<BatchImageJobRow, 'id' | 'created_at'>) {
  const found = new Map<string, BatchImageJobRow>()
  for (let offset = 0; ;) {
    const result = await listBatchImageJobs(key.key, { limit: JOBS_PAGE_LIMIT, cursor: String(offset), from: String(root.created_at) })
    const rows = result.data || []
    for (const job of rows) {
      if (job.parent_batch_id === root.id) found.set(job.id, toJobRow(job, key))
    }
    if (!result.has_more || !rows.length) break
    offset += rows.length
  }
  for (const child of childrenByParent.value.get(root.id) || []) {
    if (!found.has(child.id)) found.set(child.id, child)
  }
  const children = [...found.values()].sort((a, b) => a.created_at - b.created_at)
  setFamilyChildren(root.id, children)
  return children
}

function setFamilyChildren(rootId: string, children: BatchImageJobRow[]) {
  const next = new Map(familyChildren.value)
  next.set(rootId, children)
  familyChildren.value = next
}

/** Whether a root job may have retries: only a finished one with failures was ever retried. */
function mayHaveChildren(job: Pick<BatchImageJob, 'parent_batch_id' | 'status' | 'fail_count'>) {
  return !job.parent_batch_id && TERMINAL_STATUSES.has(job.status) && job.fail_count > 0
}

/**
 * The failed items of a job still to retry: its failed items, less those whose original item has an image from any job
 * of the family (the root or a retry), or sits in a retry still under way. The drawer and the retry read this one set.
 */
function unrecoveredFailures(own: BatchImageItem[], family: Array<BatchImageItem & { busy?: boolean }>) {
  const covered = new Set(family.filter(item => item.busy || isSuccessfulImageItem(item)).map(item => retrySourceCustomID(item.custom_id)))
  return own.filter(item => item.status === 'failed' && !covered.has(retrySourceCustomID(item.custom_id)))
}

/** A family's items, each told whether its job is still under way. */
function familyItems(jobs: Array<Pick<BatchImageJob, 'id' | 'status'>>, itemsByJob: BatchImageItem[][]) {
  return jobs.flatMap((job, index) => itemsByJob[index].map(entry => ({ ...entry, busy: !TERMINAL_STATUSES.has(job.status) })))
}

/** The items a retry of the job sends: read fresh, the family's items in full. */
async function pendingRetryItems(key: ApiKey, job: BatchImageJobRow | BatchImageJob) {
  const rootId = rootBatchIdForRetry(job)
  let root: Pick<BatchImageJobRow, 'id' | 'created_at' | 'status'> | null = rootId === job.id ? job : batchJobs.value.find(row => row.id === rootId) || null
  if (!root) root = await getBatchImageJob(key.key, rootId)
  const children = await loadFamilyChildren(key, root)
  const members: Array<Pick<BatchImageJob, 'id' | 'status'>> = [root, ...children]
  if (!members.some(member => member.id === job.id)) members.push(job)
  const memberItems = await Promise.all(members.map(member => listAllItems(key.key, member.id)))
  const own = memberItems[members.findIndex(member => member.id === job.id)]
  return unrecoveredFailures(own, familyItems(members, memberItems))
}

function retryCustomID(customID: string) {
  const base = String(customID || 'item').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'item'
  return `${base}_retry_${Date.now().toString(36)}`
}

function rootBatchIdForRetry(job: BatchImageJobRow | BatchImageJob) {
  return job.parent_batch_id || job.id
}

async function downloadJob(job: (BatchImageJobRow | Pick<BatchImageJob, 'id'>)) {
  if (downloading.value) return
  closeMoreMenu()
  applyJobApiKey(job)
  const key = apiKeyForJob(job) || requireApiKey()
  if (!key) return
  downloading.value = true
  downloadingBatchId.value = job.id
  try {
    const blob = await downloadBatchImageZip(key.key, job.id)
    saveBlob(blob, `${job.id}.zip`)
    markJobDownloaded(job.id)
  } catch (error: any) {
    appStore.showError(batchImageErrorMessage(error, batchImageText('downloadFailed')))
  } finally {
    downloading.value = false
    downloadingBatchId.value = ''
  }
}

async function downloadSelectedJobs() {
  if (bulkDownloading.value || selectedDownloadableRows.value.length === 0) return
  bulkDownloading.value = true
  try {
    for (const row of selectedDownloadableRows.value) {
      const key = apiKeyForJob(row)
      if (!key) continue
      downloading.value = true
      downloadingBatchId.value = row.id
      const blob = await downloadBatchImageZip(key.key, row.id)
      saveBlob(blob, `${row.id}.zip`)
      markJobDownloaded(row.id)
    }
    appStore.showSuccess(batchImageText('batchDownloadStarted'))
  } catch (error: any) {
    appStore.showError(batchImageErrorMessage(error, batchImageText('downloadFailed')))
  } finally {
    bulkDownloading.value = false
    downloading.value = false
    downloadingBatchId.value = ''
  }
}

async function deleteJob(job: BatchImageJobRow) {
  if (!canDeleteRecord(job) || deletingBatchId.value) return
  closeMoreMenu()
  const key = apiKeyForJob(job)
  if (!key) return
  if (!window.confirm(batchImageText('deleteConfirm'))) return
  deletingBatchId.value = job.id
  try {
    await deleteBatchImageJobRecord(key.key, job.id)
    removeJobFromList(job.id)
    appStore.showSuccess(batchImageText('deleted'))
  } catch (error: any) {
    appStore.showError(batchImageErrorMessage(error, batchImageText('deleteFailed')))
  } finally {
    deletingBatchId.value = ''
  }
}

async function deleteSelectedJobs() {
  const rows = selectedRows.value.filter(job => canDeleteRecord(job))
  if (bulkDeleting.value || rows.length === 0) return
  if (!window.confirm(batchImageText('deleteSelectedConfirm'))) return
  bulkDeleting.value = true
  try {
    for (const row of rows) {
      const key = apiKeyForJob(row)
      if (!key) continue
      deletingBatchId.value = row.id
      await deleteBatchImageJobRecord(key.key, row.id)
      removeJobFromList(row.id)
    }
    appStore.showSuccess(batchImageText('deleted'))
  } catch (error: any) {
    appStore.showError(batchImageErrorMessage(error, batchImageText('deleteFailed')))
  } finally {
    bulkDeleting.value = false
    deletingBatchId.value = ''
  }
}

function markJobDownloaded(batchId: string) {
  const downloadedAt = Math.floor(Date.now() / 1000)
  batchJobs.value = batchJobs.value.map(job => job.id === batchId ? { ...job, downloaded_at: job.downloaded_at || downloadedAt } : job)
  if (currentJob.value?.id === batchId && !currentJob.value.downloaded_at) {
    currentJob.value = { ...currentJob.value, downloaded_at: downloadedAt }
  }
}

function removeJobFromList(batchId: string) {
  const removed = batchJobs.value.find(job => job.id === batchId)
  // A deleted job leaves its key's list: the pages after this one start one sooner in it.
  if (removed) shiftPageStarts(removed.api_key_id, -1, pagination.page + 1)
  batchJobs.value = batchJobs.value.filter(job => job.id !== batchId)
  toggleJobSelection(batchId, false)
  if (currentJob.value?.id === batchId) closeDetail()
}

function canLoadItemPreview(item: BatchImageItem) {
  return (item.status === 'succeeded' || item.status === 'success') && item.image_count > 0
}

function isSuccessfulImageItem(item: Pick<BatchImageItem, 'status' | 'image_count'>) {
  return (item.status === 'succeeded' || item.status === 'success') && item.image_count > 0
}

function detailRootBatchId() {
  return currentJob.value?.parent_batch_id || selectedBatchId.value || currentJob.value?.id || ''
}

function isChildDetailItem(item: Pick<BatchImageDetailItem, 'batch_id'>) {
  const rootBatchId = detailRootBatchId()
  return Boolean(rootBatchId && item.batch_id && item.batch_id !== rootBatchId)
}

function retrySourceCustomID(customID: string) {
  return String(customID || '').replace(/(?:_retry_[a-z0-9]+)+$/i, '')
}

function isRecoveredOriginalFailure(item: BatchImageDetailItem) {
  const rootBatchId = detailRootBatchId()
  return Boolean(
    rootBatchId
    && item.batch_id === rootBatchId
    && item.status === 'failed'
    && recoveredOriginalCustomIds.value.has(item.custom_id),
  )
}

function previewCacheSupported() {
  return typeof window !== 'undefined' && 'indexedDB' in window
}

function previewCacheKey(batchId: string, customID: string, imageIndex = 0) {
  return [batchId, customID, imageIndex].map(part => encodeURIComponent(String(part))).join(':')
}

function itemPreviewKey(item: Pick<BatchImageItem, 'batch_id' | 'custom_id'>) {
  return previewCacheKey(item.batch_id || selectedBatchId.value || currentJob.value?.id || '', item.custom_id, 0)
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function openPreviewCacheDB(): Promise<IDBDatabase | null> {
  if (!previewCacheSupported()) return Promise.resolve(null)
  if (previewCacheDBPromise) return previewCacheDBPromise

  previewCacheDBPromise = new Promise((resolve) => {
    const request = window.indexedDB.open(PREVIEW_CACHE_DB_NAME, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(PREVIEW_CACHE_STORE_NAME)) {
        const store = db.createObjectStore(PREVIEW_CACHE_STORE_NAME, { keyPath: 'key' })
        store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => resolve(null)
    request.onblocked = () => resolve(null)
  })
  return previewCacheDBPromise
}

async function getCachedPreviewBlob(cacheKey: string): Promise<Blob | null> {
  const db = await openPreviewCacheDB()
  if (!db) return null
  const record = await idbRequest<PreviewCacheRecord | undefined>(
    db.transaction(PREVIEW_CACHE_STORE_NAME, 'readonly').objectStore(PREVIEW_CACHE_STORE_NAME).get(cacheKey),
  ).catch(() => undefined)
  if (!record?.blob) return null

  const now = Date.now()
  if (now - record.createdAt > PREVIEW_CACHE_MAX_AGE_MS) {
    void deleteCachedPreview(cacheKey)
    return null
  }
  void touchCachedPreview(cacheKey, now)
  return record.blob
}

async function hydrateCachedItemPreviews(detailItems: BatchImageDetailItem[]) {
  const previewableItems = detailItems.filter(item => canLoadItemPreview(item))
  if (!previewableItems.length || !previewCacheSupported()) return

  await Promise.all(previewableItems.map(async (item) => {
    const batchId = item.batch_id || selectedBatchId.value || currentJob.value?.id || ''
    const previewKey = itemPreviewKey(item)
    if (!batchId || itemPreviewUrls[previewKey] || previewErrorIds.value.has(previewKey)) return
    const cached = await getCachedPreviewBlob(previewCacheKey(batchId, item.custom_id, 0)).catch(() => null)
    if (!cached || itemPreviewUrls[previewKey]) return
    itemPreviewUrls[previewKey] = URL.createObjectURL(cached)
  }))
}

async function putCachedPreviewBlob(cacheKey: string, blob: Blob) {
  const db = await openPreviewCacheDB()
  if (!db) return
  const now = Date.now()
  const record: PreviewCacheRecord = {
    key: cacheKey,
    blob,
    size: blob.size,
    createdAt: now,
    lastAccessedAt: now,
  }
  await idbRequest(db.transaction(PREVIEW_CACHE_STORE_NAME, 'readwrite').objectStore(PREVIEW_CACHE_STORE_NAME).put(record)).catch(() => null)
  void cleanupPreviewCache()
}

async function touchCachedPreview(cacheKey: string, lastAccessedAt: number) {
  const db = await openPreviewCacheDB()
  if (!db) return
  const record = await idbRequest<PreviewCacheRecord | undefined>(
    db.transaction(PREVIEW_CACHE_STORE_NAME, 'readonly').objectStore(PREVIEW_CACHE_STORE_NAME).get(cacheKey),
  ).catch(() => undefined)
  if (!record) return
  record.lastAccessedAt = lastAccessedAt
  await idbRequest(db.transaction(PREVIEW_CACHE_STORE_NAME, 'readwrite').objectStore(PREVIEW_CACHE_STORE_NAME).put(record)).catch(() => null)
}

async function deleteCachedPreview(cacheKey: string) {
  const db = await openPreviewCacheDB()
  if (!db) return
  await idbRequest(db.transaction(PREVIEW_CACHE_STORE_NAME, 'readwrite').objectStore(PREVIEW_CACHE_STORE_NAME).delete(cacheKey)).catch(() => null)
}

async function cleanupPreviewCache() {
  const db = await openPreviewCacheDB()
  if (!db) return
  const records = await idbRequest<PreviewCacheRecord[]>(
    db.transaction(PREVIEW_CACHE_STORE_NAME, 'readonly').objectStore(PREVIEW_CACHE_STORE_NAME).getAll(),
  ).catch(() => [])
  if (!records.length) return

  const now = Date.now()
  const sorted = [...records].sort((a, b) => a.lastAccessedAt - b.lastAccessedAt)
  const deleteKeys = new Set<string>()
  let totalBytes = 0
  let keptCount = 0

  for (const record of sorted) {
    if (now - record.createdAt > PREVIEW_CACHE_MAX_AGE_MS) {
      deleteKeys.add(record.key)
      continue
    }
    totalBytes += record.size || record.blob?.size || 0
    keptCount += 1
  }

  for (const record of sorted) {
    if (deleteKeys.has(record.key)) continue
    if (keptCount <= PREVIEW_CACHE_MAX_ENTRIES && totalBytes <= PREVIEW_CACHE_MAX_BYTES) break
    deleteKeys.add(record.key)
    totalBytes -= record.size || record.blob?.size || 0
    keptCount -= 1
  }

  if (!deleteKeys.size) return
  const store = db.transaction(PREVIEW_CACHE_STORE_NAME, 'readwrite').objectStore(PREVIEW_CACHE_STORE_NAME)
  for (const key of deleteKeys) {
    store.delete(key)
  }
}

async function createThumbnailBlob(blob: Blob): Promise<Blob> {
  const source = await loadPreviewImageSource(blob)
  const width = source.width
  const height = source.height
  const scale = Math.min(1, PREVIEW_THUMBNAIL_MAX_EDGE / Math.max(width, height))
  const targetWidth = Math.max(1, Math.round(width * scale))
  const targetHeight = Math.max(1, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = targetWidth
  canvas.height = targetHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.drawImage(source.image, 0, 0, targetWidth, targetHeight)
  source.close()
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((thumbnail) => {
      if (thumbnail) resolve(thumbnail)
      else reject(new Error('thumbnail unavailable'))
    }, 'image/webp', PREVIEW_THUMBNAIL_QUALITY)
  })
}

async function loadPreviewImageSource(blob: Blob): Promise<{ image: PreviewImageSource, width: number, height: number, close: () => void }> {
  if ('createImageBitmap' in window) {
    const bitmap = await window.createImageBitmap(blob)
    return {
      image: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    }
  }

  const url = URL.createObjectURL(blob)
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error('image unavailable'))
      img.src = url
    })
    return {
      image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      close: () => URL.revokeObjectURL(url),
    }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

async function loadItems() {
  const batchId = selectedBatchId.value
  if (!batchId) return
  const key = keyForSelectedBatch() || requireApiKey()
  if (!key) return
  const token = detailToken
  const read = ++itemsReadSeq
  loadingItems.value = true
  try {
    clearItemPreviews()
    const jobs = await detailJobsForBatch(batchId, key)
    const results = await Promise.all(jobs.map(async (job) => {
      const rows = await listAllItems(key.key, job.id)
      return rows.map(item => ({
        ...item,
        batch_id: job.id,
        source_task_name: detailSourceName(job, batchId),
      }))
    }))
    if (token !== detailToken || read !== itemsReadSeq) return
    const detailItems = results.flat()
    items.value = detailItems
    // A finished root's drawer holds its whole family: the count its retry would send is known now.
    if (jobs[0] && !jobs[0].parent_batch_id && TERMINAL_STATUSES.has(jobs[0].status)) setPendingRetryCount(batchId, unrecoveredFailures(results[0], familyItems(jobs, results)).length)
    void hydrateCachedItemPreviews(detailItems)
  } catch (error: any) {
    if (token !== detailToken || read !== itemsReadSeq) return
    appStore.showError(batchImageErrorMessage(error, batchImageText('loadItemsFailed')))
  } finally {
    if (token === detailToken && read === itemsReadSeq) loadingItems.value = false
  }
}

/** The jobs whose items the drawer lists: a retry alone; a root with all its retries, read in full. */
async function detailJobsForBatch(batchId: string, key: ApiKey): Promise<BatchImageJobRow[]> {
  const row = batchJobs.value.find(job => job.id === batchId)
  const base = row || (currentJob.value && currentJob.value.id === batchId ? toJobRow(currentJob.value, key) : null)
  if (!base) return []
  if (base.parent_batch_id) return [base]
  const children = mayHaveChildren(base) ? await loadFamilyChildren(key, base) : childrenOf(base.id)
  return [base, ...children]
}

function detailSourceName(job: Pick<BatchImageJobRow, 'id' | 'task_name' | 'parent_batch_id' | 'created_at'>, rootBatchId: string) {
  const name = taskTitle(job)
  if (job.id === rootBatchId) return t('batchImage.detail.mainTask', { name })
  return t('batchImage.detail.childTask', { name })
}

async function loadItemPreview(item: BatchImageItem) {
  const batchId = item.batch_id || selectedBatchId.value || currentJob.value?.id || ''
  const previewKey = itemPreviewKey(item)
  if (!batchId || !canLoadItemPreview(item) || (itemPreviewUrls[previewKey] && !previewErrorIds.value.has(previewKey))) return
  const key = keyForSelectedBatch() || requireApiKey()
  if (!key) return
  const cacheKey = previewCacheKey(batchId, item.custom_id, 0)
  previewLoadingIds.value = new Set([...previewLoadingIds.value, previewKey])
  try {
    previewErrorIds.value = new Set([...previewErrorIds.value].filter(id => id !== previewKey))
    if (itemPreviewUrls[previewKey]) {
      URL.revokeObjectURL(itemPreviewUrls[previewKey])
      delete itemPreviewUrls[previewKey]
    }
    const cached = await getCachedPreviewBlob(cacheKey)
    if (cached) {
      itemPreviewUrls[previewKey] = URL.createObjectURL(cached)
      return
    }
    const token = detailToken
    const blob = await getBatchImageItemContent(key.key, batchId, item.custom_id, 0)
    const thumbnail = await createThumbnailBlob(blob).catch(() => blob)
    if (token !== detailToken) return
    itemPreviewUrls[previewKey] = URL.createObjectURL(thumbnail)
    if (thumbnail !== blob || thumbnail.size <= 1024 * 1024) {
      void putCachedPreviewBlob(cacheKey, thumbnail)
    }
  } catch (error: any) {
    previewErrorIds.value = new Set([...previewErrorIds.value, previewKey])
    appStore.showError(batchImageErrorMessage(error, batchImageText('loadPreviewFailed')))
  } finally {
    const next = new Set(previewLoadingIds.value)
    next.delete(previewKey)
    previewLoadingIds.value = next
  }
}

function openImagePreview(item: BatchImageItem) {
  const previewKey = itemPreviewKey(item)
  if (!itemPreviewUrls[previewKey] || previewErrorIds.value.has(previewKey)) return
  previewImageItem.value = item
}

function closeImagePreview() {
  previewImageItem.value = null
}

function handlePreviewError(customID: string) {
  if (itemPreviewUrls[customID]) {
    URL.revokeObjectURL(itemPreviewUrls[customID])
    delete itemPreviewUrls[customID]
  }
  previewErrorIds.value = new Set([...previewErrorIds.value, customID])
}

function clearItemPreviews() {
  closePromptPopover()
  for (const url of Object.values(itemPreviewUrls)) {
    if (url) URL.revokeObjectURL(url)
  }
  for (const key of Object.keys(itemPreviewUrls)) {
    delete itemPreviewUrls[key]
  }
  previewLoadingIds.value = new Set()
  previewErrorIds.value = new Set()
  previewImageItem.value = null
}

function copyInstruction() {
  void copyToClipboard(agentInstruction.value, { key: 'instruction' })
}

function statusLabel(jobOrStatus: BatchImageStatus | Pick<BatchImageJob, 'status' | 'success_count' | 'fail_count'>) {
  const status = typeof jobOrStatus === 'string' ? jobOrStatus : jobOrStatus.status
  if (typeof jobOrStatus !== 'string' && status === 'completed' && jobOrStatus.fail_count > 0) {
    if (jobOrStatus.success_count > 0) return t('batchImage.status.partialSuccess')
    return t('batchImage.status.allFailed')
  }
  const statusKeys: Record<string, string> = {
    queued: 'queued',
    running: 'running',
    indexing: 'processingResults',
    processing_results: 'processingResults',
    settling: 'settling',
    completed: 'completed',
    failed: 'failed',
    cancelled: 'cancelled',
    output_deleted: 'outputDeleted',
  }
  const key = statusKeys[status]
  return key ? t(`batchImage.status.${key}`) : status
}

/** A job's dot: done is quiet green, partly failed amber, failed red, cancelled or cleared a ring, under way blue. */
function jobTone(job: Pick<BatchImageJob, 'status' | 'success_count' | 'fail_count'>): StatusDotTone {
  if (job.status === 'completed' && job.fail_count > 0) return job.success_count > 0 ? 'back' : 'error'
  if (job.status === 'completed') return 'ok'
  if (job.status === 'failed') return 'error'
  if (job.status === 'cancelled' || job.status === 'output_deleted') return 'off'
  return 'info'
}

function itemStatusLabel(status: string) {
  const statusKeys: Record<string, string> = {
    pending: 'pending',
    succeeded: 'succeeded',
    success: 'succeeded',
    failed: 'failed',
    cancelled: 'cancelled',
  }
  const key = statusKeys[status]
  return key ? t(`batchImage.itemStatus.${key}`) : status
}

function itemDisplayStatusLabel(item: BatchImageDetailItem) {
  if (isRecoveredOriginalFailure(item)) return t('batchImage.itemStatus.recovered')
  return itemStatusLabel(item.status)
}

/** An item's dot: a failure a retry made good is a ring, like the cancelled. */
function itemTone(item: BatchImageDetailItem): StatusDotTone {
  if (isRecoveredOriginalFailure(item)) return 'off'
  if (item.status === 'succeeded' || item.status === 'success') return 'ok'
  if (item.status === 'failed') return 'error'
  if (item.status === 'cancelled') return 'off'
  return 'info'
}

function itemResultLabel(item: BatchImageDetailItem) {
  if (isRecoveredOriginalFailure(item)) return t('batchImage.itemResult.recoveredByRetry')
  if (item.error) return friendlyItemError(item.error)
  if (item.status === 'succeeded' || item.status === 'success') {
    return itemPreviewUrls[itemPreviewKey(item)] ? t('batchImage.itemResult.readyPreview') : t('batchImage.itemResult.readyDownload')
  }
  if (item.status === 'failed') return t('batchImage.itemResult.noUsableImage')
  if (item.status === 'cancelled') return t('batchImage.itemResult.cancelled')
  return t('batchImage.itemResult.waiting')
}

/** An item's result line: an error in the error ink; waiting, cancelled or made good quiet. */
function itemResultTone(item: BatchImageDetailItem) {
  if (isRecoveredOriginalFailure(item)) return 'ld-muted'
  if (item.error || item.status === 'failed') return 'bd-err'
  if (item.status === 'succeeded' || item.status === 'success') return undefined
  return 'ld-muted'
}

function friendlyItemError(error: BatchImageItem['error']) {
  if (!error) return '-'
  if (error.code === 'EMPTY_IMAGE_OUTPUT') return t('batchImage.itemResult.emptyImageOutput')
  if (error.code === 'PROVIDER_ITEM_FAILED') return t('batchImage.itemResult.providerItemFailed')
  return error.message || error.code || '-'
}

function formatMoney(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '$0.00'
  return `$${Number(value).toFixed(2)}`
}

function terminalZeroCost(job: Pick<BatchImageJob, 'status' | 'actual_cost'>) {
  return job.actual_cost === null && (job.status === 'failed' || job.status === 'cancelled')
}

function costLabel(job: Pick<BatchImageJob, 'status' | 'hold_amount' | 'actual_cost'>) {
  if (job.actual_cost !== null) return formatMoney(job.actual_cost)
  if (terminalZeroCost(job)) return formatMoney(0)
  return t('batchImage.detail.holdCost', { amount: formatMoney(job.hold_amount) })
}

type BatchImageTextKey =
  | 'loadKeysFailed'
  | 'loadModelsFailed'
  | 'loadJobsFailed'
  | 'selectApiKey'
  | 'noModelsForKey'
  | 'selectModel'
  | 'promptRequired'
  | 'submitted'
  | 'submitFailed'
  | 'refreshFailed'
  | 'cancelConfirm'
  | 'cancelled'
  | 'cancelFailed'
  | 'batchDownloadStarted'
	  | 'downloadFailed'
	  | 'retrySubmitted'
	  | 'retryFailed'
	  | 'retryMissingPrompts'
  | 'retryNothingLeft'
  | 'deleteConfirm'
  | 'deleteSelectedConfirm'
  | 'deleted'
  | 'deleteFailed'
	  | 'loadItemsFailed'
	  | 'loadPreviewFailed'
  | 'copiedInstruction'
  | 'loadingModels'
  | 'noModels'
  | 'noModelsHint'
  | 'noCompatibleAccount'
  | 'unsupportedProvider'
  | 'providerSubmitFailed'
  | 'vertexGcsBucketMissing'
  | 'queueFailed'
  | 'billingHoldFailed'
  | 'groupDisabled'
  | 'pricingMissing'
  | 'insufficientBalance'
  | 'invalidModel'
  | 'invalidItems'
  | 'duplicateCustomId'
  | 'promptTooLong'
  | 'invalidReferenceImage'
  | 'tooManyReferenceImages'
  | 'referenceImagesTooLarge'
  | 'tooManyOutputImages'
  | 'idempotencyConflict'
  | 'notReady'
  | 'outputDeleted'
  | 'resultMissing'
  | 'itemFailed'
  | 'itemImageIndexOutOfRange'
  | 'downloadLimited'
  | 'downloadTooLarge'
  | 'deleteNotReady'
  | 'disabled'
  | 'authRequired'
  | 'adminReference'
  | 'errorReference'

function isZhLocale() {
  return String(locale.value || '').toLowerCase().startsWith('zh')
}

function batchImageText(key: BatchImageTextKey) {
  return t(`batchImage.messages.${key}`)
}

function batchImageErrorReference(error: any) {
  const parts: string[] = []
  const code = String(error?.code || '').trim()
  const requestId = String(error?.requestId || '').trim()
  const status = String(error?.status || '').trim()
  if (code) parts.push(t('batchImage.messages.errorCodeRef', { code }))
  if (requestId) parts.push(t('batchImage.messages.requestIdRef', { id: requestId }))
  if (!code && status) parts.push(t('batchImage.messages.httpStatusRef', { status }))
  return parts.length ? `（${parts.join(isZhLocale() ? '，' : ', ')}）` : ''
}

function batchImageAdminError(base: string, error: any) {
  const reference = batchImageErrorReference(error)
  return `${base}${reference ? ` ${reference}` : ''} ${batchImageText('adminReference')}`
}

function batchImagePlainError(base: string) {
  return base
}

function batchImageErrorMessage(error: any, fallback: string) {
  const code = String(error?.code || '').trim()
  const message = String(error?.message || '').trim()
  if (code === 'API_KEY_REQUIRED' || code === '401') {
    return batchImagePlainError(batchImageText('authRequired'))
  }
  if (code === 'BATCH_IMAGE_NO_ACCOUNT_AVAILABLE' || /no compatible batch image account/i.test(message)) {
    return batchImageAdminError(batchImageText('noCompatibleAccount'), error)
  }
  if (code === 'BATCH_IMAGE_UNSUPPORTED_PROVIDER' || /unsupported batch image provider/i.test(message)) {
    return batchImageAdminError(batchImageText('unsupportedProvider'), error)
  }
  if (code === 'BATCH_IMAGE_VERTEX_GCS_BUCKET_MISSING' || code === 'VERTEX_MANAGED_GCS_BUCKET_MISSING') {
    return batchImageAdminError(batchImageText('vertexGcsBucketMissing'), error)
  }
  if (
    code === 'BATCH_IMAGE_PROVIDER_SUBMIT_FAILED' ||
    code === 'BATCH_IMAGE_PROVIDER_MISSING_API_KEY' ||
    code === 'BATCH_IMAGE_PROVIDER_MISSING_SERVICE_ACCOUNT' ||
    code === 'BATCH_IMAGE_PROVIDER_UNSUPPORTED_ACCOUNT'
  ) {
    return batchImageAdminError(batchImageText('providerSubmitFailed'), error)
  }
  if (code === 'BATCH_IMAGE_QUEUE_FAILED' || code === 'BATCH_IMAGE_QUEUE_NOT_CONFIGURED') {
    return batchImageAdminError(batchImageText('queueFailed'), error)
  }
  if (code === 'BATCH_IMAGE_BILLING_HOLD_FAILED') {
    return batchImageAdminError(batchImageText('billingHoldFailed'), error)
  }
  if (code === 'BATCH_IMAGE_GROUP_DISABLED') {
    return batchImagePlainError(batchImageText('groupDisabled'))
  }
  if (code === 'BATCH_IMAGE_SETTLEMENT_PRICING_MISSING') {
    return batchImageAdminError(batchImageText('pricingMissing'), error)
  }
  if (code === 'BATCH_IMAGE_INSUFFICIENT_BALANCE') {
    return batchImagePlainError(batchImageText('insufficientBalance'))
  }
  if (code === 'BATCH_IMAGE_INVALID_MODEL') {
    return batchImageText('invalidModel')
  }
  if (code === 'BATCH_IMAGE_INVALID_ITEMS') {
    return batchImageText('invalidItems')
  }
  if (code === 'BATCH_IMAGE_DUPLICATE_CUSTOM_ID') {
    return batchImageText('duplicateCustomId')
  }
  if (code === 'BATCH_IMAGE_PROMPT_TOO_LONG') {
    return batchImageText('promptTooLong')
  }
  if (code === 'BATCH_IMAGE_INVALID_REFERENCE_IMAGE') {
    return batchImageText('invalidReferenceImage')
  }
  if (code === 'BATCH_IMAGE_TOO_MANY_REFERENCE_IMAGES') {
    return batchImageText('tooManyReferenceImages')
  }
  if (code === 'BATCH_IMAGE_REFERENCE_IMAGES_TOO_LARGE') {
    return batchImageText('referenceImagesTooLarge')
  }
  if (code === 'BATCH_IMAGE_TOO_MANY_OUTPUT_IMAGES') {
    return batchImageText('tooManyOutputImages')
  }
  if (code === 'BATCH_IMAGE_IDEMPOTENCY_CONFLICT') {
    return batchImagePlainError(batchImageText('idempotencyConflict'))
  }
  if (code === 'BATCH_IMAGE_NOT_READY') {
    return batchImageText('notReady')
  }
  if (code === 'BATCH_IMAGE_OUTPUT_DELETED') {
    return batchImageText('outputDeleted')
  }
  if (code === 'BATCH_IMAGE_RESULT_MISSING') {
    return batchImageAdminError(batchImageText('resultMissing'), error)
  }
  if (code === 'BATCH_IMAGE_ITEM_FAILED') {
    return batchImagePlainError(batchImageText('itemFailed'))
  }
  if (code === 'BATCH_IMAGE_ITEM_IMAGE_INDEX_OUT_OF_RANGE') {
    return batchImagePlainError(batchImageText('itemImageIndexOutOfRange'))
  }
  if (code === 'BATCH_IMAGE_DOWNLOAD_LIMITED') {
    return batchImageText('downloadLimited')
  }
  if (code === 'BATCH_IMAGE_DOWNLOAD_TOO_LARGE') {
    return batchImageText('downloadTooLarge')
  }
  if (code === 'BATCH_IMAGE_RECORD_DELETE_NOT_READY') {
    return batchImagePlainError(batchImageText('deleteNotReady'))
  }
  if (code === 'BATCH_IMAGE_DISABLED') {
    return batchImageAdminError(batchImageText('disabled'), error)
  }
  if (code === 'INTERNAL_ERROR' || code === '500') {
    return batchImageAdminError(fallback, error)
  }
  if (isZhLocale()) {
    const detail = message ? `${batchImageText('errorReference')}：${message}` : batchImageText('adminReference')
    return `${fallback}。${detail} ${batchImageErrorReference(error)}`
  }
  return message || fallback
}

/** The name a new job is sent with when the form leaves it empty: the time it was submitted. */
function defaultTaskName() {
  return new Date().toLocaleString()
}

onMounted(() => {
  void appStore.fetchPublicSettings()
  void refreshPage()
  void cleanupPreviewCache()
  previewCacheCleanupTimer = setInterval(() => {
    void cleanupPreviewCache()
  }, 60 * 60 * 1000)
  window.addEventListener('resize', closePromptPopover)
})

watch(
  () => form.apiKeyId,
  () => {
    void loadAvailableModels()
  },
)

watch(
  () => form.model,
  () => {
    const limit = selectedModelReferenceLimit.value
    if (limit <= 0) {
      referenceImageDrafts.value = []
      return
    }
    if (referenceImageDrafts.value.length > limit) {
      referenceImageDrafts.value = referenceImageDrafts.value.slice(0, limit)
    }
  },
)

onBeforeUnmount(() => {
  stopPolling()
  if (previewCacheCleanupTimer) {
    clearInterval(previewCacheCleanupTimer)
    previewCacheCleanupTimer = null
  }
  clearItemPreviews()
  clearTimeout(searchTimer)
  window.removeEventListener('resize', closePromptPopover)
  closePromptPopover()
})
</script>
