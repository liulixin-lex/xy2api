<template>
  <AppLayout>
    <!-- The floating bar (batch 3): "updated at" (the status reloads every 15 s), refresh, and the page's one primary
         action, the audit settings. -->
    <PageBar :stamp="statusStamp">
      <template v-if="!phone && recordChips.length" #filters>
        <AccountBarChips :chips="recordChips" @remove="removeRecordChip" />
      </template>
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :loading="statusLoading" :label="t('admin.riskControl.refreshStatus')" data-test="risk-refresh-status" @click="loadStatus(false)" />
        <UiButton variant="primary" icon="cog" class="btn--foldable" :label="t('admin.riskControl.openSettings')" data-test="risk-open-settings" @click="openSettings" />
      </template>
    </PageBar>

    <div class="rc">
      <div v-if="loading" class="paper"><div class="rc-loading">{{ t('common.loading') }}</div></div>

      <template v-else>
        <!-- The runtime as one sheet (review 11, P3-02): the overview band (state, keys, scope, records) with the engine in
             force under it, then the mode's runtime (the pre-block sync and the review keys' load, or the observe
             workers) under a hairline that fades at both ends, not three cards stacked. -->
        <section class="paper rc-run" data-test="risk-overview">
          <!-- The configuration did not read: its state is unknown, so no band of defaults, the error and a retry. -->
          <p v-if="configLoad !== 'ok' && configError" class="set-note set-note--err rc-cfgerr" role="alert" data-test="risk-config-error">
            <span>{{ configError }}</span>
            <UiButton variant="secondary" size="sm" :loading="configLoad === 'loading'" :label="t('admin.insight.retry')" data-test="risk-config-error-retry" @click="retryConfig" />
          </p>
          <div v-if="configLoad === 'ok'" class="rc-band">
            <div v-for="item in overviewItems" :key="item.key" class="rc-band__cell" :data-key="item.key">
              <span class="rc-band__k">{{ item.label }}</span>
              <span class="rc-band__v" :data-tone="item.tone">{{ item.value }}</span>
              <span class="rc-band__s">
                <!-- The runtime's word only when it says more than the value above it ("未启用" twice says it once). -->
                <span v-if="item.badge && item.badge !== item.value" class="ld-state" :class="{ 'is-quiet': !runtimeOn }"><StatusDot :tone="runtimeOn ? 'ok' : 'off'" />{{ item.badge }}</span>
                <span v-if="item.meta" class="rc-band__meta">{{ item.meta }}</span>
              </span>
            </div>
          </div>
          <div class="rc-engine">
            <span data-test="active-audit-engine">{{ t('admin.riskControl.activeEngine', { engine: engineLabel(status?.engine ?? savedEngine) }) }}</span>
            <span v-if="status?.enabled && status.risk_control_enabled && status.mode !== 'off' && status.pre_block_api_key_available_count === 0" class="ld-state rc-warn" role="status">
              <StatusDot tone="back" />{{ t('admin.riskControl.engineUnavailable') }}
            </span>
          </div>
          <!-- Pre-block runtime: the sync counters and the review keys' load side by side; with no key load yet the
               counters take the row and the load is one line under them. -->
          <div v-if="showPreBlockRuntimeCard" class="rc-sec" data-test="pre-block-runtime-cards">
          <div class="rc-split" :class="{ 'rc-split--keyless': !preBlockAPIKeyLoads.length }">
            <div data-test="pre-block-sync-card" class="rc-block">
              <header class="rc-head">
                <h2 class="rc-h">{{ t('admin.riskControl.preBlockSyncStatus') }}</h2>
                <UiHint :text="t('admin.riskControl.preBlockSyncHint')" />
                <span class="scope-tag rc-tag">{{ modeLabel(status?.mode ?? configForm.mode) }}</span>
              </header>
              <dl data-test="pre-block-metric-grid" class="rc-nums">
                <div v-for="item in preBlockMetricItems" :key="item.key" class="rc-nums__cell">
                  <dt>{{ item.label }}<UiHint v-if="item.meta" :text="item.meta" /></dt>
                  <dd class="ld-num" :class="metricTone(item.key)">{{ item.value }}</dd>
                </div>
              </dl>
            </div>

            <div data-test="pre-block-api-key-load-card" class="rc-block" :class="{ 'rc-block--line': !preBlockAPIKeyLoads.length }">
              <header class="rc-head">
                <h2 class="rc-h">{{ t('admin.riskControl.preBlockAPIKeyLoad') }}</h2>
                <UiHint :text="t('admin.riskControl.preBlockAPIKeyLoadHint')" />
                <span v-if="!preBlockAPIKeyLoads.length" class="rc-empty rc-empty--inline" data-test="pre-block-api-key-load-empty">{{ t('admin.riskControl.preBlockAPIKeyLoadEmpty') }}</span>
                <span class="rc-head__read">{{ preBlockAPIKeyLoadSummaryText }}</span>
              </header>
              <ol v-if="preBlockAPIKeyLoads.length > 0" data-test="pre-block-api-key-load-list" class="rc-keys">
                <li v-for="item in preBlockAPIKeyLoads" :key="item.key_hash || item.index" class="rc-key">
                  <!-- Round 18 (G1): the key and its state each in their own place, the state in words as in the settings. -->
                  <div class="rc-key__id">
                    <span class="ld-num rc-key__n">#{{ item.index + 1 }}</span>
                    <span class="rc-code">{{ item.masked || '-' }}</span>
                  </div>
                  <span class="ld-state rc-key__state" :class="{ 'is-quiet': item.status === 'ok' }" data-test="pre-block-key-state"><StatusDot :tone="keyTone(item.status)" />{{ apiKeyStatusLabel(item.status) }}</span>
                  <dl class="rc-key__nums">
                    <div><dt>{{ t('admin.riskControl.preBlockKeyActiveShort') }}</dt><dd class="ld-num">{{ formatNumber(item.active) }}</dd></div>
                    <div><dt>{{ t('admin.riskControl.preBlockKeyTotalShort') }}</dt><dd class="ld-num">{{ formatNumber(item.total) }}</dd></div>
                    <div><dt>{{ t('admin.riskControl.preBlockKeyAvgShort') }}</dt><dd class="ld-num">{{ formatNumber(item.avg_latency_ms) }} ms</dd></div>
                    <div><dt>{{ t('admin.riskControl.preBlockKeyLastShort') }}</dt><dd class="ld-num">{{ formatNumber(item.last_latency_ms) }} ms</dd></div>
                  </dl>
                  <!-- The total is the 累计 figure above: the line under it gives only how those calls ended. -->
                  <p class="rc-key__sum ld-num">{{ t('admin.riskControl.preBlockAPIKeySuccessErrors', { success: formatNumber(item.success), errors: formatNumber(item.errors) }) }}</p>
                  <span class="rc-bar" aria-hidden="true"><span class="rc-bar__fill" :style="{ width: preBlockAPIKeyLoadWidth(item.total) }"></span></span>
                </li>
              </ol>
            </div>
          </div>
          </div>
          <!-- Observe mode: the worker pool. -->
          <div v-if="showWorkerRuntimeCard" class="rc-sec" data-test="risk-workers">
          <div class="rc-block">
            <header class="rc-head">
              <h2 class="rc-h">{{ t('admin.riskControl.workerStatus') }}</h2>
              <UiHint :text="t('admin.riskControl.workerStatusHint')" />
              <span class="rc-head__read">
                {{ t('admin.riskControl.autoRefresh') }}<template v-if="status?.last_cleanup_at"><span class="ld-sep">·</span>{{ t('admin.riskControl.lastCleanup', { time: formatDateTime(status.last_cleanup_at) }) }}</template>
              </span>
            </header>
            <div class="rc-workers">
              <div>
                <div class="rc-queue">
                  <span class="rc-queue__k">{{ t('admin.riskControl.queueUsage') }}</span>
                  <span class="ld-num rc-queue__n">{{ formatNumber(status?.queue_length ?? 0) }} / {{ formatNumber(status?.queue_size ?? configForm.queue_size) }}</span>
                  <span class="ld-num rc-queue__p">{{ queueUsagePercent }}</span>
                </div>
                <span class="rc-bar" aria-hidden="true"><span class="rc-bar__fill" :style="queueUsageStyle"></span></span>
                <dl class="rc-nums rc-nums--2">
                  <div class="rc-nums__cell"><dt>{{ t('admin.riskControl.activeWorkers') }}</dt><dd class="ld-num">{{ status?.active_workers ?? 0 }}</dd></div>
                  <div class="rc-nums__cell"><dt>{{ t('admin.riskControl.idleWorkers') }}</dt><dd class="ld-num">{{ status?.idle_workers ?? configForm.worker_count }}</dd></div>
                  <div class="rc-nums__cell"><dt>{{ t('admin.riskControl.processed') }}</dt><dd class="ld-num">{{ formatNumber(status?.processed ?? 0) }}</dd></div>
                  <div class="rc-nums__cell"><dt>{{ t('admin.riskControl.droppedErrors') }}</dt><dd class="ld-num">{{ formatNumber((status?.dropped ?? 0) + (status?.errors ?? 0)) }}</dd></div>
                </dl>
              </div>
              <div>
                <div class="rc-pool__head">
                  <span class="rc-queue__k">{{ t('admin.riskControl.workerPool') }}</span>
                  <span class="rc-pool__meta">{{ t('admin.riskControl.workerPoolMeta', { active: status?.active_workers ?? 0, idle: status?.idle_workers ?? configForm.worker_count, total: status?.worker_count ?? configForm.worker_count }) }}</span>
                  <span class="scope-tag rc-tag">{{ modeLabel(status?.mode ?? configForm.mode) }}</span>
                </div>
                <ul class="rc-slots">
                  <li v-for="worker in workerSlots" :key="worker.id" class="rc-slot" :class="`is-${worker.state}`" v-tip="worker.label" :aria-label="`#${worker.id} ${worker.label}`">
                    <span class="ld-num">#{{ worker.id }}</span>
                    <StatusDot :tone="worker.state === 'active' ? 'info' : worker.state === 'idle' ? 'ok' : 'off'" />
                  </li>
                </ul>
              </div>
            </div>
          </div>
          </div>
        </section>

        <!-- The records (batch 3G): the list page type under the runtime papers — a paper holding the head, the model
             scope, the tool row, the shared table and the pager. From 1024px, with the table fitting its paper, the page
             scrolls and the header sticks under the floating bar (usePaperList); otherwise the table scrolls sideways
             in its paper. The papers above stay as they are: the layout never takes a bounded region of its own. -->
        <TablePageLayout class="ld-layout rc-list" :class="paper.layoutClass.value" table-layout page-scroll data-test="risk-records">

          <template #table>
            <header class="rc-head rc-list__head">
              <h2 class="rc-h">{{ t('admin.riskControl.records') }}</h2>
              <UiHint :text="t('admin.riskControl.recordsHint')" />
              <span class="rc-scope" data-test="risk-model-scope">
                <span class="rc-scope__k">{{ t('admin.riskControl.modelFilter') }}</span>
                <span class="rc-scope__v">{{ modelFilterSummary }}</span>
                <template v-if="modelFilterPreviewModels.length > 0">
                  <span v-for="model in modelFilterPreviewModels" :key="model" class="rc-chip rc-code">{{ model }}</span>
                  <span v-if="hiddenModelFilterModelCount > 0" class="rc-chip ld-num">+{{ hiddenModelFilterModelCount }}</span>
                </template>
              </span>
              <UiButton variant="ghost" size="sm" icon="refresh" icon-only :loading="logsLoading" :label="t('admin.riskControl.refresh')" data-test="risk-logs-refresh" @click="loadLogs" />
            </header>

            <!-- A phone (mobile list plan): the toolbar's phone form under the paper's head — the search, every filter in its
                 sheet, the chosen ones as tags. -->
              <TableToolbar v-if="phone" class="rc-list__phone" compact filter-sheet :filter-count="recordChips.length" @clear-filters="clearRecordFilters">
                <template #search>
                  <label class="table-toolbar__search-box">
                    <span class="sr-only">{{ t('admin.riskControl.filters.search') }}</span>
                    <Icon name="search" size="sm" class="table-toolbar__search-icon" />
                    <input :value="filters.search" type="search" :placeholder="t('admin.riskControl.filters.search')" class="table-toolbar__input" @input="onRecordSearch(($event.target as HTMLInputElement).value)" />
                  </label>
                </template>
                <template #sheet>
                  <div class="rc-sheet__f">
                    <span class="rc-sheet__k">{{ t('admin.riskControl.table.result') }}</span>
                    <Select :model-value="filters.result" :options="resultOptions" :aria-label="t('admin.riskControl.table.result')" @update:model-value="setRecordFilter('result', $event)" />
                  </div>
                  <div class="rc-sheet__f">
                    <span class="rc-sheet__k">{{ t('admin.riskControl.table.group') }}</span>
                    <Select :model-value="filters.group_id" :options="groupFilterOptions" :aria-label="t('admin.riskControl.table.group')" @update:model-value="setRecordFilter('group_id', $event)" />
                  </div>
                  <div class="rc-sheet__f">
                    <span class="rc-sheet__k">{{ t('admin.riskControl.table.endpoint') }}</span>
                    <Select :model-value="filters.endpoint" :options="endpointOptions" :aria-label="t('admin.riskControl.table.endpoint')" @update:model-value="setRecordFilter('endpoint', $event)" />
                  </div>
                  <label class="rc-sheet__f">
                    <span class="rc-sheet__k">{{ t('admin.riskControl.filters.from') }}</span>
                    <input :value="filters.from" type="datetime-local" class="input input--num" @change="setRecordWhen('from', $event)" />
                  </label>
                  <label class="rc-sheet__f">
                    <span class="rc-sheet__k">{{ t('admin.riskControl.filters.to') }}</span>
                    <input :value="filters.to" type="datetime-local" class="input input--num" @change="setRecordWhen('to', $event)" />
                  </label>
                </template>
                <template #tags>
                  <UiChip v-for="chip in recordChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeRecordChip(chip.key)" />
                </template>
                <template #info>
                  <span>{{ t('common.table.count', { n: formatNumber(pagination.total) }) }}</span>
                </template>
                <template #actions>
                  <ListColumnSettings :columns="recordToggleColumns" :is-visible="recordColumns.isVisible" :at-default="recordColumns.atDefault.value" test-id="risk-columns" @toggle="recordColumns.toggle" @reset="recordColumns.reset" />
                </template>
              </TableToolbar>

            <!-- From 768px the paper's tool row: the search, the result, the group and the entry; the window in "Filters". -->
            <ListToolRow
              v-if="!phone"
              :search="filters.search"
              :placeholder="t('admin.riskControl.filters.search')"
              :range="recordRange"
              :more-count="filters.from || filters.to ? 1 : 0"
              @update:search="onRecordSearch"
              @clear="clearRecordWindow"
            >
              <UiSegmented size="sm" :model-value="filters.result" :options="resultSegments" :aria-label="t('admin.riskControl.table.result')" data-test="risk-result-seg" @update:model-value="setRecordFilter('result', $event)" />
              <Select size="sm" class="rc-sel" :model-value="filters.group_id" :options="groupFilterOptions" :aria-label="t('admin.riskControl.table.group')" data-test="risk-group-filter" @update:model-value="setRecordFilter('group_id', $event)" />
              <Select size="sm" class="rc-sel" :model-value="filters.endpoint" :options="endpointOptions" :aria-label="t('admin.riskControl.table.endpoint')" data-test="risk-endpoint-filter" @update:model-value="setRecordFilter('endpoint', $event)" />
              <template #tools>
                <ListColumnSettings :columns="recordToggleColumns" :is-visible="recordColumns.isVisible" :at-default="recordColumns.atDefault.value" test-id="risk-columns" @toggle="recordColumns.toggle" @reset="recordColumns.reset" />
              </template>
              <template #more>
                <label class="ld-filter__row" data-filter="from">
                  <span class="ld-filter__k">{{ t('admin.riskControl.filters.from') }}</span>
                  <input :value="filters.from" type="datetime-local" class="input input--num ld-filter__in" :aria-label="t('admin.riskControl.filters.from')" data-test="risk-from" @change="setRecordWhen('from', $event)" />
                </label>
                <label class="ld-filter__row" data-filter="to">
                  <span class="ld-filter__k">{{ t('admin.riskControl.filters.to') }}</span>
                  <input :value="filters.to" type="datetime-local" class="input input--num ld-filter__in" :aria-label="t('admin.riskControl.filters.to')" data-test="risk-to" @change="setRecordWhen('to', $event)" />
                </label>
              </template>
            </ListToolRow>

            <div ref="tableAreaRef" class="ld-table rc-table-area relative flex min-h-0 flex-1 flex-col">
              <DataTable
                :head-class="paper.headClass.value"
                ref="tableRef"
                :scroll-label="t('admin.riskControl.records')"
                :columns="shownRecordColumns"
                :data="logs"
                :loading="logsLoading"
                row-key="id"
                :row-class="recordRowClass"
                clickable-rows
                :sticky-actions-column="!phone"
                @row-click="openInputDetail"
              >
                <template #cell-created_at="{ value }">
                  <div class="ld-c">
                    <span class="ld-c__p ld-num">{{ timeOf(value) }}</span>
                    <span class="ld-c__s ld-num">{{ dayOf(value) }}</span>
                  </div>
                </template>
                <!-- Round 18 (owner, decision 6): one field a column — the e-mail, the UID, the group, the key, the entry,
                     the platform and the model each in their own; the excerpt column is gone (the eye and the row open the
                     whole input). Long values wrap at their natural points only (BreakText) inside the column's cap. -->
                <template #cell-user="{ row }">
                  <BreakText v-if="row.user_email" :text="row.user_email" kind="email" data-test="risk-email" />
                  <template v-else>-</template>
                </template>
                <template #cell-user_id="{ row }">
                  <span class="ld-num">{{ row.user_id ?? '-' }}</span>
                </template>
                <template #cell-group="{ row }">
                  <BreakText :text="row.group_name || '-'" kind="name" />
                </template>
                <template #cell-api_key="{ row }">
                  <BreakText class="rc-record-code" :text="row.api_key_name || '-'" kind="slug" />
                </template>
                <template #cell-endpoint="{ row }">
                  <BreakText class="rc-record-code" :text="row.endpoint || '-'" kind="path" data-test="risk-endpoint" />
                </template>
                <template #cell-provider="{ row }">{{ row.provider || '-' }}</template>
                <template #cell-model="{ row }">
                  <BreakText class="rc-record-code" :text="row.model || '-'" kind="slug" />
                </template>
                <template #cell-result="{ row }">
                  <span class="ld-state" :class="{ 'is-quiet': resultTone(row) === 'ok' }"><StatusDot :tone="resultTone(row)" />{{ resultLabel(row) }}</span>
                </template>
                <!-- The category and its score on one line ("violence 73.2%"), the score inked over its threshold. -->
                <template #cell-highest="{ row }">
                  <span class="rc-high" data-test="risk-highest"><span v-if="row.highest_category">{{ `${row.highest_category} ` }}</span><span class="ld-num" :class="{ 'ld-err': overThreshold(row) }" data-test="risk-score">{{ percent(row.highest_score) }}</span></span>
                </template>
                <template #cell-keyword="{ row }">
                  <BreakText v-if="row.matched_keyword" class="rc-hit" :text="row.matched_keyword" kind="plain" />
                  <template v-else>-</template>
                </template>
                <!-- What was done, on one line ("7 次 · 已发邮件", "10 次 · 已封禁"); the unban is in the input detail. -->
                <template #cell-action="{ row }">
                  <span data-test="risk-disposition">{{ dispositionText(row) }}</span>
                </template>
                <template #cell-latency="{ row }">
                  <span class="ld-num">{{ latencyText(row.upstream_latency_ms) }}</span>
                </template>
                <template #cell-queue="{ row }">
                  <span class="ld-num">{{ latencyText(row.queue_delay_ms) }}</span>
                </template>
                <template #header-actions>
                  <span class="sr-only">{{ t('admin.riskControl.inputDetailTitle') }}</span>
                </template>
                <template #cell-actions="{ row }">
                  <div class="ld-ops">
                    <button type="button" class="ld-op" :aria-label="t('admin.riskControl.inputDetailTitle')" v-tip="t('admin.riskControl.inputDetailTitle')" data-test="risk-input-open" @click.stop="openInputDetail(row)">
                      <Icon name="eye" size="sm" />
                    </button>
                  </div>
                </template>
                <template #empty>
                  <div class="flex flex-col items-center">
                    <Icon name="inbox" size="xl" class="mb-4 text-fg-muted" />
                    <p class="text-lg font-medium text-fg-primary">{{ t('admin.riskControl.emptyLogs') }}</p>
                  </div>
                </template>
              </DataTable>
            </div>
            <Pagination
              v-if="pagination.total > 0"
              class="ld-pager"
              :page="pagination.page"
              :total="pagination.total"
              :page-size="pagination.page_size"
              :max-page-size="LOG_PAGE_SIZE_MAX"
              @update:page="onPageChange"
              @update:pageSize="onPageSizeChange"
            />
          </template>
        </TablePageLayout>
      </template>

      <BaseDialog :show="settingsOpen" :title="t('admin.riskControl.settingsTitle')" width="extra-wide" @close="closeSettings">
        <!-- Batch 3G: the settings page type inside the dialog — each tab one or more sections of rows, the label on the
             left (13px, secondary ink) and the control on the right, every long description in ⓘ, switches as UiSwitch,
             a bad value told under its own field (useFormIssues). The tabs, the fields and the save are the old ones. -->
        <!-- Without the configuration as last read there is no form to save (its defaults would overwrite it). -->
        <div v-if="configLoad !== 'ok'" class="rc-set">
          <p v-if="configLoad === 'loading' && !configError" class="set-note">{{ t('common.loading') }}</p>
          <p v-else class="set-note set-note--err rc-cfgerr" role="alert" data-test="risk-settings-config-error">
            <span>{{ configError }}</span>
            <UiButton variant="secondary" size="sm" :loading="configLoad === 'loading'" :label="t('admin.insight.retry')" data-test="risk-settings-config-error-retry" @click="retryConfig" />
          </p>
        </div>
        <div v-else ref="settingsFormRef" class="rc-set" data-test="risk-settings-form">
          <div class="rc-tabs" role="tablist" :aria-label="t('admin.riskControl.settingsTitle')">
            <button
              v-for="tab in settingsTabs"
              :key="tab.id"
              type="button"
              role="tab"
              class="rc-tab"
              :class="{ 'is-on': activeSettingsTab === tab.id }"
              :aria-selected="activeSettingsTab === tab.id ? 'true' : 'false'"
              :data-tab="tab.id"
              @click="activeSettingsTab = tab.id"
            >
              {{ tab.label }}
            </button>
          </div>

          <SwapIn>
          <div v-if="activeSettingsTab === 'basic'" data-settings-tab="basic" role="tabpanel">
            <SettingsSection :title="t('admin.riskDesk.connection')">
              <SettingsRow :label="t('admin.riskControl.enabled')" :hint="t('admin.riskControl.enabledHint')" control="switch">
                <UiSwitch v-model="configForm.enabled" :aria-label="t('admin.riskControl.enabled')" data-test="risk-enabled" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.mode')">
                <Select v-model="configForm.mode" class="rc-set__sel" :options="modeOptions" :aria-label="t('admin.riskControl.mode')" />
                <p class="rc-set__lead">{{ modeDescription(configForm.mode) }}</p>
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.engine')">
                <Select data-test="audit-engine-select" class="rc-set__sel" :model-value="configForm.engine" :options="engineOptions" :disabled="apiKeyTesting || saving || !superOnly" :aria-label="t('admin.riskControl.engine')" @update:model-value="switchEngine" />
                <p v-if="configForm.engine === 'typesafe'" class="set-note set-note--warn" role="status">{{ t('admin.riskControl.typeSafeNotice') }}</p>
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.baseUrl')" label-for="rc-set-url">
                <input id="rc-set-url" v-model.trim="configForm.base_url" data-test="audit-base-url" type="url" class="input rc-set__wide rc-code" :disabled="!superOnly" :placeholder="configForm.engine === 'typesafe' ? 'https://api.typesafe.ai' : 'https://api.openai.com'" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.model')" label-for="rc-set-model">
                <input id="rc-set-model" v-model.trim="configForm.model" data-test="audit-model" type="text" class="input rc-set__wide rc-code" :disabled="!superOnly" :placeholder="configForm.engine === 'typesafe' ? 'jev-latest' : 'omni-moderation-latest'" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.timeoutMs')" label-for="rc-set-timeout">
                <input id="rc-set-timeout" v-model.number="configForm.timeout_ms" type="number" min="500" max="30000" class="input input--num rc-set__num" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.retryCount')" label-for="rc-set-retry">
                <input id="rc-set-retry" v-model.number="configForm.retry_count" type="number" min="0" max="5" class="input input--num rc-set__num" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.sampleRate')" label-for="rc-set-sample">
                <span class="rc-set__unit">
                  <input id="rc-set-sample" v-model.number="configForm.sample_rate" type="number" min="0" max="100" step="1" class="input input--num rc-set__num" />
                  <span aria-hidden="true">%</span>
                </span>
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.proxy')" :hint="t('admin.riskControl.proxyHint')">
                <ProxySelector v-model="configForm.proxy_id" class="rc-set__sel" :proxies="proxies" :disabled="!superOnly" />
              </SettingsRow>
            </SettingsSection>

            <SettingsSection v-if="superOnly" :title="t('admin.riskControl.apiKeys')" :hint="t('admin.riskControl.apiKeysHint', { count: configForm.api_key_count })" data-test="risk-api-keys">
              <template #actions>
                <UiButton
                  variant="secondary"
                  size="sm"
                  icon="beaker"
                  :loading="apiKeyTesting"
                  :disabled="apiKeyTesting || inputApiKeyCount === 0 || configForm.clear_api_key"
                  :label="apiKeyTesting ? t('admin.riskControl.testingApiKeys') : t('admin.riskControl.testInputApiKeys')"
                  data-test="risk-test-input-keys"
                  @click="testApiKeys(true)"
                />
                <UiButton
                  variant="secondary"
                  size="sm"
                  icon="shield"
                  :disabled="apiKeyTesting || effectiveStoredApiKeyCount === 0 || pendingDeletedApiKeyCount > 0 || configForm.clear_api_key || configForm.api_keys_mode === 'replace'"
                  :label="storedApiKeyTestButtonText"
                  data-test="risk-test-stored-keys"
                  @click="testApiKeys(false)"
                />
              </template>

              <SettingsRow :label="t('admin.riskControl.apiKeysWriteMode')">
                <div class="set-seg" role="group" :aria-label="t('admin.riskControl.apiKeysWriteMode')">
                  <button type="button" class="set-seg__opt" :aria-pressed="configForm.api_keys_mode === 'append' ? 'true' : 'false'" :disabled="configForm.clear_api_key" @click="setAPIKeysMode('append')">{{ t('admin.riskControl.apiKeysModeAppend') }}</button>
                  <button type="button" class="set-seg__opt" :aria-pressed="configForm.api_keys_mode === 'replace' ? 'true' : 'false'" :disabled="configForm.clear_api_key" @click="setAPIKeysMode('replace')">{{ t('admin.riskControl.apiKeysModeReplace') }}</button>
                </div>
                <p class="rc-set__lead">{{ apiKeysModeHint }}</p>
              </SettingsRow>
              <SettingsRow :label="t('admin.riskDesk.newKeys')" label-for="rc-set-keys" data-field="api_keys_text">
                <textarea id="rc-set-keys" v-model="configForm.api_keys_text" class="input rc-set__area rc-code" :class="{ 'input-error': issues.is('api_keys_text') }" :placeholder="apiKeysPlaceholder" autocomplete="new-password" :disabled="configForm.clear_api_key" :aria-invalid="issues.is('api_keys_text') || undefined"></textarea>
                <p v-if="issues.text('api_keys_text')" class="input-error-text" role="alert">{{ issues.text('api_keys_text') }}</p>
                <p class="rc-set__meta">
                  <span class="ld-num">{{ t('admin.riskControl.inputApiKeyCount', { count: inputApiKeyCount }) }}</span>
                  <template v-if="configForm.api_key_configured"><span class="ld-sep">·</span><span class="ld-num">{{ t('admin.riskControl.storedApiKeyCount', { count: configForm.api_key_count }) }}</span></template>
                  <span v-if="configForm.clear_api_key" class="ld-state rc-set__flag"><StatusDot tone="error" />{{ t('admin.riskControl.apiKeyWillClear') }}</span>
                  <span v-else-if="pendingDeletedApiKeyCount > 0" class="ld-state rc-set__flag"><StatusDot tone="back" />{{ t('admin.riskControl.apiKeyPendingDeleteCount', { count: pendingDeletedApiKeyCount }) }}</span>
                  <span v-if="configForm.api_keys_mode === 'replace'" class="ld-state rc-set__flag"><StatusDot tone="back" />{{ t('admin.riskControl.apiKeysReplaceWarning') }}</span>
                </p>
              </SettingsRow>
              <SettingsRow v-if="configForm.api_key_configured" :label="t('admin.riskControl.clearApiKey')" control="switch">
                <UiSwitch :model-value="configForm.clear_api_key" :aria-label="t('admin.riskControl.clearApiKey')" data-test="risk-clear-keys" @update:model-value="toggleClearApiKey" />
              </SettingsRow>

              <SettingsRow :label="t('admin.riskControl.apiKeyHealth')" :hint="t('admin.riskControl.apiKeyFreezeRule')" data-test="audit-key-statuses">
                <p v-if="apiKeyRows.length === 0" class="rc-set__empty">{{ t('admin.riskControl.apiKeyHealthEmpty') }}<UiHint :text="t('admin.riskControl.apiKeyHealthEmptyHint')" /></p>
                <template v-else>
                  <ul class="rc-keylist" :class="{ 'is-open': apiKeyRowsExpanded }">
                    <li v-for="(row, index) in visibleApiKeyRows" :key="apiKeyRowKey(row, index)" class="rc-keylist__row" :class="{ 'is-leaving': isStoredApiKeyPendingDelete(row) }">
                      <!-- Round 18 (G1): the key, how it is configured and its health each in their own place; the last check's
                           figures under them, each under its own name (not one sentence), the error in full. -->
                      <span class="rc-code rc-keylist__mask">{{ row.masked || '-' }}</span>
                      <span class="scope-tag rc-keylist__cfg" data-test="audit-key-config">{{ isStoredApiKeyPendingDelete(row) ? t('admin.riskControl.apiKeyPendingDelete') : row.configured ? t('admin.riskControl.apiKeyConfigured') : t('admin.riskControl.apiKeyTemporary') }}</span>
                      <span class="ld-state rc-keylist__state" :class="{ 'is-quiet': row.status === 'ok' }"><StatusDot :tone="keyTone(row.status)" />{{ apiKeyStatusLabel(row.status) }}</span>
                      <button
                        v-if="row.configured && !configForm.clear_api_key"
                        type="button"
                        class="ld-op rc-keylist__op"
                        :aria-label="isStoredApiKeyPendingDelete(row) ? t('admin.riskControl.undoDeleteApiKey') : t('admin.riskControl.deleteApiKey')"
                        v-tip="isStoredApiKeyPendingDelete(row) ? t('admin.riskControl.undoDeleteApiKey') : t('admin.riskControl.deleteApiKey')"
                        @click="toggleDeleteStoredApiKey(row)"
                      >
                        <Icon :name="isStoredApiKeyPendingDelete(row) ? 'refresh' : 'trash'" size="sm" />
                      </button>
                      <dl class="rc-keylist__facts" data-test="audit-key-facts">
                        <div><dt>{{ t('admin.riskControl.apiKeyFactFailures') }}</dt><dd class="ld-num">{{ row.failure_count || 0 }}</dd></div>
                        <div><dt>{{ t('admin.riskControl.apiKeyFactLatency') }}</dt><dd class="ld-num">{{ row.last_latency_ms > 0 ? t('admin.riskControl.apiKeyLatency', { ms: row.last_latency_ms }) : '-' }}</dd></div>
                        <div><dt>HTTP</dt><dd class="ld-num">{{ row.last_http_status > 0 ? row.last_http_status : '-' }}</dd></div>
                        <div>
                          <dt>{{ row.frozen_until ? t('admin.riskControl.apiKeyFactFrozen') : t('admin.riskControl.apiKeyFactChecked') }}</dt>
                          <dd class="ld-num">{{ row.frozen_until ? formatDateTime(row.frozen_until) : row.last_checked_at ? formatDateTime(row.last_checked_at) : t('admin.riskControl.apiKeyNotTested') }}</dd>
                        </div>
                      </dl>
                      <details v-if="row.last_error" class="rc-keylist__err">
                        <summary>{{ t('admin.riskControl.apiKeyFactError') }}</summary>
                        <p>{{ row.last_error }}</p>
                      </details>
                    </li>
                  </ul>
                  <p v-if="canToggleApiKeyRows" class="rc-set__meta">
                    <span>{{ apiKeyRowsExpanded ? t('admin.riskControl.apiKeyRowsExpanded', { count: apiKeyRows.length }) : t('admin.riskControl.apiKeyRowsCollapsed', { count: hiddenApiKeyRowCount }) }}</span>
                    <button type="button" class="rc-set__link" :aria-expanded="apiKeyRowsExpanded ? 'true' : 'false'" @click="apiKeyRowsExpanded = !apiKeyRowsExpanded">
                      {{ apiKeyRowsExpanded ? t('admin.riskControl.collapseApiKeyRows') : t('admin.riskControl.expandApiKeyRows') }}
                      <Icon :name="apiKeyRowsExpanded ? 'chevronUp' : 'chevronDown'" size="xs" />
                    </button>
                  </p>
                </template>
              </SettingsRow>

              <SettingsRow :label="t('admin.riskControl.auditTestInput')" :hint="t('admin.riskControl.auditTestInputHint')" label-for="rc-set-test" data-test="risk-audit-test">
                <div class="rc-test" @paste="handleModerationImagePaste">
                  <textarea id="rc-set-test" v-model="moderationTestPrompt" class="input rc-set__area rc-set__area--short" :placeholder="t('admin.riskControl.auditTestPromptPlaceholder')"></textarea>
                  <div class="rc-test__drop" @dragover.prevent @drop.prevent="handleModerationImageDrop">
                    <label class="btn btn--secondary btn--sm rc-test__add">
                      <Icon name="plus" size="sm" />{{ t('admin.riskControl.addAuditTestImage') }}
                      <input type="file" accept="image/*" multiple class="sr-only" @change="handleModerationImageUpload" />
                    </label>
                    <span class="rc-test__hint">{{ t('admin.riskControl.auditTestImages') }}<UiHint :text="t('admin.riskControl.auditTestImagesHint')" /></span>
                    <button
                      v-if="moderationTestPrompt || moderationTestImages.length > 0 || moderationTestResult"
                      type="button"
                      class="rc-set__link rc-test__clear"
                      @click="clearModerationTestInput"
                    >
                      <Icon name="x" size="xs" />{{ t('admin.riskControl.clearAuditTest') }}
                    </button>
                  </div>
                  <ul v-if="moderationTestImages.length > 0" class="rc-test__imgs">
                    <li v-for="(image, index) in moderationTestImages" :key="image.slice(0, 64) + index" class="rc-test__img">
                      <img :src="image" alt="" />
                      <button type="button" class="rc-test__rm" :aria-label="t('common.remove')" @click="removeModerationTestImage(index)">
                        <Icon name="x" size="xs" :stroke-width="2" />
                      </button>
                    </li>
                  </ul>
                </div>
              </SettingsRow>

              <SettingsRow v-if="moderationTestResult" :label="t('admin.riskControl.auditTestResult')" data-test="risk-audit-result">
                <p class="rc-res__head">
                  <span class="ld-state" :class="{ 'is-quiet': !moderationTestResult.flagged }"><StatusDot :tone="moderationTestResult.flagged ? 'error' : 'ok'" />{{ moderationTestResult.flagged ? t('admin.riskControl.auditTestFlagged') : t('admin.riskControl.auditTestPassed') }}</span>
                  <span class="rc-res__high">{{ t('admin.riskControl.auditTestHighest', { category: moderationTestResult.highest_category || '-', score: percent(moderationTestResult.highest_score) }) }}</span>
                </p>
                <p v-if="moderationTestResult.engine_meta" class="rc-set__meta">
                  {{ engineLabel(moderationTestResult.engine_meta.engine) }}<span class="ld-sep">·</span>{{ moderationTestResult.engine_meta.model }}<span class="ld-sep">·</span>{{ moderationTestResult.engine_meta.rules_version }}
                  <template v-if="moderationTestResult.engine_meta.skipped_images"><span class="ld-sep">·</span>{{ t('admin.riskControl.skippedImages', { count: moderationTestResult.engine_meta.skipped_images }) }}</template>
                </p>
                <div class="rc-res__bar">
                  <span class="rc-res__k">{{ t('admin.riskControl.auditTestComposite') }}</span>
                  <span class="rc-bar"><span class="rc-bar__fill" :class="{ 'is-hit': moderationTestResult.flagged }" :style="{ width: percentWidth(moderationTestResult.composite_score) }"></span></span>
                  <span class="ld-num rc-res__v">{{ percent(moderationTestResult.composite_score) }}</span>
                </div>
                <ul class="rc-res__scores">
                  <li v-for="score in moderationScoreRows" :key="score.category" class="rc-res__bar">
                    <span class="rc-res__k rc-code">{{ score.category }}</span>
                    <span class="rc-bar"><span class="rc-bar__fill" :class="{ 'is-hit': score.hit }" :style="{ width: percentWidth(score.score) }"></span></span>
                    <span class="ld-num rc-res__v">{{ percent(score.score) }} / {{ percent(score.threshold) }}</span>
                  </li>
                </ul>
              </SettingsRow>
            </SettingsSection>
          </div>

          <div v-else-if="activeSettingsTab === 'scope'" data-settings-tab="scope" role="tabpanel">
            <SettingsSection :title="t('admin.riskControl.groupScope')">
              <SettingsRow :label="t('admin.riskDesk.scope')">
                <div class="set-seg" role="group" :aria-label="t('admin.riskControl.groupScope')">
                  <button type="button" class="set-seg__opt" :aria-pressed="configForm.all_groups ? 'true' : 'false'" data-test="risk-scope-all" @click="configForm.all_groups = true">{{ t('admin.riskControl.allGroups') }}</button>
                  <button type="button" class="set-seg__opt" :aria-pressed="!configForm.all_groups ? 'true' : 'false'" data-test="risk-scope-selected" @click="configForm.all_groups = false">{{ t('admin.riskControl.selectedGroups') }}</button>
                </div>
              </SettingsRow>
              <SettingsRow v-if="!configForm.all_groups" :label="t('admin.riskControl.selectedGroups')" label-for="rc-set-groups">
                <label class="rc-set__search">
                  <Icon name="search" size="sm" class="rc-set__search-i" />
                  <input id="rc-set-groups" v-model.trim="groupSearch" type="search" class="input" :placeholder="t('admin.riskControl.searchGroups')" />
                </label>
                <ul class="rc-groups">
                  <li v-for="group in filteredGroups" :key="group.id">
                    <label class="rc-groups__row">
                      <input type="checkbox" class="rc-check" :checked="isGroupSelected(group.id)" @change="toggleGroup(group.id)" />
                      <span class="rc-groups__name">{{ group.name }}</span>
                      <span class="rc-groups__meta">{{ group.platform }}</span>
                    </label>
                  </li>
                  <li v-if="filteredGroups.length === 0" class="rc-groups__none">{{ t('admin.riskControl.noGroups') }}</li>
                </ul>
                <p class="rc-set__meta ld-num">{{ t('admin.riskDesk.selectedCount', { count: selectedGroupCount }) }}</p>
              </SettingsRow>
            </SettingsSection>

            <SettingsSection :title="t('admin.riskControl.modelFilter')" :hint="t('admin.riskControl.modelFilterHint')">
              <template #actions><span class="rc-set__read">{{ modelFilterSummary }}</span></template>
              <SettingsRow :label="t('admin.riskDesk.filterMode')">
                <div class="set-seg" role="group" :aria-label="t('admin.riskDesk.filterMode')">
                  <button v-for="option in modelFilterOptions" :key="option.value" type="button" class="set-seg__opt" :aria-pressed="configForm.model_filter_type === option.value ? 'true' : 'false'" :data-test="`risk-model-filter-${option.value}`" @click="setModelFilterType(option.value)">{{ option.label }}</button>
                </div>
                <p class="rc-set__lead">{{ modelFilterOptions.find((option) => option.value === configForm.model_filter_type)?.description }}</p>
              </SettingsRow>
              <SettingsRow v-if="configForm.model_filter_type !== 'all'" :label="t('admin.riskControl.modelFilterModels')" data-field="model_filter_models" stack>
                <div :class="{ 'rc-set__invalid': issues.is('model_filter_models') }">
                  <ModelWhitelistSelector v-model="configForm.model_filter_models" />
                </div>
                <p v-if="issues.text('model_filter_models')" class="input-error-text" role="alert">{{ issues.text('model_filter_models') }}</p>
                <p class="rc-set__meta ld-num">{{ t('admin.riskControl.modelFilterModelCount', { count: modelFilterModelCount }) }}</p>
              </SettingsRow>
            </SettingsSection>
          </div>

          <div v-else-if="activeSettingsTab === 'runtime'" data-settings-tab="runtime" role="tabpanel">
            <SettingsSection :title="t('admin.riskDesk.queueRecords')">
              <SettingsRow :label="t('admin.riskControl.workerCount')" label-for="rc-set-workers">
                <input id="rc-set-workers" v-model.number="configForm.worker_count" type="number" min="1" max="32" class="input input--num rc-set__num" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.queueSize')" label-for="rc-set-queue">
                <input id="rc-set-queue" v-model.number="configForm.queue_size" type="number" min="100" max="100000" class="input input--num rc-set__num" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.recordNonHits')" :hint="t('admin.riskControl.recordNonHitsHint')" control="switch">
                <UiSwitch v-model="configForm.record_non_hits" :aria-label="t('admin.riskControl.recordNonHits')" />
              </SettingsRow>
            </SettingsSection>
            <SettingsSection :title="t('admin.riskDesk.hashes')" :hint="t('admin.riskControl.flaggedHashHint')">
              <SettingsRow :label="t('admin.riskControl.preHashCheck')" :hint="t('admin.riskControl.preHashCheckHint')" control="switch">
                <UiSwitch v-model="configForm.pre_hash_check_enabled" :aria-label="t('admin.riskControl.preHashCheck')" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskDesk.hashSet')">
                <div class="rc-set__inline">
                  <span class="ld-num rc-set__value">{{ t('admin.riskControl.flaggedHashCount', { count: formatNumber(status?.flagged_hash_count ?? 0) }) }}</span>
                  <UiButton
                    v-if="superOnly"
                    variant="ghost"
                    size="sm"
                    icon="trash"
                    class="rc-set__danger"
                    :loading="hashActionLoading"
                    :disabled="hashActionLoading || (status?.flagged_hash_count ?? 0) === 0"
                    :label="t('admin.riskControl.clearFlaggedHashes')"
                    data-test="risk-clear-hashes"
                    @click="clearFlaggedHashes"
                  />
                </div>
              </SettingsRow>
              <SettingsRow v-if="canManage" :label="t('admin.riskControl.deleteFlaggedHash')" label-for="rc-set-hash">
                <div class="rc-set__inline">
                  <input id="rc-set-hash" v-model.trim="flaggedHashInput" type="text" class="input rc-set__wide rc-code" :placeholder="t('admin.riskControl.flaggedHashPlaceholder')" />
                  <UiButton variant="secondary" size="sm" icon="trash" :disabled="hashActionLoading || !isFlaggedHashInputValid" :label="t('admin.riskControl.deleteFlaggedHash')" data-test="risk-delete-hash" @click="deleteFlaggedHash" />
                </div>
              </SettingsRow>
            </SettingsSection>
          </div>

          <div v-else-if="activeSettingsTab === 'response'" data-settings-tab="response" role="tabpanel">
            <SettingsSection :title="t('admin.riskDesk.blockResponse')">
              <SettingsRow :label="t('admin.riskControl.blockStatus')" label-for="rc-set-status" data-field="block_status">
                <input id="rc-set-status" v-model.number="configForm.block_status" type="number" min="400" max="599" class="input input--num rc-set__num" :class="{ 'input-error': issues.is('block_status') }" :aria-invalid="issues.is('block_status') || undefined" data-test="risk-block-status" />
                <p v-if="issues.text('block_status')" class="input-error-text" role="alert">{{ issues.text('block_status') }}</p>
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.blockMessage')" label-for="rc-set-message">
                <input id="rc-set-message" v-model.trim="configForm.block_message" type="text" class="input rc-set__wide" />
              </SettingsRow>
            </SettingsSection>
            <SettingsSection :title="t('admin.riskDesk.notifyBan')">
              <SettingsRow :label="t('admin.riskControl.emailOnHit')" :hint="t('admin.riskControl.emailOnHitHint')" control="switch">
                <UiSwitch v-model="configForm.email_on_hit" :aria-label="t('admin.riskControl.emailOnHit')" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.autoBan')" :hint="t('admin.riskControl.autoBanHint')" control="switch">
                <UiSwitch v-model="configForm.auto_ban_enabled" :aria-label="t('admin.riskControl.autoBan')" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.cyberPolicyExcludeBan')" :hint="t('admin.riskControl.cyberPolicyExcludeBanHint')" control="switch">
                <UiSwitch v-model="configForm.cyber_policy_exclude_from_ban_count" :aria-label="t('admin.riskControl.cyberPolicyExcludeBan')" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.banThreshold')" label-for="rc-set-ban">
                <input id="rc-set-ban" v-model.number="configForm.ban_threshold" type="number" min="1" max="1000" class="input input--num rc-set__num" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.violationWindowHours')" label-for="rc-set-window">
                <input id="rc-set-window" v-model.number="configForm.violation_window_hours" type="number" min="1" max="8760" class="input input--num rc-set__num" />
              </SettingsRow>
            </SettingsSection>
          </div>

          <div v-else-if="activeSettingsTab === 'riskThresholds'" data-settings-tab="riskThresholds" role="tabpanel">
            <SettingsSection :title="t('admin.riskControl.riskThresholds')" :hint="t('admin.riskControl.riskThresholdsHint')">
              <template #actions>
                <span class="rc-set__read">{{ engineLabel(configForm.engine) }}</span>
                <UiButton variant="secondary" size="sm" icon="refresh" :label="t('admin.riskControl.riskThresholdReset')" data-test="risk-threshold-reset" @click="resetRiskThresholds" />
              </template>
              <p v-if="configForm.engine === 'typesafe'" class="set-note set-note--warn rc-set__note">{{ t('admin.riskControl.typeSafeThresholds') }}</p>
              <SettingsRow v-for="row in riskThresholdRows" :key="row.category" :label-for="`risk-threshold-${row.category}`">
                <template #label><span class="rc-code">{{ row.category }}</span></template>
                <div class="rc-set__inline">
                  <span class="rc-set__unit">
                    <input
                      :id="`risk-threshold-${row.category}`"
                      v-model.number="configForm.thresholds[row.category]"
                      :data-test="`risk-threshold-${row.category}`"
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      class="input input--num rc-set__num"
                      :aria-label="`${row.category} ${t('admin.riskControl.riskThresholdPercent')}`"
                    />
                    <span aria-hidden="true">%</span>
                  </span>
                  <span class="rc-set__meta ld-num" :class="{ 'is-changed': row.value !== row.defaultValue }">{{ t('admin.riskControl.riskThresholdDefault', { value: formatThresholdPercent(row.defaultValue) }) }}</span>
                </div>
              </SettingsRow>
            </SettingsSection>
          </div>

          <div v-else-if="activeSettingsTab === 'keywords'" data-settings-tab="keywords" role="tabpanel">
            <SettingsSection :title="t('admin.riskControl.blockedKeywords')" :hint="t('admin.riskControl.blockedKeywordsDescription')">
              <p class="set-note rc-set__note" :class="keywordNotice.tone === 'warning' ? 'set-note--warn' : 'set-note--info'" role="status" data-test="risk-keyword-notice">{{ keywordNotice.title }}</p>
              <SettingsRow :label="t('admin.riskControl.keywordBlockingMode')">
                <div class="set-seg" role="group" :aria-label="t('admin.riskControl.keywordBlockingMode')">
                  <button v-for="option in keywordBlockingModeOptions" :key="option.value" type="button" class="set-seg__opt" :aria-pressed="configForm.keyword_blocking_mode === option.value ? 'true' : 'false'" :data-test="`risk-keyword-mode-${option.value}`" @click="configForm.keyword_blocking_mode = option.value">{{ option.label }}</button>
                </div>
                <p class="rc-set__lead">{{ keywordBlockingModeOptions.find((option) => option.value === configForm.keyword_blocking_mode)?.description }}</p>
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.blockedKeywords')" :hint="t('admin.riskControl.blockedKeywordsLimit', { max: blockedKeywordMax })" label-for="rc-set-keywords">
                <textarea id="rc-set-keywords" v-model="configForm.blocked_keywords_text" class="input rc-set__area rc-set__area--tall rc-code" :placeholder="t('admin.riskControl.blockedKeywordsPlaceholder')" :disabled="configForm.keyword_blocking_mode === 'api_only'"></textarea>
                <p class="rc-set__meta ld-num">{{ t('admin.riskControl.blockedKeywordCount', { count: blockedKeywordCount }) }}</p>
              </SettingsRow>
            </SettingsSection>
          </div>

          <div v-else data-settings-tab="retention" role="tabpanel">
            <SettingsSection :title="t('admin.riskControl.tabs.retention')">
              <SettingsRow :label="t('admin.riskControl.hitRetentionDays')" label-for="rc-set-hit">
                <input id="rc-set-hit" v-model.number="configForm.hit_retention_days" type="number" min="1" max="3650" class="input input--num rc-set__num" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskControl.nonHitRetentionDays')" label-for="rc-set-nonhit">
                <input id="rc-set-nonhit" v-model.number="configForm.non_hit_retention_days" type="number" min="1" max="3" class="input input--num rc-set__num" />
              </SettingsRow>
              <SettingsRow :label="t('admin.riskDesk.lastCleanup')">
                <span class="rc-set__value ld-num">{{ t('admin.riskControl.cleanupStats', { hit: status?.last_cleanup_deleted_hit ?? 0, nonHit: status?.last_cleanup_deleted_non_hit ?? 0 }) }}</span>
              </SettingsRow>
            </SettingsSection>
          </div>
          </SwapIn>
        </div>

        <template #footer>
          <UiButton variant="secondary" :label="t('common.cancel')" data-test="risk-settings-cancel" @click="closeSettings" />
          <UiButton v-if="canManage && configLoad === 'ok'" variant="primary" icon="check" :loading="saving" :disabled="saving" :label="saving ? t('common.saving') : t('admin.riskControl.saveConfig')" data-test="risk-save-config" @click="saveConfig" />
        </template>
      </BaseDialog>

      <BaseDialog
        :show="inputDetailRow !== null"
        :title="t('admin.riskControl.inputDetailTitle')"
        width="wide"
        @close="closeInputDetail"
      >
        <!-- Round 18 (owner, decision 6): with the excerpt column gone this is where an input is read — every field of
             the record under its own name (the e-mail, the UID, the group, the key, the entry, the platform, the model,
             the result, the score, the keyword, the disposition with the unban, the times, the audit source), then the
             entire saved excerpt. -->
        <div v-if="inputDetailRow" class="rc-detail">
          <dl class="dkv rc-detail__kv" data-test="risk-detail-kv">
            <div data-key="time">
              <dt>{{ t('admin.riskControl.table.time') }}</dt>
              <dd class="ld-num">{{ formatDateTime(inputDetailRow.created_at) }}</dd>
            </div>
            <div data-key="user">
              <dt>{{ t('admin.riskControl.table.user') }}</dt>
              <dd><BreakText :text="inputDetailRow.user_email || '-'" kind="email" /></dd>
            </div>
            <div data-key="user_id">
              <dt>{{ t('admin.riskControl.table.uid') }}</dt>
              <dd class="ld-num">{{ inputDetailRow.user_id ?? '-' }}</dd>
            </div>
            <div data-key="group">
              <dt>{{ t('admin.riskControl.table.group') }}</dt>
              <dd><BreakText :text="inputDetailRow.group_name || '-'" kind="name" /></dd>
            </div>
            <div data-key="api_key">
              <dt>{{ t('admin.riskControl.table.apiKey') }}</dt>
              <dd><BreakText :text="inputDetailRow.api_key_name || '-'" kind="slug" /></dd>
            </div>
            <div data-key="endpoint">
              <dt>{{ t('admin.riskControl.table.endpoint') }}</dt>
              <dd><BreakText class="rc-mono" :text="inputDetailRow.endpoint || '-'" kind="path" /></dd>
            </div>
            <div data-key="provider">
              <dt>{{ t('admin.riskControl.table.provider') }}</dt>
              <dd>{{ inputDetailRow.provider || '-' }}</dd>
            </div>
            <div data-key="model">
              <dt>{{ t('admin.riskControl.table.model') }}</dt>
              <dd><BreakText :text="inputDetailRow.model || '-'" kind="slug" /></dd>
            </div>
            <div data-key="result">
              <dt>{{ t('admin.riskControl.table.result') }}</dt>
              <dd><span class="ld-state"><StatusDot :tone="resultTone(inputDetailRow)" />{{ resultLabel(inputDetailRow) }}</span></dd>
            </div>
            <div data-key="highest">
              <dt>{{ t('admin.riskControl.table.highest') }}</dt>
              <dd class="rc-high"><span v-if="inputDetailRow.highest_category">{{ `${inputDetailRow.highest_category} ` }}</span><span class="ld-num" :class="{ 'ld-err': overThreshold(inputDetailRow) }">{{ percent(inputDetailRow.highest_score) }}</span></dd>
            </div>
            <div data-key="keyword">
              <dt>{{ t('admin.riskControl.matchedKeyword') }}</dt>
              <dd :class="{ 'rc-hit': inputDetailRow.matched_keyword }"><BreakText :text="inputDetailRow.matched_keyword || '-'" kind="plain" /></dd>
            </div>
            <div data-key="violations">
              <dt>{{ t('admin.riskControl.table.violations') }}</dt>
              <dd>{{ violationCountText(inputDetailRow) }}</dd>
            </div>
            <div data-key="email">
              <dt>{{ t('admin.riskControl.table.email') }}</dt>
              <dd>{{ inputDetailRow.email_sent ? t('admin.riskControl.emailSent') : t('admin.riskControl.emailNotSent') }}</dd>
            </div>
            <div data-key="ban">
              <dt>{{ t('admin.riskControl.table.ban') }}</dt>
              <dd class="rc-detail__ban">
                <span>{{ banText(inputDetailRow) }}</span>
                <UiButton
                  v-if="canManage && canUnbanRow(inputDetailRow)"
                  variant="secondary"
                  size="sm"
                  icon="checkCircle"
                  :loading="unbanningUserID === inputDetailRow.user_id"
                  :disabled="unbanningUserID !== null"
                  :label="t('admin.riskControl.unbanUser')"
                  data-test="risk-unban"
                  @click="unbanUser(inputDetailRow)"
                />
              </dd>
            </div>
            <div data-key="latency">
              <dt>{{ t('admin.riskControl.table.latency') }}</dt>
              <dd class="ld-num">{{ latencyText(inputDetailRow.upstream_latency_ms) }}</dd>
            </div>
            <div data-key="queue">
              <dt>{{ t('admin.riskControl.table.queue') }}</dt>
              <dd class="ld-num">{{ latencyText(inputDetailRow.queue_delay_ms) }}</dd>
            </div>
            <div v-if="inputDetailRow.error" class="rc-detail__wide" data-key="error">
              <dt>{{ t('admin.riskControl.apiKeyFactError') }}</dt>
              <dd>{{ inputDetailRow.error }}</dd>
            </div>
            <div class="rc-detail__wide" data-key="source">
              <dt>{{ t('admin.riskControl.auditSource') }}</dt>
              <dd data-test="audit-engine-meta">
                <template v-if="inputDetailRow.engine_meta">
                  {{ engineLabel(inputDetailRow.engine_meta.engine) }} · {{ inputDetailRow.engine_meta.model || '-' }} · {{ inputDetailRow.engine_meta.rules_version || '-' }}
                  <span v-if="inputDetailRow.engine_meta.skipped_images"> · {{ t('admin.riskControl.skippedImages', { count: inputDetailRow.engine_meta.skipped_images }) }}</span>
                </template>
                <template v-else>{{ ['cyber_policy', 'keyword_block', 'hash_block'].includes(inputDetailRow.action) ? '-' : t('admin.riskControl.legacyAuditSource') }}</template>
              </dd>
            </div>
          </dl>
          <section class="rc-detail__body">
            <header class="rc-head">
              <h3 class="rc-h">{{ t('admin.riskControl.inputDetailContent') }}</h3>
            </header>
            <pre class="rc-pre" data-test="risk-input-full">{{ inputDetailRow.input_excerpt || '-' }}</pre>
          </section>
        </div>

        <template #footer>
          <UiButton variant="secondary" :label="t('common.close')" @click="closeInputDetail" />
        </template>
      </BaseDialog>
    </div>
  </AppLayout>
</template>

<script setup lang="ts">
import SwapIn from '@/components/ui/SwapIn'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, toRaw } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import BaseDialog from '@/components/common/BaseDialog.vue'
import StatusDot, { type StatusDotTone } from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import UiHint from '@/components/ui/UiHint.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import '@/components/desk/settings/desk.css'
import '@/components/desk/list/listDesk.css'
import { vTip } from '@/utils/tip'
import Icon from '@/components/icons/Icon.vue'
import BreakText from '@/components/common/BreakText.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import Select from '@/components/common/Select.vue'
import Pagination from '@/components/common/Pagination.vue'
import DataTable from '@/components/common/DataTable.vue'
import type { Column } from '@/components/common/types'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import AccountBarChips, { type BarChip } from '@/components/desk/AccountBarChips.vue'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import { useTableViewport } from '@/composables/useTableViewport'
import { formatListDateTime } from '@/utils/format'
import ModelWhitelistSelector from '@/components/account/ModelWhitelistSelector.vue'
import ProxySelector from '@/components/common/ProxySelector.vue'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { useFormIssues } from '@/composables/useFormIssues'
import { useAdminAccessStore } from '@/stores/adminAccess'
import { adminAPI } from '@/api/admin'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import type {
  ContentModerationAPIKeyLoad,
  ContentModerationAPIKeyStatus,
  ContentModerationConfig,
  ContentModerationLog,
  ContentModerationModelFilter,
  ContentModerationModelFilterType,
  ContentModerationRuntimeStatus,
  ContentModerationTestAuditResult,
  KeywordBlockingMode,
  ModerationMode,
  ModerationEngine,
  UpdateModerationEngineConfig,
  UpdateContentModerationConfig,
} from '@/api/admin/riskControl'
import type { AdminGroup, Proxy, SelectOption } from '@/types'
import { useAppStore } from '@/stores/app'
import { extractApiErrorMessage } from '@/utils/apiError'
import { formatDateTime as formatDateTimeValue } from '@/utils/format'

type SettingsTab = 'basic' | 'scope' | 'runtime' | 'response' | 'riskThresholds' | 'retention' | 'keywords'
type WorkerSlotState = 'active' | 'idle' | 'disabled'
type APIKeysWriteMode = 'append' | 'replace'
type OverviewIcon = 'shield' | 'key' | 'users' | 'document'
type OverviewItem = {
  key: string
  label: string
  value: string
  meta?: string
  icon: OverviewIcon
  badge?: string
  /** The value's meaning: on (the ok ink) or wanting attention (the warn ink); none keeps the body ink. */
  tone?: 'ok' | 'warn'
}
type ModerationScoreRow = {
  category: string
  score: number
  threshold: number
  hit: boolean
}
type RiskThresholdRow = {
  category: string
  value: number
  defaultValue: number
}

const maxModerationTestImages = 1
const maxModerationTestImageSize = 8 * 1024 * 1024
const maxVisibleApiKeyRows: number = 3
const blockedKeywordMax = 10000
const riskThresholdDefaults: Record<string, number> = {
  harassment: 98,
  'harassment/threatening': 90,
  hate: 65,
  'hate/threatening': 65,
  illicit: 95,
  'illicit/violent': 95,
  'self-harm': 65,
  'self-harm/intent': 85,
  'self-harm/instructions': 65,
  sexual: 65,
  'sexual/minors': 65,
  violence: 95,
  'violence/graphic': 95,
}
const riskThresholdCategories = Object.keys(riskThresholdDefaults)

const { t } = useI18n()
const appStore = useAppStore()
const { canManage } = useAdminPermission('security_audit')
const adminAccess = useAdminAccessStore()
// 审计引擎、密钥配置与测试、清空全部哈希只有超级管理员可以操作
const superOnly = computed(() => !adminAccess.isOperator)
const defaultBlockMessage = () => t('admin.riskControl.defaultBlockMessage')

const loading = ref(true)
const saving = ref(false)
const logsLoading = ref(false)
const statusLoading = ref(false)
const apiKeyTesting = ref(false)
const hashActionLoading = ref(false)
const unbanningUserID = ref<number | null>(null)
const settingsOpen = ref(false)
const activeSettingsTab = ref<SettingsTab>('basic')
const groupSearch = ref('')
const flaggedHashInput = ref('')
const groups = ref<AdminGroup[]>([])
const proxies = ref<Proxy[]>([])
const logs = ref<ContentModerationLog[]>([])
const status = ref<ContentModerationRuntimeStatus | null>(null)
const testedApiKeyStatuses = ref<ContentModerationAPIKeyStatus[]>([])
const pendingDeleteApiKeyHashes = ref<string[]>([])
const apiKeyRowsExpanded = ref<boolean>(false)
const moderationTestPrompt = ref('')
const moderationTestImages = ref<string[]>([])
const moderationTestResult = ref<ContentModerationTestAuditResult | null>(null)
const inputDetailRow = ref<ContentModerationLog | null>(null)
const savedEngine = ref<ModerationEngine>('openai')
/** The configuration as last read or saved: the settings' every draft starts from it, and saving needs it. */
const plainCopy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const configBase = shallowRef<ContentModerationConfig | null>(null)
const configLoad = ref<'loading' | 'ok' | 'error'>('loading')
const configError = ref('')
const engineOptions: SelectOption[] = [{ value: 'openai', label: 'OpenAI' }, { value: 'typesafe', label: 'TypeSafe AI' }]
const engineLabel = (engine: ModerationEngine) => engine === 'typesafe' ? 'TypeSafe AI' : 'OpenAI'
let statusTimer: number | null = null

const configForm = reactive({
  engine: 'openai' as ModerationEngine,
  enabled: false,
  mode: 'pre_block' as ModerationMode,
  base_url: 'https://api.openai.com',
  model: 'omni-moderation-latest',
  proxy_id: null as number | null,
  api_keys_text: '',
  api_key_configured: false,
  api_key_masked: '',
  api_key_count: 0,
  api_key_masks: [] as string[],
  api_key_statuses: [] as ContentModerationAPIKeyStatus[],
  api_keys_mode: 'append' as APIKeysWriteMode,
  clear_api_key: false,
  timeout_ms: 3000,
  retry_count: 2,
  sample_rate: 100,
  all_groups: true,
  group_ids: [] as number[],
  record_non_hits: false,
  worker_count: 4,
  queue_size: 32768,
  block_status: 403,
  block_message: defaultBlockMessage(),
  email_on_hit: true,
  auto_ban_enabled: true,
  cyber_policy_exclude_from_ban_count: false,
  ban_threshold: 10,
  violation_window_hours: 720,
  hit_retention_days: 180,
  non_hit_retention_days: 3,
  pre_hash_check_enabled: false,
  thresholds: { ...riskThresholdDefaults } as Record<string, number>,
  blocked_keywords_text: '',
  keyword_blocking_mode: 'keyword_and_api' as KeywordBlockingMode,
  model_filter_type: 'all' as ContentModerationModelFilterType,
  model_filter_models: [] as string[],
})

const engineFields = ['base_url', 'model', 'proxy_id', 'api_keys_text', 'api_key_configured', 'api_key_masked', 'api_key_count', 'api_key_masks', 'api_key_statuses', 'api_keys_mode', 'clear_api_key', 'timeout_ms', 'retry_count', 'thresholds'] as const
type EngineDraft = Pick<typeof configForm, typeof engineFields[number]> & { pendingDeletes: string[] }
const engineDrafts = ref<Partial<Record<ModerationEngine, EngineDraft>>>({})

function captureEngineDraft(): EngineDraft {
  return structuredClone({ ...Object.fromEntries(engineFields.map(key => [key, toRaw(configForm)[key]])), pendingDeletes: [...pendingDeleteApiKeyHashes.value] }) as EngineDraft
}

function switchEngine(value: string | number | boolean | null) {
  if (!superOnly.value || (value !== 'openai' && value !== 'typesafe') || apiKeyTesting.value || saving.value) return
  engineDrafts.value[configForm.engine] = captureEngineDraft()
  configForm.engine = value
  const draft = engineDrafts.value[value]
  if (draft) {
    const { pendingDeletes, ...fields } = structuredClone(toRaw(draft))
    Object.assign(configForm, fields)
    pendingDeleteApiKeyHashes.value = pendingDeletes
  }
  testedApiKeyStatuses.value = []
  moderationTestResult.value = null
}

function engineDraftFromConfig(config: ContentModerationConfig | undefined, engine: ModerationEngine): EngineDraft {
  return {
    base_url: config?.base_url || (engine === 'typesafe' ? 'https://api.typesafe.ai' : 'https://api.openai.com'),
    model: config?.model || (engine === 'typesafe' ? 'jev-latest' : 'omni-moderation-latest'),
    proxy_id: config?.proxy_id ?? null, api_keys_text: '', api_key_configured: config?.api_key_configured ?? false,
    api_key_masked: config?.api_key_masked ?? '', api_key_count: config?.api_key_count ?? 0,
    api_key_masks: [...(config?.api_key_masks ?? [])], api_key_statuses: [...(config?.api_key_statuses ?? [])],
    api_keys_mode: 'append', clear_api_key: false, pendingDeletes: [],
    timeout_ms: config?.timeout_ms ?? 3000, retry_count: config?.retry_count ?? 2,
    thresholds: riskThresholdsFromConfig(config?.thresholds),
  }
}

function engineDraftPayload(draft: EngineDraft): UpdateModerationEngineConfig {
  const keys = parseApiKeys(draft.api_keys_text)
  if (!draft.clear_api_key && draft.api_keys_mode === 'replace' && keys.length === 0) throw new Error('empty replacement keys')
  return {
    base_url: draft.base_url, model: draft.model, proxy_id: draft.proxy_id ?? 0,
    timeout_ms: draft.timeout_ms, retry_count: draft.retry_count,
    thresholds: Object.fromEntries(riskThresholdCategories.map(k => [k, clampPercent(draft.thresholds[k]) / 100])),
    clear_api_key: draft.clear_api_key, api_keys: keys.length ? keys : undefined,
    api_keys_mode: draft.api_keys_mode, delete_api_key_hashes: draft.pendingDeletes,
  }
}

/**
 * The most records a page of the risk log holds: the API's cap (content_moderation ListLogs serves at most 100). The
 * pager offers no larger size, and the range and the paging go by the size the records come back with (review 11, G1 #1).
 */
const LOG_PAGE_SIZE_MAX = API_PAGE_CAPS.riskLogs

const pagination = reactive({
  page: 1,
  page_size: 20,
  total: 0,
  pages: 1,
})

const filters = reactive({
  result: '',
  group_id: 0,
  endpoint: '',
  search: '',
  from: '',
  to: '',
})

const settingsTabs = computed<Array<{ id: SettingsTab; label: string }>>(() => [
  { id: 'basic', label: t('admin.riskControl.tabs.basic') },
  { id: 'scope', label: t('admin.riskControl.tabs.scope') },
  { id: 'runtime', label: t('admin.riskControl.tabs.runtime') },
  { id: 'response', label: t('admin.riskControl.tabs.response') },
  { id: 'riskThresholds', label: t('admin.riskControl.tabs.riskThresholds') },
  { id: 'keywords', label: t('admin.riskControl.tabs.keywords') },
  { id: 'retention', label: t('admin.riskControl.tabs.retention') },
])

const modeOptions = computed<SelectOption[]>(() => [
  { value: 'pre_block', label: t('admin.riskControl.modePreBlock') },
  { value: 'observe', label: t('admin.riskControl.modeObserve') },
  { value: 'off', label: t('admin.riskControl.modeOff') },
])

const keywordBlockingModeOptions = computed<Array<{ value: KeywordBlockingMode; label: string; description: string }>>(() => [
  {
    value: 'keyword_and_api',
    label: t('admin.riskControl.keywordModeKeywordAndApi'),
    description: t('admin.riskControl.keywordModeKeywordAndApiDesc'),
  },
  {
    value: 'keyword_only',
    label: t('admin.riskControl.keywordModeKeywordOnly'),
    description: t('admin.riskControl.keywordModeKeywordOnlyDesc'),
  },
  {
    value: 'api_only',
    label: t('admin.riskControl.keywordModeApiOnly'),
    description: t('admin.riskControl.keywordModeApiOnlyDesc'),
  },
])

const modelFilterOptions = computed<Array<{ value: ContentModerationModelFilterType; label: string; description: string }>>(() => [
  {
    value: 'all',
    label: t('admin.riskControl.modelFilterAll'),
    description: t('admin.riskControl.modelFilterAllDesc'),
  },
  {
    value: 'include',
    label: t('admin.riskControl.modelFilterInclude'),
    description: t('admin.riskControl.modelFilterIncludeDesc'),
  },
  {
    value: 'exclude',
    label: t('admin.riskControl.modelFilterExclude'),
    description: t('admin.riskControl.modelFilterExcludeDesc'),
  },
])

type KeywordNoticeView = {
  title: string
  /** The note's tone: a caution while the mode leaves the keywords without effect */
  tone: 'info' | 'warning'
}

const keywordNotice = computed<KeywordNoticeView>(() => {
  const strategy = configForm.keyword_blocking_mode
  if (strategy === 'api_only') return { tone: 'info', title: t('admin.riskControl.keywordModeApiOnlyNotice') }
  if (configForm.mode !== 'pre_block') {
    return { tone: 'warning', title: t('admin.riskControl.blockedKeywordsModeWarning', { mode: modeLabel(configForm.mode) }) }
  }
  if (strategy === 'keyword_only') return { tone: 'info', title: t('admin.riskControl.keywordModeKeywordOnlyNotice') }
  return { tone: 'info', title: t('admin.riskControl.blockedKeywordsPreBlockHint') }
})

const resultOptions = computed<SelectOption[]>(() => [
  { value: '', label: t('admin.riskControl.result.all') },
  { value: 'hit', label: t('admin.riskControl.result.hit') },
  { value: 'blocked', label: t('admin.riskControl.result.blocked') },
  { value: 'pass', label: t('admin.riskControl.result.pass') },
  { value: 'error', label: t('admin.riskControl.result.error') },
])

const endpointOptions = computed<SelectOption[]>(() => [
  { value: '', label: t('admin.riskControl.filters.allEndpoints') },
  { value: '/v1/messages', label: '/v1/messages' },
  { value: '/v1/responses', label: '/v1/responses' },
  { value: '/v1/chat/completions', label: '/v1/chat/completions' },
  { value: '/v1beta/models', label: '/v1beta/models' },
  { value: '/v1/images/generations', label: '/v1/images/generations' },
  { value: '/v1/images/edits', label: '/v1/images/edits' },
])

const groupFilterOptions = computed<SelectOption[]>(() => [
  { value: 0, label: t('admin.riskControl.filters.allGroups') },
  ...groups.value.map((group) => ({
    value: group.id,
    label: `${group.name} (${group.platform})`,
  })),
])

const selectedGroupCount = computed(() => String(configForm.group_ids.length))

const modelFilterModelCount = computed(() => configForm.model_filter_models.length)

const modelFilterSummary = computed(() => {
  if (configForm.model_filter_type === 'include') {
    return t('admin.riskControl.modelFilterIncludeSummary', { count: modelFilterModelCount.value })
  }
  if (configForm.model_filter_type === 'exclude') {
    return t('admin.riskControl.modelFilterExcludeSummary', { count: modelFilterModelCount.value })
  }
  return t('admin.riskControl.modelFilterAllSummary')
})

const modelFilterPreviewModels = computed(() => configForm.model_filter_models.slice(0, 6))

const hiddenModelFilterModelCount = computed(() => Math.max(0, configForm.model_filter_models.length - modelFilterPreviewModels.value.length))

const filteredGroups = computed(() => {
  const keyword = groupSearch.value.trim().toLowerCase()
  if (!keyword) return groups.value
  return groups.value.filter((group) => {
    return group.name.toLowerCase().includes(keyword) || String(group.platform).toLowerCase().includes(keyword)
  })
})

const inputApiKeyCount = computed(() => parseApiKeys(configForm.api_keys_text).length)

const blockedKeywordList = computed(() => parseBlockedKeywords(configForm.blocked_keywords_text))

const blockedKeywordCount = computed(() => blockedKeywordList.value.length)

const pendingDeletedApiKeyCount = computed(() => pendingDeleteApiKeyHashes.value.length)

const effectiveStoredApiKeyCount = computed(() => Math.max(0, configForm.api_key_count - pendingDeletedApiKeyCount.value))

const apiKeysPlaceholder = computed(() => (
  configForm.api_keys_mode === 'replace'
    ? t('admin.riskControl.apiKeysPlaceholderReplace')
    : t('admin.riskControl.apiKeysPlaceholder')
))

const apiKeysModeHint = computed(() => (
  configForm.api_keys_mode === 'replace'
    ? t('admin.riskControl.apiKeysModeReplaceHint')
    : t('admin.riskControl.apiKeysModeAppendHint')
))

const hasModerationAuditInput = computed(() => {
  return moderationTestPrompt.value.trim() !== '' || moderationTestImages.value.length > 0
})

const isFlaggedHashInputValid = computed(() => /^[a-fA-F0-9]{64}$/.test(flaggedHashInput.value.trim()))

const storedApiKeyTestButtonText = computed(() => {
  if (apiKeyTesting.value) return t('admin.riskControl.testingApiKeys')
  if (hasModerationAuditInput.value) return t('admin.riskControl.testContentWithStoredApiKey')
  return t('admin.riskControl.testStoredApiKeys')
})

const savedApiKeyRows = computed<ContentModerationAPIKeyStatus[]>(() => {
  const rows = (status.value?.engine ?? 'openai') === configForm.engine && status.value?.api_key_statuses?.length
    ? status.value.api_key_statuses
    : configForm.api_key_statuses
  return Array.isArray(rows) ? rows : []
})

const apiKeyRows = computed<ContentModerationAPIKeyStatus[]>(() => [
  ...savedApiKeyRows.value,
  ...testedApiKeyStatuses.value,
])

const visibleApiKeyRows = computed<ContentModerationAPIKeyStatus[]>(() => {
  if (apiKeyRowsExpanded.value) return apiKeyRows.value
  return apiKeyRows.value.slice(0, maxVisibleApiKeyRows)
})

const hiddenApiKeyRowCount = computed<number>(() => Math.max(0, apiKeyRows.value.length - visibleApiKeyRows.value.length))

const canToggleApiKeyRows = computed<boolean>(() => apiKeyRows.value.length > maxVisibleApiKeyRows)

const activeSavedApiKeyRows = computed<ContentModerationAPIKeyStatus[]>(() => (
  savedApiKeyRows.value.filter((row) => !isStoredApiKeyPendingDelete(row))
))

const apiKeyHealthBadges = computed<Array<{ status: ContentModerationAPIKeyStatus['status']; count: number }>>(() => {
  const counts: Record<ContentModerationAPIKeyStatus['status'], number> = {
    ok: 0,
    error: 0,
    frozen: 0,
    unknown: 0,
  }
  for (const row of activeSavedApiKeyRows.value) {
    counts[row.status] = (counts[row.status] ?? 0) + 1
  }
  if (activeSavedApiKeyRows.value.length === 0 && effectiveStoredApiKeyCount.value > 0) {
    counts.unknown = effectiveStoredApiKeyCount.value
  }
  return (['ok', 'frozen', 'error', 'unknown'] as Array<ContentModerationAPIKeyStatus['status']>)
    .map((item) => ({ status: item, count: counts[item] }))
    .filter((item) => item.count > 0)
})

const apiKeyHealthSummary = computed(() => {
  if (!configForm.api_key_configured) return ''
  if (apiKeyHealthBadges.value.length === 0) return t('admin.riskControl.apiKeyStatusUnknown')
  return apiKeyHealthBadges.value
    .map((badge) => `${apiKeyStatusLabel(badge.status)} ${badge.count}`)
    .join(' · ')
})

const overviewItems = computed<OverviewItem[]>(() => [
  {
    key: 'status',
    label: t('admin.riskControl.overview.status'),
    value: configForm.enabled ? t('admin.riskControl.overview.enabled') : t('admin.riskControl.overview.disabled'),
    meta: modeLabel(configForm.mode),
    icon: 'shield',
    badge: runtimeBadgeText.value,
    tone: configForm.enabled ? 'ok' : undefined,
  },
  {
    key: 'api-key',
    label: t('admin.riskControl.overview.apiKey'),
    value: configForm.api_key_configured ? t('admin.riskControl.apiKeyCount', { count: configForm.api_key_count }) : t('admin.riskControl.notConfigured'),
    icon: 'key',
    tone: configForm.enabled && !configForm.api_key_configured ? 'warn' : undefined,
  },
  {
    key: 'health',
    label: t('admin.riskControl.apiKeyHealth'),
    value: apiKeyHealthSummary.value || '-',
    icon: 'key',
  },
  {
    key: 'scope',
    label: t('admin.riskControl.overview.groupScope'),
    value: configForm.all_groups ? t('admin.riskControl.allGroups') : selectedGroupCount.value,
    icon: 'users',
  },
  {
    key: 'models',
    label: t('admin.riskControl.modelFilter'),
    value: modelFilterSummary.value,
    icon: 'document',
  },
  {
    key: 'logs',
    label: t('admin.riskControl.overview.logs'),
    value: formatNumber(pagination.total),
    meta: t('admin.riskControl.overview.currentFilter'),
    icon: 'document',
  },
])

const moderationScoreRows = computed<ModerationScoreRow[]>(() => {
  const result = moderationTestResult.value
  if (!result) return []
  return Object.entries(result.category_scores || {})
    .map(([category, score]) => {
      const threshold = result.thresholds?.[category] ?? 1
      return {
        category,
        score,
        threshold,
        hit: score >= threshold,
      }
    })
    .sort((a, b) => b.score - a.score)
})

const riskThresholdRows = computed<RiskThresholdRow[]>(() => (
  riskThresholdCategories.map((category) => ({
    category,
    value: configForm.thresholds[category] ?? riskThresholdDefaults[category],
    defaultValue: riskThresholdDefaults[category],
  }))
))

const queueUsagePercent = computed(() => `${Math.min(100, Math.max(0, status.value?.queue_usage_percent ?? 0)).toFixed(1)}%`)

const queueUsageStyle = computed(() => ({
  width: queueUsagePercent.value,
}))

const runtimeMode = computed<ModerationMode>(() => status.value?.mode ?? configForm.mode)

const showPreBlockRuntimeCard = computed(() => runtimeMode.value === 'pre_block')

const showWorkerRuntimeCard = computed(() => runtimeMode.value === 'observe')

const preBlockMetricItems = computed(() => [
  {
    key: 'active',
    label: t('admin.riskControl.preBlockActive'),
    value: formatNumber(status.value?.pre_block_active ?? 0),
    meta: t('admin.riskControl.preBlockActiveHint'),
  },
  {
    key: 'checked',
    label: t('admin.riskControl.preBlockChecked'),
    value: formatNumber(status.value?.pre_block_checked ?? 0),
    meta: t('admin.riskControl.preBlockCheckedHint'),
  },
  {
    key: 'allowed',
    label: t('admin.riskControl.preBlockAllowed'),
    value: formatNumber(status.value?.pre_block_allowed ?? 0),
    meta: t('admin.riskControl.preBlockAllowedHint'),
  },
  {
    key: 'blocked',
    label: t('admin.riskControl.preBlockBlocked'),
    value: formatNumber(status.value?.pre_block_blocked ?? 0),
    meta: t('admin.riskControl.preBlockBlockedHint'),
  },
  {
    key: 'errors',
    label: t('admin.riskControl.preBlockErrors'),
    value: formatNumber(status.value?.pre_block_errors ?? 0),
    meta: t('admin.riskControl.preBlockErrorsHint'),
  },
  {
    key: 'latency',
    label: t('admin.riskControl.preBlockAvgLatency'),
    value: `${formatNumber(status.value?.pre_block_avg_latency_ms ?? 0)} ms`,
    meta: t('admin.riskControl.preBlockAvgLatencyHint'),
  },
])

const preBlockAPIKeyLoads = computed<ContentModerationAPIKeyLoad[]>(() => (
  [...(status.value?.pre_block_api_key_loads ?? [])].sort((a, b) => a.index - b.index)
))

const preBlockAPIKeyMaxTotal = computed(() => Math.max(1, ...preBlockAPIKeyLoads.value.map((item) => item.total || 0)))

const preBlockAPIKeyLoadSummaryText = computed(() => t('admin.riskControl.preBlockAPIKeyLoadSummary', {
  active: formatNumber(status.value?.pre_block_api_key_active ?? 0),
  available: formatNumber(status.value?.pre_block_api_key_available_count ?? 0),
  total: formatNumber(status.value?.pre_block_api_key_total_calls ?? 0),
  workerActive: formatNumber(status.value?.active_workers ?? 0),
  workerTotal: formatNumber(status.value?.worker_count ?? configForm.worker_count),
}))

function preBlockAPIKeyLoadWidth(total: number): string {
  return `${Math.min(100, Math.max(0, (total / preBlockAPIKeyMaxTotal.value) * 100)).toFixed(1)}%`
}

const workerSlots = computed(() => {
  const total = Math.max(0, status.value?.worker_count ?? configForm.worker_count)
  const active = Math.max(0, status.value?.active_workers ?? 0)
  const enabled = Boolean(status.value?.risk_control_enabled && status.value?.enabled && status.value?.mode !== 'off')
  return Array.from({ length: total }, (_, index) => ({
    id: index + 1,
    state: (!enabled ? 'disabled' : index < active ? 'active' : 'idle') as WorkerSlotState,
    label: !enabled
      ? t('admin.riskControl.workerDisabled')
      : index < active
        ? t('admin.riskControl.workerActive')
        : t('admin.riskControl.workerIdle'),
  }))
})

const runtimeBadgeText = computed(() => {
  if (!status.value?.risk_control_enabled) return t('admin.riskControl.riskSwitchOff')
  if (!configForm.enabled || configForm.mode === 'off') return t('admin.riskControl.overview.disabled')
  return t('admin.riskControl.overview.enabled')
})


function applyConfig(config: ContentModerationConfig) {
  savedEngine.value = config.engine ?? 'openai'
  configForm.engine = savedEngine.value
  configForm.enabled = config.enabled
  configForm.mode = config.mode
  configForm.base_url = config.base_url || 'https://api.openai.com'
  configForm.model = config.model || 'omni-moderation-latest'
  configForm.proxy_id = config.proxy_id || null
  configForm.api_keys_text = ''
  configForm.api_key_configured = config.api_key_configured
  configForm.api_key_masked = config.api_key_masked || ''
  configForm.api_key_count = config.api_key_count || 0
  configForm.api_key_masks = Array.isArray(config.api_key_masks) ? [...config.api_key_masks] : []
  configForm.api_key_statuses = Array.isArray(config.api_key_statuses) ? [...config.api_key_statuses] : []
  configForm.api_keys_mode = 'append'
  configForm.clear_api_key = false
  pendingDeleteApiKeyHashes.value = []
  testedApiKeyStatuses.value = []
  apiKeyRowsExpanded.value = false
  configForm.timeout_ms = config.timeout_ms || 3000
  configForm.retry_count = config.retry_count ?? 2
  configForm.sample_rate = config.sample_rate ?? 100
  configForm.all_groups = config.all_groups
  configForm.group_ids = Array.isArray(config.group_ids) ? [...config.group_ids] : []
  configForm.record_non_hits = config.record_non_hits
  configForm.worker_count = config.worker_count || 4
  configForm.queue_size = config.queue_size || 32768
  configForm.block_status = config.block_status || 403
  configForm.block_message = config.block_message || defaultBlockMessage()
  configForm.email_on_hit = config.email_on_hit ?? true
  configForm.auto_ban_enabled = config.auto_ban_enabled ?? true
  configForm.cyber_policy_exclude_from_ban_count = config.cyber_policy_exclude_from_ban_count ?? false
  configForm.ban_threshold = config.ban_threshold || 10
  configForm.violation_window_hours = config.violation_window_hours || 720
  configForm.hit_retention_days = config.hit_retention_days || 180
  configForm.non_hit_retention_days = Math.min(Math.max(config.non_hit_retention_days || 3, 1), 3)
  configForm.pre_hash_check_enabled = config.pre_hash_check_enabled ?? false
  configForm.thresholds = riskThresholdsFromConfig(config.thresholds)
  configForm.blocked_keywords_text = Array.isArray(config.blocked_keywords) ? config.blocked_keywords.join('\n') : ''
  configForm.keyword_blocking_mode = normalizeKeywordBlockingMode(config.keyword_blocking_mode)
  const modelFilter = normalizeModelFilter(config.model_filter)
  configForm.model_filter_type = modelFilter.type
  configForm.model_filter_models = modelFilter.models
  engineDrafts.value = {
    openai: engineDraftFromConfig(config.engine_configs?.openai ?? (savedEngine.value === 'openai' ? config : undefined), 'openai'),
    typesafe: engineDraftFromConfig(config.engine_configs?.typesafe ?? (savedEngine.value === 'typesafe' ? config : undefined), 'typesafe'),
  }
  const { pendingDeletes, ...fields } = structuredClone(toRaw(engineDrafts.value[configForm.engine]!))
  Object.assign(configForm, fields)
  pendingDeleteApiKeyHashes.value = [...pendingDeletes]
}

/** The runtime's key states for the engine in the form (the status read carries them fresher than the config). */
function mergeRuntimeKeyStatuses() {
  const runtimeStatus = status.value ? toRaw(status.value) : null
  if (runtimeStatus && (runtimeStatus.engine ?? 'openai') === configForm.engine && Array.isArray(runtimeStatus.api_key_statuses)) {
    configForm.api_key_statuses = [...runtimeStatus.api_key_statuses]
    prunePendingDeleteAPIKeyHashes()
  }
}
/** The form, the engine drafts and the keys marked for deletion, all back to the configuration as last read. */
function resetDraftFromBase() {
  if (!configBase.value) return
  applyConfig(plainCopy(configBase.value))
  mergeRuntimeKeyStatuses()
}
async function loadConfig() {
  configLoad.value = 'loading'
  try {
    const config = await adminAPI.riskControl.getConfig()
    configBase.value = plainCopy(config)
    applyConfig(config)
    configError.value = ''
    configLoad.value = 'ok'
  } catch (err: unknown) {
    configBase.value = null
    configError.value = extractApiErrorMessage(err, t('admin.riskControl.loadFailed'))
    configLoad.value = 'error'
  }
}
async function retryConfig() {
  await loadConfig()
  mergeRuntimeKeyStatuses()
}

async function loadAll() {
  loading.value = true
  try {
    // The configuration's read is its own: a failure there leaves no form to save, and the other reads still land.
    const [, groupItems, runtimeStatus, proxyItems] = await Promise.allSettled([
      loadConfig(),
      adminAPI.groups.getAll(),
      adminAPI.riskControl.getStatus(),
      // 代理列表加载失败不阻塞风控页面（仅影响下拉可选项）
      adminAPI.proxies.getAll().catch(() => [] as Proxy[]),
    ])
    if (groupItems.status === 'fulfilled') groups.value = groupItems.value
    if (runtimeStatus.status === 'fulfilled') status.value = runtimeStatus.value
    if (proxyItems.status === 'fulfilled') proxies.value = proxyItems.value
    mergeRuntimeKeyStatuses()
    const failed = [groupItems, runtimeStatus].find((result) => result.status === 'rejected') as PromiseRejectedResult | undefined
    if (failed) appStore.showError(extractApiErrorMessage(failed.reason, t('admin.riskControl.loadFailed')))
    await loadLogs()
  } finally {
    loading.value = false
  }
}

/** When the status last arrived: the bar's "updated at". */
const statusAt = ref<Date | null>(null)
const statusStamp = computed(() => (statusAt.value ? stampTime(statusAt.value) : null))
/** Review is running: the switch on, enabled and not off. */
const runtimeOn = computed(() => !!status.value?.risk_control_enabled && configForm.enabled && configForm.mode !== 'off')

/** Batch 3: colour only where a number means trouble (blocked, errors), never per metric. */
function metricTone(key: string): string {
  if (key === 'blocked' && (status.value?.pre_block_blocked ?? 0) > 0) return 'rc-err'
  if (key === 'errors' && (status.value?.pre_block_errors ?? 0) > 0) return 'rc-warnv'
  return ''
}
function keyTone(value: ContentModerationAPIKeyStatus['status']): StatusDotTone {
  return value === 'ok' ? 'ok' : value === 'error' ? 'back' : value === 'frozen' ? 'error' : 'off'
}
/** A record's result as a dot: blocked red, an error amber, a hit amber, a pass green. */
function resultTone(row: ContentModerationLog): StatusDotTone {
  if (row.action === 'block' || row.action === 'keyword_block' || row.action === 'cyber_policy') return 'error'
  if (row.action === 'error' || row.error) return 'back'
  if (row.flagged) return 'back'
  return 'ok'
}

async function loadStatus(silent = true) {
  statusLoading.value = true
  try {
    const runtimeStatus = await adminAPI.riskControl.getStatus()
    status.value = runtimeStatus
    statusAt.value = new Date()
    if ((runtimeStatus.engine ?? 'openai') === configForm.engine && Array.isArray(runtimeStatus.api_key_statuses)) {
      configForm.api_key_statuses = [...runtimeStatus.api_key_statuses]
      prunePendingDeleteAPIKeyHashes()
    }
  } catch (err: unknown) {
    if (!silent) {
      appStore.showError(extractApiErrorMessage(err, t('admin.riskControl.statusFailed')))
    }
  } finally {
    statusLoading.value = false
  }
}

async function saveConfig() {
  if (!configBase.value || saving.value) return
  saving.value = true
  try {
    issues.clear()
    // The backend refuses a status outside 400-599: said on the field before the request.
    const blockStatus = Number(configForm.block_status) || 403
    if (blockStatus < 400 || blockStatus > 599) {
      await failOn('response', 'block_status', t('admin.promptDesk.between', { min: 400, max: 599 }))
      return
    }
    const modelFilterPayload = buildModelFilterPayload()
    if (modelFilterPayload.type !== 'all' && modelFilterPayload.models.length === 0) {
      await failOn('scope', 'model_filter_models', t('admin.riskControl.modelFilterModelsRequired'))
      return
    }
    const payload: UpdateContentModerationConfig = {
      engine: configForm.engine,
      enabled: configForm.enabled,
      mode: configForm.mode,
      base_url: configForm.base_url,
      model: configForm.model,
      // 后端语义：0 清除代理（直连），>0 指定代理
      proxy_id: configForm.proxy_id ?? 0,
      timeout_ms: Number(configForm.timeout_ms) || 3000,
      retry_count: Number(configForm.retry_count) || 0,
      sample_rate: Number(configForm.sample_rate) || 0,
      all_groups: configForm.all_groups,
      group_ids: configForm.all_groups ? [] : [...configForm.group_ids],
      record_non_hits: configForm.record_non_hits,
      clear_api_key: configForm.clear_api_key,
      worker_count: Number(configForm.worker_count) || 4,
      queue_size: Number(configForm.queue_size) || 32768,
      block_status: Number(configForm.block_status) || 403,
      block_message: configForm.block_message || defaultBlockMessage(),
      email_on_hit: configForm.email_on_hit,
      auto_ban_enabled: configForm.auto_ban_enabled,
      cyber_policy_exclude_from_ban_count: configForm.cyber_policy_exclude_from_ban_count,
      ban_threshold: Number(configForm.ban_threshold) || 10,
      violation_window_hours: Number(configForm.violation_window_hours) || 720,
      hit_retention_days: Number(configForm.hit_retention_days) || 180,
      non_hit_retention_days: Math.min(Math.max(Number(configForm.non_hit_retention_days) || 3, 1), 3),
      pre_hash_check_enabled: configForm.pre_hash_check_enabled,
      thresholds: buildRiskThresholdPayload(),
      blocked_keywords: blockedKeywordList.value,
      keyword_blocking_mode: configForm.keyword_blocking_mode,
      model_filter: modelFilterPayload,
    }
    const keys = parseApiKeys(configForm.api_keys_text)
    if (!payload.clear_api_key && configForm.api_keys_mode === 'replace' && keys.length === 0) {
      await failOn('basic', 'api_keys_text', t('admin.riskControl.apiKeysReplaceNoInput'))
      return
    }
    if (keys.length > 0) {
      payload.api_keys = keys
      payload.api_keys_mode = configForm.api_keys_mode
      payload.clear_api_key = false
    }
    if (!payload.clear_api_key && configForm.api_keys_mode !== 'replace' && pendingDeleteApiKeyHashes.value.length > 0) {
      payload.delete_api_key_hashes = [...pendingDeleteApiKeyHashes.value]
    }

    engineDrafts.value[configForm.engine] = captureEngineDraft()
    payload.engine_configs = Object.fromEntries(Object.entries(engineDrafts.value).map(([engine, draft]) => [engine, engineDraftPayload(draft)]))
    if (!superOnly.value) {
      // 普通管理员：不提交密钥和引擎连接字段，后端保留原值
      for (const field of ['api_keys', 'api_keys_mode', 'delete_api_key_hashes', 'clear_api_key', 'engine_configs', 'base_url', 'model', 'proxy_id'] as const) {
        delete payload[field]
      }
    }
    const updated = await adminAPI.riskControl.updateConfig(payload)
    configBase.value = plainCopy(updated)
    applyConfig(updated)
    settingsOpen.value = false
    appStore.showSuccess(t('admin.riskControl.saved'))
    await Promise.all([loadStatus(true), loadLogs()])
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('admin.riskControl.saveFailed')))
  } finally {
    saving.value = false
  }
}

// Only the latest records query writes the rows, the paging, the error and the loading state.
let logsSeq = 0
async function loadLogs() {
  const mine = ++logsSeq
  logsLoading.value = true
  try {
    const params = {
      page: pagination.page,
      page_size: Math.min(pagination.page_size, LOG_PAGE_SIZE_MAX),
      result: filters.result || undefined,
      group_id: filters.group_id || undefined,
      endpoint: filters.endpoint || undefined,
      search: filters.search.trim() || undefined,
      from: normalizeDateTimeLocal(filters.from),
      to: normalizeDateTimeLocal(filters.to),
    }
    const result = await adminAPI.riskControl.listLogs(params)
    if (mine !== logsSeq) return
    logs.value = result.items
    pagination.total = result.total
    pagination.page = result.page
    // The size the records came back with: the range and the paging count it, not the size asked for (a server cap
    // would leave the last records out of reach). The pager offers it among its choices (P3-03).
    if (result.page_size > 0) pagination.page_size = result.page_size
    pagination.pages = result.pages
  } catch (err: unknown) {
    if (mine !== logsSeq) return
    appStore.showError(extractApiErrorMessage(err, t('admin.riskControl.logsFailed')))
  } finally {
    if (mine === logsSeq) logsLoading.value = false
  }
}

function canUnbanRow(row: ContentModerationLog): boolean {
  return Boolean(row.auto_banned && row.user_id && row.user_status === 'disabled')
}

/** The ban, as the input detail tells it: none, in force, or lifted since. */
function banText(row: ContentModerationLog): string {
  if (!row.auto_banned) return t('admin.riskControl.notBanned')
  const banned = t('admin.riskControl.autoBanned')
  return row.user_status === 'active' ? `${banned} · ${t('admin.riskControl.unbannedSince')}` : banned
}

function openInputDetail(row: ContentModerationLog) {
  inputDetailRow.value = row
}

function closeInputDetail() {
  inputDetailRow.value = null
}

async function unbanUser(row: ContentModerationLog) {
  if (!row.user_id || unbanningUserID.value !== null) return
  unbanningUserID.value = row.user_id
  try {
    const result = await adminAPI.riskControl.unbanUser(row.user_id)
    logs.value = logs.value.map((item) => {
      if (item.user_id !== row.user_id) return item
      return { ...item, user_status: result.status }
    })
    if (inputDetailRow.value?.user_id === row.user_id) inputDetailRow.value = { ...inputDetailRow.value, user_status: result.status }
    appStore.showSuccess(t('admin.riskControl.unbanSuccess'))
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('admin.riskControl.unbanFailed')))
  } finally {
    unbanningUserID.value = null
  }
}

async function deleteFlaggedHash() {
  if (!isFlaggedHashInputValid.value || hashActionLoading.value) return
  hashActionLoading.value = true
  try {
    const result = await adminAPI.riskControl.deleteFlaggedHash(flaggedHashInput.value)
    flaggedHashInput.value = ''
    await loadStatus(true)
    appStore.showSuccess(result.deleted ? t('admin.riskControl.flaggedHashDeleted') : t('admin.riskControl.flaggedHashNotFound'))
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('admin.riskControl.flaggedHashDeleteFailed')))
  } finally {
    hashActionLoading.value = false
  }
}

async function clearFlaggedHashes() {
  if (hashActionLoading.value) return
  const confirmed = window.confirm(t('admin.riskControl.clearFlaggedHashesConfirm'))
  if (!confirmed) return
  hashActionLoading.value = true
  try {
    const result = await adminAPI.riskControl.clearFlaggedHashes()
    await loadStatus(true)
    appStore.showSuccess(t('admin.riskControl.flaggedHashesCleared', { count: result.deleted }))
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('admin.riskControl.flaggedHashesClearFailed')))
  } finally {
    hashActionLoading.value = false
  }
}

/** Every opening starts from the configuration as last read: nothing a cancelled session changed carries over. */
function openSettings() {
  issues.clear()
  resetDraftFromBase()
  activeSettingsTab.value = 'basic'
  settingsOpen.value = true
}
/** Cancel, the close button and Esc all discard the session's edits (the form, the engine drafts, the keys marked). */
function closeSettings() {
  if (saving.value) return
  settingsOpen.value = false
  issues.clear()
  resetDraftFromBase()
}

/* In-place validation (batch 3 page guide §4): a failed check opens the field's tab and tells it under the field. */
const settingsFormRef = ref<HTMLElement | null>(null)
const issues = useFormIssues({ root: () => settingsFormRef.value, fallback: (message) => appStore.showError(message) })
async function failOn(tab: SettingsTab, field: string, message: string): Promise<false> {
  activeSettingsTab.value = tab
  await nextTick()
  return issues.fail(field, message)
}

/* ---- The records as the list page type (batch 3G) ---- */
const { phone, desktop } = useTableViewport()
const tableAreaRef = ref<HTMLElement | null>(null)
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => tableRef.value?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(shownRecordColumns.value) })
const backToList = () => paper.scrollToList(() => tableRef.value?.scrollToTop?.())

// The full desktop set fits in a 1500px table area. Saved choices take precedence.
const RECORD_ALL = 1500
const recordsArea = ref(0)
useResizeObserver(tableAreaRef, (entries) => {
  const width = entries[0]?.contentRect.width ?? 0
  if (width > 0) recordsArea.value = width
})
const recordDefaultHidden = computed<string[]>(() => {
  const width = recordsArea.value
  return width && width < RECORD_ALL ? ['user_id', 'provider', 'keyword', 'queue'] : ['keyword', 'queue']
})
const allRecordColumns = computed<Column[]>(() => [
  { key: 'created_at', label: t('admin.riskControl.table.time') },
  { key: 'user', label: t('admin.riskControl.table.user'), wrap: 118 },
  { key: 'user_id', label: t('admin.riskControl.table.uid') },
  { key: 'group', label: t('admin.riskControl.table.group'), wrap: 85 },
  { key: 'api_key', label: t('admin.riskControl.table.apiKey'), wrap: 192 },
  { key: 'endpoint', label: t('admin.riskControl.table.endpoint'), wrap: 140 },
  { key: 'provider', label: t('admin.riskControl.table.provider') },
  { key: 'model', label: t('admin.riskControl.table.model'), wrap: 88 },
  { key: 'result', label: t('admin.riskControl.table.result') },
  { key: 'highest', label: t('admin.riskControl.table.highest'), align: 'right' },
  { key: 'keyword', label: t('admin.riskControl.table.keyword'), wrap: 160 },
  { key: 'action', label: t('admin.riskControl.table.actionMeta') },
  { key: 'latency', label: t('admin.riskControl.table.latency'), align: 'right' },
  { key: 'queue', label: t('admin.riskControl.table.queue'), align: 'right' },
  { key: 'actions', label: t('admin.riskControl.inputDetailTitle') },
])
/** The time and the eye always show; every other column can be hidden in the column settings. */
const PINNED_RECORD_COLUMNS = new Set(['created_at', 'actions'])
const recordToggleColumns = computed(() => allRecordColumns.value.filter((column) => !PINNED_RECORD_COLUMNS.has(column.key)))
const recordColumns = useColumnVisibility({
  keys: computed(() => recordToggleColumns.value.map((column) => column.key)),
  wide: {
    storageKey: 'risk-records-hidden-columns',
    defaultHidden: () => recordDefaultHidden.value,
  },
  narrow: { storageKey: 'risk-records-hidden-columns-narrow', defaultHidden: ['user_id', 'provider', 'keyword', 'queue'] },
})
const shownRecordColumns = computed(() => allRecordColumns.value.filter((column) => PINNED_RECORD_COLUMNS.has(column.key) || recordColumns.isVisible(column.key)))
/** The list writes this year's time without its year (formatListDateTime): the time on the first line, the day under it. */
const timeOf = (value: string) => formatListDateTime(value).split(' ').pop() ?? ''
const dayOf = (value: string) => formatListDateTime(value).split(' ').slice(0, -1).join(' ')
/** The record the input detail shows stays marked. */
const recordRowClass = (row: ContentModerationLog) => (inputDetailRow.value?.id === row.id ? 'is-active' : '')
const resultSegments = computed(() => resultOptions.value.map((option) => ({ value: String(option.value), label: option.value ? option.label : t('common.all') })))
const recordRange = computed(() => ({
  from: pagination.total ? (pagination.page - 1) * pagination.page_size + 1 : 0,
  to: Math.min(pagination.page * pagination.page_size, pagination.total),
  total: pagination.total,
}))
const shortWhen = (value: string) => value.replace(/^\d{4}-/, '').replace('T', ' ')
const optionLabel = (options: SelectOption[], value: unknown) => options.find((option) => option.value === value)?.label ?? String(value)
/** The chosen filters as chips (the bar from 768px, the phone's tags): every filter but the search. */
const recordChips = computed<BarChip[]>(() => {
  const chips: BarChip[] = []
  if (filters.result) chips.push({ key: 'result', label: t('admin.riskControl.table.result'), value: optionLabel(resultOptions.value, filters.result) })
  if (filters.group_id) chips.push({ key: 'group_id', label: t('admin.riskControl.table.group'), value: optionLabel(groupFilterOptions.value, filters.group_id) })
  if (filters.endpoint) chips.push({ key: 'endpoint', label: t('admin.riskControl.table.endpoint'), value: filters.endpoint })
  if (filters.from || filters.to) chips.push({ key: 'window', label: t('admin.auditDesk.rangeChip'), value: `${filters.from ? shortWhen(filters.from) : '…'} – ${filters.to ? shortWhen(filters.to) : '…'}` })
  return chips
})
function setRecordFilter(key: 'result' | 'group_id' | 'endpoint', value: unknown) {
  const next = key === 'group_id' ? Number(value) || 0 : String(value ?? '')
  if (filters[key] === next) return
  ;(filters as Record<typeof key, string | number>)[key] = next
  reloadLogsFromFirstPage()
}
function setRecordWhen(key: 'from' | 'to', event: Event) {
  const next = (event.target as HTMLInputElement).value
  if (filters[key] === next) return
  filters[key] = next
  reloadLogsFromFirstPage()
}
let recordSearchTimer: ReturnType<typeof setTimeout> | undefined
function onRecordSearch(value: string) {
  filters.search = value
  clearTimeout(recordSearchTimer)
  recordSearchTimer = setTimeout(reloadLogsFromFirstPage, 300)
}
function clearRecordWindow() {
  filters.from = ''
  filters.to = ''
  reloadLogsFromFirstPage()
}
function removeRecordChip(key: string) {
  if (key === 'window') return clearRecordWindow()
  if (key === 'group_id') filters.group_id = 0
  else if (key === 'result' || key === 'endpoint') filters[key] = ''
  reloadLogsFromFirstPage()
}
function clearRecordFilters() {
  Object.assign(filters, { result: '', group_id: 0, endpoint: '', search: '', from: '', to: '' })
  reloadLogsFromFirstPage()
}

function reloadLogsFromFirstPage() {
  clearTimeout(recordSearchTimer)
  pagination.page = 1
  backToList()
  void loadLogs()
}

function onPageChange(page: number) {
  pagination.page = page
  backToList()
  void loadLogs()
}

function onPageSizeChange(pageSize: number) {
  pagination.page = 1
  pagination.page_size = pageSize
  backToList()
  void loadLogs()
}

function toggleClearApiKey() {
  configForm.clear_api_key = !configForm.clear_api_key
  if (configForm.clear_api_key) {
    configForm.api_keys_text = ''
    configForm.api_keys_mode = 'append'
    testedApiKeyStatuses.value = []
    pendingDeleteApiKeyHashes.value = []
  }
}

function setAPIKeysMode(mode: APIKeysWriteMode) {
  configForm.api_keys_mode = mode
  if (mode === 'replace') {
    pendingDeleteApiKeyHashes.value = []
  }
}

function setModelFilterType(type: ContentModerationModelFilterType) {
  configForm.model_filter_type = type
  if (type === 'all') {
    configForm.model_filter_models = []
  }
}

async function testApiKeys(useInputKeys: boolean) {
  const keys = useInputKeys ? parseApiKeys(configForm.api_keys_text) : []
  if (useInputKeys && keys.length === 0) {
    appStore.showError(t('admin.riskControl.apiKeyTestNoInput'))
    return
  }
  apiKeyTesting.value = true
  try {
    const result = await adminAPI.riskControl.testAPIKeys({
      engine: configForm.engine,
      thresholds: buildRiskThresholdPayload(),
      api_keys: keys,
      base_url: configForm.base_url,
      model: configForm.model,
      timeout_ms: Number(configForm.timeout_ms) || 3000,
      // 与保存语义一致：0 强制直连，>0 指定代理，确保测试与实际审计走同一条链路
      proxy_id: configForm.proxy_id ?? 0,
      prompt: moderationTestPrompt.value,
      images: moderationTestImages.value,
    })
    moderationTestResult.value = result.audit_result ?? null
    if (useInputKeys) {
      testedApiKeyStatuses.value = result.items.map((item) => ({ ...item, configured: false }))
    } else {
      mergeConfiguredAPIKeyStatuses(result.items)
      testedApiKeyStatuses.value = []
      await loadStatus(true)
    }
    if (result.items.length === 0 || result.items.some(item => item.status === 'error' || item.status === 'frozen')) {
      appStore.showError(t('admin.riskControl.apiKeyTestFailed'))
    } else {
      appStore.showSuccess(t('admin.riskControl.apiKeyTestDone', { count: result.items.length }))
    }
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('admin.riskControl.apiKeyTestFailed')))
  } finally {
    apiKeyTesting.value = false
  }
}

function mergeConfiguredAPIKeyStatuses(items: ContentModerationAPIKeyStatus[]) {
  if (!hasModerationAuditInput.value || configForm.api_key_statuses.length === 0) {
    configForm.api_key_statuses = items
    return
  }
  const updates = new Map(items.map((item) => [item.key_hash, item]))
  configForm.api_key_statuses = configForm.api_key_statuses.map((item) => updates.get(item.key_hash) ?? item)
}

function toggleDeleteStoredApiKey(row: ContentModerationAPIKeyStatus) {
  if (!row.configured || !row.key_hash) return
  const index = pendingDeleteApiKeyHashes.value.indexOf(row.key_hash)
  if (index >= 0) {
    pendingDeleteApiKeyHashes.value.splice(index, 1)
    return
  }
  pendingDeleteApiKeyHashes.value.push(row.key_hash)
}

function isStoredApiKeyPendingDelete(row: ContentModerationAPIKeyStatus): boolean {
  return row.configured && row.key_hash !== '' && pendingDeleteApiKeyHashes.value.includes(row.key_hash)
}

function prunePendingDeleteAPIKeyHashes() {
  const currentHashes = new Set(savedApiKeyRows.value.map((row) => row.key_hash).filter(Boolean))
  pendingDeleteApiKeyHashes.value = pendingDeleteApiKeyHashes.value.filter((hash) => currentHashes.has(hash))
}

function clearModerationTestInput() {
  moderationTestPrompt.value = ''
  moderationTestImages.value = []
  moderationTestResult.value = null
}

function removeModerationTestImage(index: number) {
  moderationTestImages.value.splice(index, 1)
}

async function handleModerationImageUpload(event: Event) {
  const input = event.target as HTMLInputElement
  await addModerationTestFiles(input.files)
  input.value = ''
}

async function handleModerationImageDrop(event: DragEvent) {
  await addModerationTestFiles(event.dataTransfer?.files ?? null)
}

async function handleModerationImagePaste(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'))
  if (files.length === 0) return
  event.preventDefault()
  await addModerationTestFiles(files)
}

async function addModerationTestFiles(files: FileList | File[] | null) {
  if (!files) return
  const items = Array.from(files).filter((file) => file.type.startsWith('image/'))
  for (const file of items) {
    if (moderationTestImages.value.length >= maxModerationTestImages) {
      appStore.showError(t('admin.riskControl.auditTestImageLimit', { count: maxModerationTestImages }))
      return
    }
    if (file.size > maxModerationTestImageSize) {
      appStore.showError(t('admin.riskControl.auditTestImageTooLarge'))
      continue
    }
    try {
      moderationTestImages.value.push(await fileToDataURL(file))
    } catch {
      appStore.showError(t('admin.riskControl.auditTestImageReadFailed'))
    }
  }
}

function fileToDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function toggleGroup(groupID: number) {
  const index = configForm.group_ids.indexOf(groupID)
  if (index >= 0) {
    configForm.group_ids.splice(index, 1)
  } else {
    configForm.group_ids.push(groupID)
  }
}

function isGroupSelected(groupID: number): boolean {
  return configForm.group_ids.includes(groupID)
}

function modeLabel(mode: ModerationMode): string {
  const found = modeOptions.value.find((option) => option.value === mode)
  return found?.label ?? mode
}

function modeDescription(mode: ModerationMode): string {
  const descriptions: Record<ModerationMode, string> = {
    pre_block: t('admin.riskControl.modePreBlockDesc'),
    observe: t('admin.riskControl.modeObserveDesc'),
    off: t('admin.riskControl.modeOffDesc'),
  }
  return descriptions[mode] ?? ''
}

function resultLabel(row: ContentModerationLog): string {
  if (row.action === 'cyber_policy') return t('admin.riskControl.action.cyberPolicy')
  if (row.action === 'keyword_block') return t('admin.riskControl.action.keywordBlock')
  if (row.action === 'block') return t('admin.riskControl.action.block')
  if (row.action === 'error' || row.error) return t('admin.riskControl.action.error')
  if (row.flagged) return t('admin.riskControl.result.hit')
  return t('admin.riskControl.result.pass')
}

function percent(value: number): string {
  if (!Number.isFinite(value)) return '-'
  return `${(value * 100).toFixed(1)}%`
}

/** The record's highest score at or over the threshold its category had when it was judged. */
function overThreshold(row: ContentModerationLog): boolean {
  const threshold = row.threshold_snapshot?.[row.highest_category]
  return typeof threshold === 'number' && Number.isFinite(row.highest_score) && row.highest_score >= threshold
}

function percentWidth(value: number): string {
  if (!Number.isFinite(value)) return '0%'
  return `${Math.min(100, Math.max(0, value * 100)).toFixed(1)}%`
}

function latencyText(value: number | null): string {
  if (value === null || value === undefined) return '-'
  return `${value} ms`
}

function apiKeyRowKey(row: ContentModerationAPIKeyStatus, index: number): string {
  return `${row.configured ? 'saved' : 'test'}-${row.key_hash || index}`
}

function apiKeyStatusLabel(statusValue: ContentModerationAPIKeyStatus['status']): string {
  const labels: Record<ContentModerationAPIKeyStatus['status'], string> = {
    ok: t('admin.riskControl.apiKeyStatusOk'),
    error: t('admin.riskControl.apiKeyStatusError'),
    frozen: t('admin.riskControl.apiKeyStatusFrozen'),
    unknown: t('admin.riskControl.apiKeyStatusUnknown'),
  }
  return labels[statusValue] ?? labels.unknown
}

function parseApiKeys(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter((item, index, arr) => item && arr.indexOf(item) === index)
}

function normalizeKeywordBlockingMode(value: unknown): KeywordBlockingMode {
  if (value === 'keyword_only' || value === 'api_only' || value === 'keyword_and_api') {
    return value
  }
  return 'keyword_and_api'
}

function normalizeModelFilter(value: unknown): ContentModerationModelFilter {
  if (!value || typeof value !== 'object') {
    return { type: 'all', models: [] }
  }
  const raw = value as Partial<ContentModerationModelFilter>
  const type = normalizeModelFilterType(raw.type)
  const models = type === 'all' ? [] : normalizeModelNames(raw.models)
  return { type, models }
}

function normalizeModelFilterType(value: unknown): ContentModerationModelFilterType {
  if (value === 'include' || value === 'exclude' || value === 'all') {
    return value
  }
  return 'all'
}

function normalizeModelNames(models: unknown): string[] {
  if (!Array.isArray(models)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of models) {
    const model = String(item ?? '').trim()
    if (!model) continue
    const key = model.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(model)
  }
  return out
}

function buildModelFilterPayload(): ContentModerationModelFilter {
  const type = normalizeModelFilterType(configForm.model_filter_type)
  if (type === 'all') {
    return { type: 'all', models: [] }
  }
  return {
    type,
    models: normalizeModelNames(configForm.model_filter_models),
  }
}

function riskThresholdsFromConfig(thresholds: Record<string, number> | null | undefined): Record<string, number> {
  const out: Record<string, number> = { ...riskThresholdDefaults }
  for (const category of riskThresholdCategories) {
    const value = thresholds?.[category]
    if (Number.isFinite(value)) {
      out[category] = clampPercent(Number(value) * 100)
    }
  }
  return out
}

function buildRiskThresholdPayload(): Record<string, number> {
  const payload: Record<string, number> = {}
  for (const category of riskThresholdCategories) {
    payload[category] = Number((clampPercent(configForm.thresholds[category]) / 100).toFixed(4))
  }
  return payload
}

function resetRiskThresholds() {
  configForm.thresholds = { ...riskThresholdDefaults }
}

function clampPercent(value: unknown): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) {
    return 0
  }
  return Math.min(100, Math.max(0, numeric))
}

function formatThresholdPercent(value: number): string {
  return `${clampPercent(value).toFixed(1)}%`
}

function parseBlockedKeywords(value: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const line of value.split(/\r?\n/)) {
    const kw = line.trim()
    if (!kw) continue
    const key = kw.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(kw)
  }
  return out
}

function violationCountText(row: ContentModerationLog): string {
  if (!row.flagged) return '-'
  if (row.violation_count === 0) return t('admin.riskControl.violationNotCounted')
  return t('admin.riskControl.violationCount', { count: row.violation_count || 1 })
}

/**
 * The record's disposition on one line (round 18, owner): the count, then the furthest step taken — the ban, else the
 * e-mail (sent or not); a record that hit nothing has none ("-"). Each part is its own field in the input detail.
 */
function dispositionText(row: ContentModerationLog): string {
  if (!row.flagged && !row.auto_banned && !row.email_sent) return '-'
  const parts = [row.flagged && row.violation_count === 0 ? t('admin.riskControl.violationNotCountedShort') : violationCountText(row)]
  if (row.auto_banned) parts.push(t('admin.riskControl.autoBanned'))
  else parts.push(row.email_sent ? t('admin.riskControl.emailSent') : t('admin.riskControl.emailNotSent'))
  return parts.filter((part) => part && part !== '-').join(' · ') || '-'
}

function normalizeDateTimeLocal(value: string): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toISOString()
}

function formatDateTime(value: string): string {
  return formatDateTimeValue(value) || '-'
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value)
}

onMounted(() => {
  void loadAll()
  statusTimer = window.setInterval(() => {
    if (document.hidden) return
    void loadStatus(true)
  }, 15000)
})

onUnmounted(() => {
  clearTimeout(recordSearchTimer)
  if (statusTimer !== null) {
    window.clearInterval(statusTimer)
    statusTimer = null
  }
})
</script>

<style scoped>
/* Risk control (batch 3): papers like the ops page's — an overview band, the runtime blocks, the records as a list on
   paper. Square structure, hairlines, colour only for state. */
.rc {
  display: grid;
  /* One column no wider than the page: the records table scrolls inside its paper (.rc-scroll), never the page. Two
     tasks, two papers: the runtime sheet, then the records, a task's gap (20px) apart. */
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
}
.rc > .paper + .paper {
  margin-top: 0;
}
/* The runtime sheet (review 11, P3-02): the band, the engine line, then the mode's runtime as a section under a 1px
   hairline that fades out at both ends. */
.rc-sec {
  position: relative;
}
.rc-sec::before {
  content: '';
  position: absolute;
  top: 0;
  right: 20px;
  left: 20px;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--line-strong) 12%, var(--line-strong) 88%, transparent);
  pointer-events: none;
}
.rc-cfgerr {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  margin: 0;
}
.rc-loading {
  padding: 64px 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
  text-align: center;
}
.rc-band {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
}
.rc-band__cell {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
  padding: 16px 20px 14px;
  border-right: 1px solid var(--line);
}
.rc-band__cell:last-child {
  border-right: 0;
}
.rc-band__k {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.rc-band__v[data-tone='ok'] {
  color: var(--ok-ink);
}
.rc-band__v[data-tone='warn'] {
  color: var(--warn-ink);
}
.rc-band__v {
  color: var(--ink-1);
  font-size: 22px;
  font-weight: var(--fw-medium);
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.rc-band__s {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.rc-band__meta {
  min-width: 0;
  color: var(--ink-3);
  overflow-wrap: anywhere;
}
.rc-engine {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  padding: 10px 20px;
  border-top: 1px solid var(--line);
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.rc-warn {
  color: var(--warn-ink);
}
.rc-split {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
}
.rc-split > .rc-block + .rc-block {
  border-left: 1px solid var(--line);
}
/* No key load yet: the counters take the row (six across from 1024px) and the load is one line under them. */
.rc-split--keyless {
  grid-template-columns: minmax(0, 1fr);
}
.rc-split--keyless > .rc-block + .rc-block {
  border-left: 0;
}
@media (min-width: 1024px) {
  .rc-split--keyless .rc-nums {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
.rc-block--line {
  position: relative;
  padding-top: 8px;
  padding-bottom: 10px;
}
.rc-block--line::before {
  content: '';
  position: absolute;
  top: 0;
  right: 20px;
  left: 20px;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--line) 12%, var(--line) 88%, transparent);
}
.rc-block--line .rc-head {
  margin-bottom: 0;
}
.rc-empty--inline {
  padding: 0;
}
.rc-block {
  min-width: 0;
  padding: 16px 20px 18px;
}
.rc-head {
  display: flex;
  min-height: 32px;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  margin-bottom: 10px;
}
.rc-h {
  margin: 0;
  color: var(--ink-1);
  font-size: 15px;
  font-weight: var(--fw-strong);
}
.rc-head__read {
  margin-left: auto;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.rc-tag {
  margin-left: auto;
}
/* Round 11 D1: the counters stand open on the sheet, a label over its figure, spaced like the band above them; the
   grid of boxed cells drew a table's lines around six numbers inside a sheet that is already one frame. */
.rc-nums {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px 24px;
  margin: 0;
}
.rc-nums--2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-top: 14px;
}
.rc-nums__cell {
  min-width: 0;
}
.rc-nums__cell dt {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0 0 4px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.rc-nums__cell dd {
  margin: 0;
  color: var(--ink-1);
  font-size: 22px;
  font-weight: var(--fw-medium);
  line-height: 1.3;
}
.rc-err {
  color: var(--err-ink) !important;
}
.rc-warnv {
  color: var(--warn-ink) !important;
}
.rc-keys {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rc-key {
  display: grid;
  grid-template-columns: minmax(max-content, 1fr) auto auto;
  align-items: center;
  gap: 4px 16px;
  padding: 10px 0;
  border-top: 1px solid var(--line);
}
.rc-key__id {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}
.rc-key__n {
  color: var(--ink-3);
}
.rc-key__nums {
  display: grid;
  grid-template-columns: repeat(4, auto);
  gap: 0 18px;
  margin: 0;
  text-align: right;
}
.rc-key__nums dt {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.rc-key__nums dd {
  margin: 0;
  color: var(--ink-1);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
}
.rc-key__sum {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.rc-bar {
  position: relative;
  display: block;
  height: 2px;
  grid-column: 1 / -1;
  background: var(--line);
}
.rc-bar__fill {
  position: absolute;
  inset: 0 auto 0 0;
  background: var(--ink-2);
}
.rc-empty {
  margin: 0;
  padding: 18px 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.rc-code {
  font-family: var(--tp-code, var(--font-mono));
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.rc-workers {
  display: grid;
  grid-template-columns: minmax(0, 360px) minmax(0, 1fr);
  gap: 24px;
}
.rc-queue,
.rc-pool__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
  margin-bottom: 8px;
}
.rc-queue__k {
  color: var(--ink-1);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
}
.rc-queue__n,
.rc-pool__meta {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.rc-queue__p {
  margin-left: auto;
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.rc-slots {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rc-slot {
  display: flex;
  height: 36px;
  align-items: center;
  justify-content: space-between;
  padding: 0 10px;
  box-shadow: inset 0 0 0 1px var(--line);
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.rc-slot.is-disabled {
  color: var(--ink-4);
}
.rc-scope {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  margin-bottom: 10px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.rc-scope__k {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.rc-scope__v {
  overflow-wrap: anywhere;
}
.rc-chip {
  padding: 1px 6px;
  box-shadow: inset 0 0 0 1px var(--line-strong);
  border-radius: var(--r-ctl);
  color: var(--ink-2);
  font-size: var(--fs-micro);
}
.rc-sel {
  width: 150px;
}
.rc-hit {
  color: var(--err-ink);
}
.rc-detail {
  display: grid;
  gap: 14px;
}
.rc-detail__ban {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}
.rc-detail__kv {
  --dkv-cols: 4;
}
.rc-detail__kv .rc-high { white-space: normal; }
.rc-detail__wide {
  grid-column: 1 / -1;
}
.rc-pre {
  margin: 0;
  max-height: 420px;
  overflow: auto;
  padding: 12px 14px;
  background: var(--surface-raised);
  box-shadow: inset 0 0 0 1px var(--line);
  color: var(--ink-1);
  font-family: var(--tp-code, var(--font-mono));
  font-size: var(--fs-small);
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.rc-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line);
}
.rc-tab {
  min-height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--ink-2);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
  cursor: pointer;
}
.rc-tab:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.rc-tab.is-on {
  background: var(--accent-soft);
  color: var(--accent-ink);
}
.rc-tab:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
/* ---- The records (batch 3G): the list page type's paper under the runtime papers. ---- */
.rc-list__head {
  margin: 0;
  padding: 14px 20px 10px;
  border-bottom: 1px solid var(--line);
}
.rc-list__head .rc-scope {
  margin: 0 0 0 auto;
}
@media (min-width: 768px) {
  .rc-list :deep(.ld-table table) {
    --dt-pad-x: 4px;
  }
}
.rc-record-code, .rc-high {
  font-size: var(--fs-micro);
}
/* Round 18: the highest category and its score on one line, a word's space apart. */
.rc-high {
  white-space: nowrap;
}
/* Round 18: the entry in the code face, breaking only where BreakText allows (after "/" and ":"). */
.rc-mono {
  font-family: var(--tp-code, var(--font-mono));
  font-size: var(--fs-small);
}
.rc-list__phone {
  padding: 10px 12px;
  border-bottom: 1px solid var(--line);
}
.rc-sheet__f {
  display: grid;
  gap: 6px;
}
.rc-sheet__k {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
/* ---- The settings dialog (batch 3G): the settings desk's sections and rows flattened into the dialog, as the ops
   settings — each section a block between hairlines, no paper of its own (the dialog is the material). ---- */
.rc-set {
  display: grid;
  gap: 4px;
}
/* Each tab keeps at least this height, so switching tabs does not make the dialog jump. */
.rc-set > [role='tabpanel'] {
  min-height: min(60vh, 600px);
}
.rc-set :deep(.set-row__label) {
  text-wrap: pretty;
}
.rc-set :deep(.set-sec) {
  --set-k-w: 216px;
  --set-pad-x: 0px;
  border: 0;
  background: transparent;
  box-shadow: none;
}
.rc-set :deep(.set-sec)::before,
.rc-set :deep(.set-sec)::after {
  display: none;
}
/* The paper's cells take the paper's fill (dark theme): in the dialog they lie on the dialog's own. */
.rc-set :deep(.set-sec > *) {
  background: transparent;
}
.rc-set :deep(.set-sec + .set-sec) {
  margin-top: 4px;
  border-top: 1px solid var(--line);
}
.rc-set__sel {
  max-width: 320px;
}
.rc-set__wide {
  max-width: 520px;
}
.rc-set__num {
  width: 160px;
}
.rc-set__area {
  max-width: 720px;
  min-height: 132px;
  resize: vertical;
}
.rc-set__area--short {
  min-height: 84px;
}
.rc-set__area--tall {
  min-height: 200px;
}
.rc-set__unit {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
/* The one sentence that reads the current choice (a mode, a write mode, a filter): kept in view, quiet. */
.rc-set__lead {
  max-width: 640px;
  margin: 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
  line-height: 1.5;
}
.rc-set__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin: 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.rc-set__meta.is-changed {
  color: var(--ink-1);
}
.rc-set__meta .ld-sep {
  margin: 0 -8px;
}
.rc-set__read {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.rc-set__note {
  margin: 0 0 10px;
}
.rc-set__value {
  color: var(--ink-1);
  font-size: var(--fs-ui);
}
.rc-set__inline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}
.rc-set__inline > .input {
  flex: 1 1 280px;
}
.rc-set__danger {
  color: var(--err-ink);
}
.rc-set__empty {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.rc-set__link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 0;
  border: 0;
  background: none;
  color: var(--accent-ink);
  font-size: var(--fs-small);
  cursor: pointer;
}
.rc-set__link:hover {
  text-decoration: underline;
}
.rc-set__link:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.rc-set__search {
  position: relative;
  display: block;
  max-width: 360px;
}
.rc-set__search .input {
  padding-left: 32px;
}
.rc-set__search-i {
  position: absolute;
  top: 50%;
  left: 10px;
  width: 15px;
  height: 15px;
  color: var(--ink-3);
  transform: translateY(-50%);
  pointer-events: none;
}
.rc-set__invalid {
  box-shadow: 0 0 0 1px var(--err);
}
.rc-check {
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--accent);
}
/* The groups: a bounded list in the control column, a hairline between groups. */
.rc-groups {
  max-width: 560px;
  max-height: 280px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  border: 1px solid var(--line);
  list-style: none;
}
.rc-groups > li + li {
  border-top: 1px solid var(--line);
}
.rc-groups__row {
  display: grid;
  min-height: 40px;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  cursor: pointer;
}
.rc-groups__row:hover {
  background: var(--surface-hover);
}
.rc-groups__name {
  color: var(--ink-1);
  font-size: var(--fs-ui);
  overflow-wrap: anywhere;
}
.rc-groups__meta {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.rc-groups__none {
  padding: 14px 12px;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
/* The keys' state: one line per key — the masked key and its kind, the state, the delete; its numbers under it. */
.rc-keylist {
  max-width: 720px;
  margin: 0;
  padding: 0;
  border-top: 1px solid var(--line);
  list-style: none;
}
.rc-keylist.is-open {
  max-height: 320px;
  overflow-y: auto;
}
.rc-keylist__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto 30px;
  align-items: center;
  gap: 4px 12px;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
}
.rc-keylist__cfg {
  grid-column: 2;
}
/* The last check's figures, each under its own name, in the same places on every row. */
.rc-keylist__facts {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: repeat(3, max-content) minmax(0, 1fr);
  gap: 0 16px;
  margin: 0;
}
.rc-keylist__facts > div {
  display: grid;
  min-width: 0;
  align-content: start;
  gap: 2px;
}
.rc-keylist__facts > div:not(:last-child) { text-align: right; }
.rc-keylist__facts dt {
  flex: none;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.rc-keylist__facts dd {
  margin: 0;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.rc-keylist__k {
  margin-right: 6px;
  color: var(--ink-3);
}
.rc-keylist__row.is-leaving .rc-keylist__mask {
  color: var(--ink-3);
  text-decoration: line-through;
}
.rc-keylist__mask {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.rc-keylist__state {
  font-size: var(--fs-small);
}
.rc-keylist__op {
  grid-column: 4;
}
.rc-keylist__err {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  white-space: normal;
  overflow-wrap: anywhere;
}
.rc-keylist__err {
  color: var(--warn-ink);
}
/* The test input: the prompt, then the images' line (add, its ⓘ, clear), then the thumbnails. */
.rc-test {
  display: grid;
  max-width: 720px;
  gap: 10px;
}
.rc-test__drop {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  padding: 10px 12px;
  border: 1px dashed var(--line-strong);
}
.rc-test__add {
  cursor: pointer;
}
.rc-test__hint {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.rc-test__clear {
  margin-left: auto;
}
.rc-test__imgs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rc-test__img {
  position: relative;
  width: 96px;
  height: 96px;
  border: 1px solid var(--line);
  background: var(--surface-recessed);
}
.rc-test__img img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.rc-test__rm {
  position: absolute;
  top: 4px;
  right: 4px;
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 0;
  border-radius: var(--r-round);
  background: var(--surface-base);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  color: var(--ink-1);
  cursor: pointer;
}
.rc-test__rm:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
/* The test's result: the verdict, the composite and each category as a thin bar against its threshold. */
.rc-res__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 16px;
  margin: 0;
  color: var(--ink-1);
  font-size: var(--fs-ui);
}
.rc-res__high {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.rc-res__bar {
  display: grid;
  max-width: 720px;
  grid-template-columns: minmax(96px, 200px) minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
}
.rc-res__bar .rc-bar {
  grid-column: auto;
}
.rc-res__k {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.rc-res__v {
  color: var(--ink-1);
  font-size: var(--fs-small);
}
.rc-res__scores {
  display: grid;
  max-height: 220px;
  gap: 6px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}
.rc-bar__fill.is-hit {
  background: var(--err);
}
@media (max-width: 1279px) {
  .rc-split,
  .rc-workers {
    grid-template-columns: minmax(0, 1fr);
  }
  .rc-split > .rc-block + .rc-block {
    border-top: 1px solid var(--line);
    border-left: 0;
  }
  /* The one-line key load draws its own fading hairline. */
  .rc-split--keyless > .rc-block + .rc-block {
    border-top: 0;
  }
}
@media (max-width: 767px) {
  .rc-band {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .rc-band__cell:nth-child(2n) {
    border-right: 0;
  }
  .rc-band__cell:not(:nth-last-child(-n + 2)) {
    border-bottom: 1px solid var(--line);
  }
  .rc-nums {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .rc-detail__kv {
    --dkv-cols: 2;
  }
  .rc-sel {
    width: 100%;
  }
  .rc-key {
    grid-template-columns: minmax(0, 1fr);
  }
  .rc-keylist__facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 12px;
  }
  .rc-key__nums {
    text-align: right;
  }
  /* A head's reading wraps under its title on a phone, from the left edge, not pushed to the right. */
  .rc-head__read {
    flex-basis: 100%;
    margin-left: 0;
  }
}
</style>
