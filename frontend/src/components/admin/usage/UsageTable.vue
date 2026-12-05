<template>
  <div class="ut-root" :class="flat ? '' : 'card overflow-hidden max-md:-mx-4 max-md:rounded-none max-md:border-x-0'">
    <!-- On touch the batch button is 40px high and the row loses its padding, so the row keeps its 40px (as the errors
         tables' IpGeoBatchToolbar). -->
    <!-- Round 10: with ipToolbarTo the page carries the lookup in its list header (one row less above the table). -->
    <Teleport v-if="showIpGeoToolbar" :to="ipToolbarTo || 'body'" :disabled="!ipToolbarTo" defer>
    <div
      :class="ipToolbarTo ? 'usage-ipgeo--head flex items-center gap-2' : 'flex items-center justify-end gap-2 border-b border-gray-200 px-4 py-2 dark:border-dark-700 [@media(pointer:coarse)]:py-0'"
      data-testid="usage-ip-geo-toolbar"
    >
      <span v-if="pendingIpCount > 0" class="text-xs text-gray-500 dark:text-gray-400">
        {{ t('usage.ipGeo.pending', { count: pendingIpCount }) }}
      </span>
      <button
        type="button"
        data-testid="usage-ip-geo-batch"
        class="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-primary-600 [@media(pointer:coarse)]:min-h-10 hover:bg-primary-50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-primary-400 dark:hover:bg-primary-900/30"
        :disabled="ipGeoBatchLoading || pendingIpCount === 0"
        @click="handleBatchFetchIpGeo"
      >
        {{ ipGeoBatchLoading ? t('usage.ipGeo.batchFetching') : t('usage.ipGeo.batchFetch') }}
      </button>
    </div>
    </Teleport>
    <!-- Right above the table, under the IP lookup bar: the usage page's "N new records" anchor. -->
    <slot name="above-table" />
    <div class="overflow-auto">
      <DataTable
        ref="tableRef"
        :columns="tableColumns"
        :data="data"
        :row-key="rowKey"
        :row-class="rowClass"
        :dimmed="dimmed"
        :loading="loading"
        :server-side-sort="serverSideSort"
        :sort="sort"
        :scroll-label="scrollLabel"
        :clickable-rows="rowOpen"
        window-scroll
        :virtualize-threshold="40"
        :overscan="5"
        :measure-sig="measureSig"
        :result-key="resultKey"
        :inactive="inactive"
        @sort="(key, order) => $emit('sort', key, order)"
        @row-click="(row: AdminUsageLog) => rowOpen && $emit('open', row)"
      >
        <!-- Round 18 (owner decision 1): a column whose filter exists carries a funnel in its header (UsageHeadFilter);
             a sortable one (the model) keeps its sort in the same head, as a sibling of the funnel. -->
        <template v-for="hk in headKeys" :key="hk" #[`header-${hk}`]>
          <UsageHeadFilter
            :column-key="hk"
            :label="headColumn(hk)?.label ?? ''"
            :align="headColumn(hk)?.align ?? 'left'"
            :filter="headFilters?.[hk]"
            :sortable="!!sourceColumn(hk)?.sortable"
            :sort-key="sort?.key ?? null"
            :sort-order="sort?.order ?? 'desc'"
            @sort="(key, order) => $emit('sort', key, order)"
            @pick="(option) => $emit('headPick', hk, option)"
            @clear="$emit('headClear', hk)"
          />
        </template>

        <!--
          Round 18 (G1): the e-mail alone (the user id is a column of its own, the deleted mark a small tag on it). It
          wraps inside 180px before its "@" first, then at a "." (BreakText); a click still opens the top-up history.
          Below 768px it is the frozen identity column (TableIdentityCell's two lines), as before.
        -->
        <template #cell-email="{ row }">
          <span class="ut-pick" :class="{ 'w-full': identityKey === 'email' }" data-testid="usage-user-cell">
            <button
              v-if="row.user?.email && identityKey === 'email'"
              type="button"
              data-testid="usage-identity-user"
              class="relative block w-full text-left text-sm font-medium text-primary-600 before:absolute before:inset-x-0 before:-inset-y-3 before:content-[''] dark:text-primary-400"
              :title="row.user.email"
              @click.stop="$emit('userClick', row.user_id, row.user?.email)"
            ><BreakText :text="row.user.email" kind="email" class="block whitespace-normal underline decoration-dashed underline-offset-2" /></button>
            <button
              v-else-if="row.user?.email"
              type="button"
              data-testid="usage-user-email"
              class="ut-email"
              :title="`${row.user.email}\n${word('admin.usage.clickToViewBalance')}`"
              @click.stop="$emit('userClick', row.user_id, row.user?.email)"
            ><BreakText :text="row.user.email" kind="email" /></button>
            <CellEmpty v-else />
            <span v-if="row.user?.deleted_at" class="ut-mark ut-mark--del" :class="{ 'ut-mark--below': identityKey === 'email' }" data-testid="usage-user-deleted">{{ word('admin.usage.userDeletedBadge') }}</span>
            <button
              v-if="picks?.user && row.user_id"
              type="button"
              class="ut-pick__btn"
              :class="{ 'is-on': pickOn('user', row.user_id) }"
              data-testid="usage-pick-user"
              @click.stop="$emit('cellPick', 'user', row)"
            ><svg class="ut-pick__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3.75 5.25h16.5l-6.25 7.5v5.25l-4 1.75v-7L3.75 5.25z" /></svg>{{ pickWord('user', row.user_id) }}</button>
          </span>
        </template>

        <template #cell-user_id="{ row }">
          <span class="tx-3 text-sm tabular-nums" data-testid="usage-user-id">{{ row.user_id }}</span>
        </template>

        <template #cell-api_key="{ row }">
          <!-- Round 18: inside 150px (one line for nearly every name), breaking only at a space, "-", "_" or "." -->
          <div v-if="row.api_key?.name" class="ut-pick" data-testid="usage-key-name">
            <TableIdentityCell v-if="identityKey === 'api_key'" :primary="row.api_key.name" />
            <BreakText v-else :text="row.api_key.name" kind="slug" class="tx-1 text-sm" />
            <button
              v-if="picks?.api_key && row.api_key_id"
              type="button"
              class="ut-pick__btn"
              :class="{ 'is-on': pickOn('api_key', row.api_key_id) }"
              data-testid="usage-pick-api_key"
              @click.stop="$emit('cellPick', 'api_key', row)"
            ><svg class="ut-pick__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3.75 5.25h16.5l-6.25 7.5v5.25l-4 1.75v-7L3.75 5.25z" /></svg>{{ pickWord('api_key', row.api_key_id) }}</button>
          </div>
          <CellEmpty v-else />
        </template>

        <!-- The account alone: the request's result and its account switches are columns of their own (round 18, G1). -->
        <template #cell-account="{ row }">
          <span v-if="row.account?.name" class="ut-pick" data-testid="usage-account">
            <BreakText :text="row.account.name" kind="name" class="tx-1 text-sm" />
            <button
              v-if="picks?.account && row.account_id"
              type="button"
              class="ut-pick__btn"
              :class="{ 'is-on': pickOn('account', row.account_id) }"
              data-testid="usage-pick-account"
              @click.stop="$emit('cellPick', 'account', row)"
            ><svg class="ut-pick__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3.75 5.25h16.5l-6.25 7.5v5.25l-4 1.75v-7L3.75 5.25z" /></svg>{{ pickWord('account', row.account_id) }}</button>
          </span>
          <CellEmpty v-else />
        </template>

        <!-- The request's result (backend 0.6.5 request ledger): a word in its tone; a row written before it has none. -->
        <template #cell-result="{ row }">
          <span v-if="row.result != null" class="ut-result" :data-tone="resultTone(row.result)" data-testid="usage-result">{{ resultWord(row.result) }}</span>
          <CellEmpty v-else />
        </template>

        <template #cell-switches="{ row }">
          <span v-if="row.switches != null" class="text-sm tabular-nums" :class="row.switches > 0 ? 'tx-1' : 'tx-3'" data-testid="usage-switches">{{ row.switches }}</span>
          <CellEmpty v-else />
        </template>

        <!-- The model asked for, alone (round 18, G1): the upstream model is a column of its own, the mapping chain in
             the request drawer. 12px, as before. -->
        <template #cell-model="{ row }">
          <span class="ut-pick" data-testid="usage-model-cell">
            <BreakText :text="row.model" kind="slug" class="tx-1 text-xs font-medium" data-testid="usage-model-steps" />
            <button
              v-if="picks?.model && row.model"
              type="button"
              class="ut-pick__btn"
              :class="{ 'is-on': pickOn('model', row.model) }"
              data-testid="usage-pick-model"
              @click.stop="$emit('cellPick', 'model', row)"
            ><svg class="ut-pick__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3.75 5.25h16.5l-6.25 7.5v5.25l-4 1.75v-7L3.75 5.25z" /></svg>{{ pickWord('model', row.model) }}</button>
          </span>
        </template>

        <!-- The model sent upstream (admin): the end of the mapping, or the model asked for when nothing mapped it; when
             the upstream answered with another one, a small mark says which kind of difference (its name in the tip). -->
        <template #cell-upstream_model="{ row }">
          <span class="text-xs" data-testid="usage-upstream-model">
            <BreakText :text="upstreamModel(row)" kind="slug" class="tx-2" />
            <span
              v-if="hasModelAudit(row)"
              class="ut-mark"
              :class="isLikelyModelVariant(row) ? MODEL_VARIANT_TONE : MODEL_MISMATCH_TONE"
              :title="modelAuditTitle(row, t)"
              data-testid="usage-model-audit"
            >{{ isLikelyModelVariant(row) ? word('usage.modelVariant') : word('usage.modelMismatch') }}</span>
          </span>
        </template>

        <template #cell-reasoning_effort="{ row }">
          <span data-testid="reasoning-effort-cell" class="tx-1 text-sm">{{ formatReasoningEffort(row.reasoning_effort) }}</span>
        </template>

        <template #cell-upstream_reasoning_effort="{ row }">
          <span v-if="row.upstream_reasoning_effort" data-testid="upstream-reasoning-effort-cell" class="tx-2 text-sm">{{ formatReasoningEffort(row.upstream_reasoning_effort) }}</span>
          <CellEmpty v-else />
        </template>

        <!-- Round 18 (G1): one path a column, no "入站:" label; it breaks only after "/" or ":" inside 170px (BreakText). -->
        <template #cell-inbound_endpoint="{ row }">
          <BreakText v-if="row.inbound_endpoint?.trim()" :text="row.inbound_endpoint.trim()" kind="path" class="tx-2 text-xs" data-testid="usage-endpoint" />
          <CellEmpty v-else />
        </template>
        <template #cell-upstream_endpoint="{ row }">
          <BreakText v-if="row.upstream_endpoint?.trim()" :text="row.upstream_endpoint.trim()" kind="path" class="tx-2 text-xs" data-testid="usage-upstream-endpoint" />
          <CellEmpty v-else />
        </template>

        <!-- The group: one capsule (its platform's mark, the name, the rate), one line (round 18: no appended second
             line). A request another group served shows the group it asked for (its name only, the row has no more of
             it) and a small "fallback" mark; the serving group is the optional 服务分组 column. -->
        <template #cell-group="{ row }">
          <span v-if="groupLabel(row, showFallbackOrigin)" class="ut-pick" data-testid="usage-group">
            <GroupBadge
              tone="usage"
              :name="groupLabel(row, showFallbackOrigin)"
              :platform="servedGroupShown(row, showFallbackOrigin) ? row.group?.platform : undefined"
              :subscription-type="servedGroupShown(row, showFallbackOrigin) ? row.group?.subscription_type : undefined"
              :rate-multiplier="servedGroupShown(row, showFallbackOrigin) ? row.group?.rate_multiplier : undefined"
              always-show-rate
              :second-line="false"
            />
            <!-- A fallback: a small amber turn mark after the capsule (named, its tip says which group served it). -->
            <span
              v-if="crossGroup(row, showFallbackOrigin)"
              role="img"
              data-testid="usage-fallback-marker"
              class="ut-fb"
              :aria-label="word('admin.usage.cols.fallbackMark')"
              :title="`${word('admin.usage.cols.fallbackMark')} · ${t('admin.resilience.usage.fallback', { group: row.group?.name || `#${row.group_id}` })}\n${word('admin.resilience.usage.fallbackTitle')}`"
            ><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3 3v4.5A2.5 2.5 0 005.5 10H13m0 0l-3-3m3 3l-3 3" /></svg></span>
            <button
              v-if="picks?.group && !crossGroup(row, showFallbackOrigin) && pickGroupId(row) != null"
              type="button"
              class="ut-pick__btn"
              :class="{ 'is-on': pickOn('group', pickGroupId(row)) }"
              data-testid="usage-pick-group"
              @click.stop="$emit('cellPick', 'group', row)"
            ><svg class="ut-pick__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3.75 5.25h16.5l-6.25 7.5v5.25l-4 1.75v-7L3.75 5.25z" /></svg>{{ pickWord('group', pickGroupId(row)) }}</button>
          </span>
          <CellEmpty v-else />
        </template>

        <!-- The group that served a request another group was asked for (admin; optional column): its capsule. -->
        <!-- The list filters by the SERVING group: a fallback row's "only this group" is offered here, on the group that
             served it (the requested group's capsule offers none — its id would not match this row), R18 fix. -->
        <template #cell-served_group="{ row }">
          <span v-if="crossGroup(row, showFallbackOrigin) && row.group?.name" class="ut-pick" data-testid="usage-served-group-cell">
            <GroupBadge
              tone="usage"
              :name="row.group.name"
              :platform="row.group.platform"
              :subscription-type="row.group.subscription_type"
              :rate-multiplier="row.group.rate_multiplier"
              always-show-rate
              :second-line="false"
              data-testid="usage-served-group"
            />
            <button
              v-if="picks?.group && pickGroupId(row) != null"
              type="button"
              class="ut-pick__btn"
              :class="{ 'is-on': pickOn('group', pickGroupId(row)) }"
              data-testid="usage-pick-served-group"
              @click.stop="$emit('cellPick', 'group', row)"
            ><svg class="ut-pick__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3.75 5.25h16.5l-6.25 7.5v5.25l-4 1.75v-7L3.75 5.25z" /></svg>{{ pickWord('group', pickGroupId(row)) }}</button>
          </span>
          <CellEmpty v-else />
        </template>

        <template #cell-stream="{ row }">
          <span data-testid="request-type-badge" class="cat-tag" :data-cat="categoryCat('requestType', resolveUsageRequestType(row))">
            {{ requestTypeLabel(row, word) }}
          </span>
        </template>

        <template #cell-native_compaction="{ row }">
          <span v-if="row.native_compaction_v2" data-testid="native-compaction-badge" class="cat-tag" data-cat="3">{{ word('usage.nativeCompactionV2') }}</span>
          <CellEmpty v-else />
        </template>

        <!-- Round 13 (as upstream): every billing mode in its colour, by token too (utils/categoryTone.ts). -->
        <template #cell-billing_mode="{ row }">
          <span class="cat-tag" :data-cat="categoryCat('billingMode', getDisplayBillingMode(row))" data-testid="usage-billing-mode">
            {{ getBillingModeLabel(getDisplayBillingMode(row), word) }}
          </span>
        </template>

        <!--
          Round 18 (G1/G5, the owner: rows from 99px to about 60px): Token in two lines at most — input ↓ / output ↑, then
          cache read and its share of the input. Cache writes (5m / 1h, a TTL adjustment) and image tokens are in the
          breakdown tip and the request drawer. The tip's mark sits left of the figures, so the figures end on the
          column's right edge with the header (G3). Figures tabular, right-aligned.
        -->
        <template #cell-tokens="{ row }">
          <!-- 无账单请求未观测到用量：不编造 0 -->
          <span v-if="isUnbilled(row) && row.input_tokens == null && row.output_tokens == null" class="tx-empty text-sm">—</span>
          <!-- 图片生成请求（仅按次计费时显示图片格式） -->
          <div v-else-if="isImageUsage(row)" class="inline-flex items-center gap-1.5 whitespace-nowrap">
            <svg class="h-4 w-4 text-indigo-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            <span class="tx-1 font-medium tabular-nums">{{ row.image_count }}{{ word('usage.imageUnit') }}</span>
            <span class="tx-4">({{ formatImageBillingSize(row, t) }})</span>
          </div>
          <div v-else class="ut-fig" data-testid="usage-token-cell">
            <!-- Token Detail Tooltip（账单明细只有 usage 行才有；触屏没有悬停，明细在抽屉里）: a button, so the keyboard
                 reaches it too; focus shows the tip, Escape and blur close it; a click keeps it and does not open the row. -->
            <button
              v-if="!isUnbilled(row)"
              type="button"
              class="hint-host relative flex flex-none cursor-help rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [@media(hover:none)]:hidden"
              :aria-label="word('usage.tokenDetails')"
              :aria-describedby="tokenTooltipVisible && tokenTooltipData === row ? TOKEN_TIP_ID : undefined"
              data-testid="usage-token-tip"
              @mouseenter="showTokenTooltip($event, row)"
              @mouseleave="hideTokenTooltip"
              @focus="showTokenTooltip($event, row)"
              @blur="hideTokenTooltip"
              @keydown.esc="hideTokenTooltip"
              @click.stop="showTokenTooltip($event, row)"
            >
              <span class="hint-disc flex h-4 w-4 items-center justify-center rounded-full">
                <svg class="hint-mark h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" /></svg>
              </span>
            </button>
            <div class="ut-fig__lines text-sm tabular-nums">
              <div class="ut-fig__line">
                <span class="inline-flex items-center gap-0.5">
                  <svg class="tok-in h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75" data-testid="usage-token-in-arrow" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" /></svg>
                  <span class="tx-1">{{ row.input_tokens?.toLocaleString() || 0 }}</span>
                </span>
                <span class="inline-flex items-center gap-0.5">
                  <svg class="tok-out h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75" data-testid="usage-token-out-arrow" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 10l7-7m0 0l7 7m-7-7v18" /></svg>
                  <span class="tx-1">{{ row.output_tokens?.toLocaleString() || 0 }}</span>
                </span>
              </div>
              <div v-if="row.cache_read_tokens > 0 || (props.showCacheHitRate && hasUsageTokenMetrics(row))" class="ut-fig__line text-xs">
                <span v-if="row.cache_read_tokens > 0" class="inline-flex items-center gap-1" data-testid="usage-cache-read">
                  <svg class="tok-cache h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" /></svg>
                  <span class="tok-cache-ink">{{ formatCacheTokens(row.cache_read_tokens) }}</span>
                </span>
                <span
                  v-if="props.showCacheHitRate && hasUsageTokenMetrics(row)"
                  data-testid="usage-cache-hit-rate"
                  class="tok-cache-ink"
                  :title="word('usage.cacheHitRateHint')"
                  :aria-label="`${word('usage.cacheHitRate')}: ${formatCacheHitRate(row)}`"
                >{{ formatCacheHitRate(row) }}</span>
              </div>
            </div>
          </div>
        </template>

        <!--
          Round 18: the amount paid (the long-context mark before it) over the admin's account cost "A $…"; the 16px mark
          on the left shows the cost breakdown on hover and opens the tier detail on a click (a 40px target on touch).
          Amounts tabular; both lines end on the column's right edge.
        -->
        <template #cell-cost="{ row }">
          <!-- 无账单请求没有费用：— (the result is its own column; the word stays in the tip) -->
          <span
            v-if="isUnbilled(row) && row.actual_cost == null"
            class="tx-empty whitespace-nowrap text-sm"
            data-testid="usage-unbilled"
            :title="unbilledWord(row, t) || undefined"
          >—</span>
          <div v-else class="ut-fig" data-testid="usage-cost-cell">
            <button
              type="button"
              class="hint-host hint-disc relative flex h-4 w-4 flex-none cursor-pointer items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:-inset-3 [@media(pointer:coarse)]:before:content-['']"
              :aria-label="word('usage.tierDetails.title')"
              aria-haspopup="dialog"
              data-testid="usage-tier-details"
              @mouseenter="showTooltip($event, row)"
              @mouseleave="hideTooltip"
              @click.stop="hideTooltip(); tierDetailRow = row"
            >
              <svg class="hint-mark h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" /></svg>
            </button>
            <div class="ut-fig__lines text-sm tabular-nums">
              <span class="ut-fig__line">
                <!-- Round 18 (G2: the cost column as wide as its figures): long-context pricing is a small amber dot
                     before the amount, named for screen readers; the cost tip says it in words. -->
                <span
                  v-if="row.long_context_billing_applied"
                  role="img"
                  data-testid="long-context-billing-marker"
                  class="ut-lc"
                  :title="`${word('admin.usage.longContext')}: ${word('admin.usage.longContextPricingTooltip')}`"
                  :aria-label="word('admin.usage.longContext')"
                ></span>
                <span class="amt-paid font-medium">{{ formatUsd(row.actual_cost, 6) }}</span>
              </span>
              <span v-if="showAccountBilling && row.account_rate_multiplier != null" data-testid="usage-account-billed" class="amt-account ut-fig__line text-[12px]">
                A {{ formatUsd(accountBilled(row), 6) }}
              </span>
            </div>
          </div>
        </template>

        <!--
          Round 18 (G1/G3): the first token over the duration, labels on the left of their figures, the whole block on the
          column's right edge. The colour bar's top follows the first token's band, its bottom the duration's. The
          admin's end-to-end wait (with the queue) is in the request drawer; the output speed (tokens/s, not a time) is
          the optional 输出速度 column.
        -->
        <template #cell-latency="{ row }">
          <div class="ut-lat" data-testid="usage-latency-cell">
            <span class="w-1 shrink-0 rounded-full" :class="latencyBarClasses(row)" aria-hidden="true"></span>
            <div class="ut-lat__grid text-xs">
              <span class="tx-4" :title="showEndToEnd ? word('usage.latencyLastAttemptHint') : undefined">{{ word('usage.latencyFirstToken') }}</span>
              <span v-if="row.first_token_ms != null" :data-testid="showEndToEnd ? 'usage-latency-last-attempt' : 'usage-latency-first-token'" class="font-medium tabular-nums" :class="LATENCY_TEXT_CLASSES[firstTokenSeverity(row.first_token_ms)]">{{ formatLatency(row.first_token_ms) }}</span>
              <span
                v-else
                :data-testid="showEndToEnd ? 'usage-latency-last-attempt' : 'usage-latency-first-token'"
                class="tx-empty"
                :class="{ 'cursor-help': showEndToEnd }"
                :title="showEndToEnd ? word('usage.latencyLastAttemptUnknownHint') : undefined"
              >{{ showEndToEnd ? word('usage.latencyUnknown') : '—' }}</span>
              <span class="tx-4" :title="showEndToEnd ? word('usage.latencyLastAttemptDurationHint') : undefined">{{ word('usage.duration') }}</span>
              <span data-testid="usage-latency-duration" class="font-medium tabular-nums" :class="row.duration_ms == null ? 'tx-empty' : LATENCY_TEXT_CLASSES[durationSeverity(row.duration_ms)]">{{ formatLatency(row.duration_ms) }}</span>
            </div>
          </div>
        </template>

        <!-- The output speed: output tokens over the whole duration, in t/s (a rate, not a time). -->
        <template #cell-token_speed="{ row }">
          <span v-if="hasUsageTokenMetrics(row)" data-testid="usage-token-speed" class="tx-2 whitespace-nowrap text-sm tabular-nums" :title="word('usage.outputTpsHint')">{{ formatTokenSpeed(row) }}</span>
          <CellEmpty v-else />
        </template>

        <!--
          Round 18 (D10): the time over its date (今年省略年份), two short lines instead of one long one. Below 1024px the
          detail is the frozen 44px column on the right; from 1024px a touch-first screen gets a "Details" button beside
          the time, and a mouse-first one opens it with a row click (the keyboard gets a quiet button ringing the time).
        -->
        <template #cell-created_at="{ row, value }">
          <div class="relative flex items-center gap-3 whitespace-nowrap">
            <span class="ut-time tabular-nums" data-testid="usage-time">
              <span class="tx-2 text-sm">{{ timePart(value) }}</span>
              <span class="tx-4 text-xs">{{ datePart(value) }}</span>
            </span>
            <button
              v-if="desktop && !mouseFirst"
              type="button"
              data-testid="usage-detail-open"
              :data-row-key="rowKey(row)"
              class="relative rounded text-xs font-medium text-primary-600 underline decoration-dashed underline-offset-2 before:absolute before:-inset-x-2 before:-inset-y-3 before:content-[''] hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-primary-400 dark:hover:text-primary-300"
              :aria-label="wordWith('usage.requestDetail.open', 'time', formatListDateTime(value))"
              aria-haspopup="dialog"
              @click.stop="openDetail(row)"
            >{{ word('usage.requestDetail.button') }}</button>
            <!-- A mouse-first desktop opens the detail with a row click; the keyboard gets this button, a ring round the time. -->
            <button
              v-else-if="desktop"
              type="button"
              data-testid="usage-detail-open"
              :data-row-key="rowKey(row)"
              class="usage-detail-quiet"
              :aria-label="wordWith('usage.requestDetail.open', 'time', formatListDateTime(value))"
              aria-haspopup="dialog"
              @click.stop="openDetail(row)"
            ></button>
          </div>
        </template>

        <!-- The 44px column's header is the buttons' icon, named for screen readers by aria-label (no clipped text). -->
        <template #header-actions>
          <span role="img" class="inline-flex w-full justify-center text-gray-400 dark:text-gray-500" :aria-label="word('usage.requestDetail.button')" data-testid="usage-detail-header">
            <Icon name="document" size="sm" aria-hidden="true" />
          </span>
        </template>
        <template #cell-actions="{ row }">
          <!-- A 40px button in a block whose negative margins give back 20px: the row stays one text line high. -->
          <div class="-my-2.5 flex justify-center">
            <button
              type="button"
              data-testid="usage-detail-open"
              :data-row-key="rowKey(row)"
              class="inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-gray-400 dark:hover:bg-dark-700 dark:hover:text-primary-400"
              :aria-label="wordWith('usage.requestDetail.open', 'time', formatListDateTime(row.created_at))"
              :title="word('usage.requestDetail.button')"
              aria-haspopup="dialog"
              @click.stop="openDetail(row)"
            >
              <Icon name="document" size="sm" />
            </button>
          </div>
        </template>

        <!-- The request ids: whole, breaking only after "-" or "_" inside 200px (G4), the copy button beside them. -->
        <template #cell-request_id="{ row }">
          <div v-if="row.request_id" class="ut-id">
            <BreakText :text="row.request_id" kind="slug" class="tx-3 font-mono text-xs" />
            <button
              type="button"
              class="row-tool ink-tool shrink-0 rounded p-0.5"
              :class="copiedRequestId === row.request_id ? 'is-done' : ''"
              :title="copiedRequestId === row.request_id ? word('keys.copied') : word('keys.copyToClipboard')"
              @click.stop="copyRequestId(row.request_id)"
            >
              <Icon :name="copiedRequestId === row.request_id ? 'check' : 'copy'" size="sm" class="h-3.5 w-3.5" />
            </button>
          </div>
          <CellEmpty v-else />
        </template>

        <template #cell-upstream_request_id="{ row }">
          <div v-if="row.upstream_request_id" class="ut-id">
            <BreakText :text="row.upstream_request_id" kind="slug" class="tx-3 font-mono text-xs" />
            <button
              type="button"
              class="row-tool ink-tool shrink-0 rounded p-0.5"
              :class="copiedRequestId === row.upstream_request_id ? 'is-done' : ''"
              :title="copiedRequestId === row.upstream_request_id ? word('keys.copied') : word('keys.copyToClipboard')"
              @click.stop="copyUpstreamRequestId(row.upstream_request_id)"
            >
              <Icon :name="copiedRequestId === row.upstream_request_id ? 'check' : 'copy'" size="sm" class="h-3.5 w-3.5" />
            </button>
          </div>
          <CellEmpty v-else />
        </template>

        <!-- The User-Agent wraps at its spaces inside 320px (G4: before, a table cell's nowrap ran it past its cap). -->
        <template #cell-user_agent="{ row }">
          <BreakText v-if="row.user_agent" :text="row.user_agent" kind="plain" class="tx-3 text-xs" data-testid="usage-user-agent" />
          <CellEmpty v-else />
        </template>

        <!-- The IP and its region: two columns (round 18, G1). The region looks itself up on demand (IpGeoCell). -->
        <template #cell-ip_address="{ row }">
          <span v-if="row.ip_address" class="tx-3 font-mono text-sm" data-testid="usage-ip">{{ row.ip_address }}</span>
          <CellEmpty v-else />
        </template>
        <template #cell-ip_geo="{ row }">
          <IpGeoCell v-if="row.ip_address" :ip="row.ip_address" class="!mt-0" />
          <CellEmpty v-else />
        </template>

        <template #empty><p class="tbl-empty" data-test="table-empty">{{ t('usage.noRecords') }}</p></template>
      </DataTable>
    </div>
  </div>

  <UsageTierDetailsDialog v-if="tierDetailRow" :row="tierDetailRow" :admin="isAdmin" @close="tierDetailRow = null" />

  <!-- Token Tooltip Portal -->
  <Teleport to="body">
    <div
      v-if="tokenTooltipVisible"
      :id="TOKEN_TIP_ID"
      ref="tokenTipEl"
      role="tooltip"
      class="fixed z-[9999] pointer-events-none -translate-y-1/2"
      :style="{ left: tokenTip.x + 'px', top: tokenTip.y + 'px' }"
    >
      <div class="whitespace-nowrap rounded-lg border border-gray-700 bg-gray-900 px-3 py-2.5 text-xs text-dark-50 shadow-xl dark:border-gray-600 dark:bg-gray-800">
        <UsageTokenBreakdown v-if="tokenTooltipData" :row="tokenTooltipData" />
        <div v-if="tokenTip.side === 'right'" class="absolute right-full top-1/2 h-0 w-0 -translate-y-1/2 border-b-[6px] border-r-[6px] border-t-[6px] border-b-transparent border-r-gray-900 border-t-transparent dark:border-r-gray-800"></div>
        <div v-else class="absolute left-full top-1/2 h-0 w-0 -translate-y-1/2 border-b-[6px] border-l-[6px] border-t-[6px] border-b-transparent border-l-gray-900 border-t-transparent dark:border-l-gray-800"></div>
      </div>
    </div>
  </Teleport>

  <!-- Cost Tooltip Portal -->
  <Teleport to="body">
    <div
      v-if="tooltipVisible"
      ref="costTipEl"
      class="fixed z-[9999] pointer-events-none -translate-y-1/2"
      :style="{ left: costTip.x + 'px', top: costTip.y + 'px' }"
    >
      <div class="whitespace-nowrap rounded-lg border border-gray-700 bg-gray-900 px-3 py-2.5 text-xs text-dark-50 shadow-xl dark:border-gray-600 dark:bg-gray-800">
        <UsageCostBreakdown v-if="tooltipData" :row="tooltipData" :show-account-billing="showAccountBilling" />
        <div v-if="costTip.side === 'right'" class="absolute right-full top-1/2 h-0 w-0 -translate-y-1/2 border-b-[6px] border-r-[6px] border-t-[6px] border-b-transparent border-r-gray-900 border-t-transparent dark:border-r-gray-800"></div>
        <div v-else class="absolute left-full top-1/2 h-0 w-0 -translate-y-1/2 border-b-[6px] border-l-[6px] border-t-[6px] border-b-transparent border-l-gray-900 border-t-transparent dark:border-l-gray-800"></div>
      </div>
    </div>
  </Teleport>

  <UsageRequestDetailDialog
    :row="detailRow"
    :show-end-to-end="props.showEndToEnd"
    :show-token-speed="props.showTokenSpeed"
    :show-cache-hit-rate="props.showCacheHitRate"
    :show-account-billing="showAccountBilling"
    :show-upstream-endpoint="showUpstreamEndpoint"
    :show-fallback-origin="props.showFallbackOrigin"
    :show-admin-fields="isAdmin"
    @open-tier-details="tierDetailRow = $event"
    @close="detailRow = null"
    @copy="(kind, value) => (kind === 'request_id' ? copyRequestId(value) : copyUpstreamRequestId(value))"
  />
</template>

<script setup lang="ts">
import { useClipboard } from '@/composables/useClipboard'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatListDateTime, formatReasoningEffort, formatUsd } from '@/utils/format'
import {
  LATENCY_BAR_CLASSES,
  LATENCY_BAR_FROM_CLASSES,
  LATENCY_BAR_TO_CLASSES,
  LATENCY_TEXT_CLASSES,
  durationSeverity,
  firstTokenSeverity,
} from '@/utils/latencyHealth'
import {
  getBillingModeLabel,
  isImageUsage,
  getDisplayBillingMode,
} from '@/utils/billingMode'
import { formatImageBillingSize } from '@/utils/imageUsage'
import { formatCacheTokens } from '@/utils/formatters'
import { formatCacheHitRate, formatTokenSpeed, hasUsageTokenMetrics } from '@/utils/usageMetrics'
import { resolveUsageRequestType } from '@/utils/usageRequestType'
import BreakText from '@/components/common/BreakText.vue'
import UsageHeadFilter from './UsageHeadFilter.vue'
import { HOVER_PICK_QUERY, isPicked, pickWordKey, type CellPickKind, type CellPicks, type HeadFilterOption, type HeadFilterSpec } from './headFilter'
// The kinds' colours from the one map; spans, not CategoryTag, so a page of records adds no component per row
import { categoryCat } from '@/utils/categoryTone'
import DataTable from '@/components/common/DataTable.vue'
import IpGeoCell from '@/components/common/IpGeoCell.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import GroupBadge from '@/components/common/GroupBadge.vue'
import TableIdentityCell from '@/components/common/TableIdentityCell.vue'
import { useMediaQuery } from '@vueuse/core'
import { useTableViewport } from '@/composables/useTableViewport'
import Icon from '@/components/icons/Icon.vue'
import UsageTokenBreakdown from './UsageTokenBreakdown.vue'
import UsageCostBreakdown from './UsageCostBreakdown.vue'
import UsageRequestDetailDialog from './UsageRequestDetailDialog.vue'
import UsageTierDetailsDialog from './UsageTierDetailsDialog.vue'
import {
  accountBilled,
  crossGroup,
  formatLatency,
  groupLabel,
  servedGroupShown,
  hasModelAudit,
  isLikelyModelVariant,
  isUnbilled,
  modelAuditTitle,
  modelSteps,
  requestTypeLabel,
  resultTone,
  unbilledWord,
} from './usageRow'
import { USER_FORBIDDEN_USAGE_KEYS } from './usageColumns'
import { fetchBatch, getEntry } from '@/utils/ipGeoLookup'
import type { AdminUsageLog } from '@/types'
import type { Column } from '@/components/common/types'
import '@/components/admin/rowTools.css'

interface Props {
  data: AdminUsageLog[]
  loading?: boolean
  columns: Column[]
  serverSideSort?: boolean
  /** The sort the page requests the list with (server-side): the headers follow it, also while its column is hidden. */
  sort?: { key: string; order: 'asc' | 'desc' } | null
  /** Names the table's scroll area (a region that takes keyboard focus while it scrolls sideways). */
  scrollLabel?: string
  showCacheHitRate?: boolean
  showTokenSpeed?: boolean
  showAccountBilling?: boolean
  showUpstreamEndpoint?: boolean
  /** 无号兜底只是内部路由：只有管理端显示“兜底：原分组 → 实际分组”，用户端只看到原分组 */
  showFallbackOrigin?: boolean
  /** 管理端：延迟的主值是端到端首输出，最后一次尝试的首字是辅助的一行（用户端接口没有端到端，仍显示首字） */
  showEndToEnd?: boolean
  /** 嵌入统一卡片内使用：去掉自身卡片外观 */
  flat?: boolean
  /** Passed to DataTable's rowClass (a stable function from the page's setup). */
  rowClass?: (row: AdminUsageLog, index: number) => unknown
  /** Passed to DataTable: the rows on screen are about to be replaced (a live page's reload), the body dims. */
  dimmed?: boolean
  /**
   * Whose page this is. The user page shows the model and reasoning effort asked for only (never an upstream mapping or
   * the upstream's answer), in the cells, tips and detail, and its detail has no user, account or upstream request ID.
   */
  viewer?: 'admin' | 'user'
  /** The page shows the detail itself (the admin request drawer): a row click and the detail buttons emit `open`. */
  rowOpen?: boolean
  /** A selector in the page's own list header that takes the IP lookup bar (round 10: no row of its own above the table). */
  ipToolbarTo?: string
  /**
   * Round 18 (owner decision 1): the filterable columns' header pickers, by column key. A column listed here gets a
   * funnel in its header; the page hears `headPick` / `headClear` and owns the filters.
   */
  headFilters?: Record<string, HeadFilterSpec>
  /** The cells that offer "only this one" (只看此用户 …), with the value each kind filters on now (or none). */
  picks?: CellPicks
  /**
   * Round 20 (decision 2): the query the rows answer (passed to DataTable's resultKey). Rows for the same query are a
   * refresh, even when none of the old records is left; rows for another one are a new result set.
   */
  resultKey?: unknown
  /** Round 20 (review 3, #2): the page hides the list for now (another tab, v-show): passed to DataTable. */
  inactive?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  loading: false,
  serverSideSort: false,
  sort: undefined,
  scrollLabel: undefined,
  showCacheHitRate: false,
  showTokenSpeed: false,
  showAccountBilling: true,
  showUpstreamEndpoint: true,
  showFallbackOrigin: false,
  showEndToEnd: false,
  flat: false,
  viewer: 'user',
  rowOpen: false,
  dimmed: false,
  ipToolbarTo: undefined,
  headFilters: undefined,
  picks: undefined
})
const emit = defineEmits<{
  userClick: [userID: number, email?: string]
  sort: [key: string, order: 'asc' | 'desc']
  ipGeoBatchFailed: []
  open: [row: AdminUsageLog]
  headPick: [columnKey: string, option: HeadFilterOption]
  headClear: [columnKey: string]
  cellPick: [kind: CellPickKind, row: AdminUsageLog]
}>()
const { t, locale } = useI18n()
/**
 * The cells' fixed words (labels, hints, kinds), translated once and then read from a map, not translated again in
 * every row (round 11 review 6: a page is 100 rows of ~18 such words; translating them was ~40% of rendering the cells
 * after a sort or a page). The map is rebuilt whenever what `t` reads changes (the locale, its messages).
 * Words with parameters still go through `t`.
 */
const wordMap = computed(() => {
  t('usage.inbound')
  return new Map<string, string>()
})
function word(key: string): string {
  const words = wordMap.value
  let found = words.get(key)
  if (found === undefined) words.set(key, (found = t(key)))
  return found
}
/**
 * A word with one named parameter (every row's detail button names its time): translated once with a marker in the
 * parameter's place, then each row puts its value there (round 11, G4: 100 such translations a sort or page).
 */
function wordWith(key: string, param: string, value: string): string {
  const words = wordMap.value
  const id = `${key}\uE000${param}`
  let shape = words.get(id)
  if (shape === undefined) words.set(id, (shape = t(key, { [param]: '\uE000' })))
  return shape.split('\uE000').join(value)
}

const { copiedKey: copiedRequestId, copyToClipboard } = useClipboard()
// The viewer contract (R18 fix): an account's bill and the upstream endpoint are the admin's, whatever is passed.
const showAccountBilling = props.showAccountBilling && props.viewer === 'admin'
const showUpstreamEndpoint = props.showUpstreamEndpoint && props.viewer === 'admin'

const showFallbackOrigin = computed(() => props.showFallbackOrigin)
const ipGeoBatchLoading = ref(false)
/** The row whose request detail dialog is open (a snapshot: a live refresh does not change it under the reader). */
const detailRow = ref<AdminUsageLog | null>(null)
const openDetail = (row: AdminUsageLog) => {
  if (props.rowOpen) emit('open', row)
  else detailRow.value = row
}

// 后端 0.6.5 起，管理端列表把没有账单的请求（多为失败或取消）和 usage 行排在一起。这些行来自另一张表：
// id 自成序列，没有费用，常常也没有 Token 数。行键带上来源；费用与 Token 显示 —，不编造 0。
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
/**
 * The list's first row is in view (below the sticky page header, spec 8.5a) and the table has not been scrolled inside
 * itself: new rows may come in at the top (the live engine's log mode follows the server only then).
 */
const isAtTop = () => tableRef.value?.isAtTop() ?? true
const scrollToTop = () => tableRef.value?.scrollToTop()
/**
 * Round 20 (review 3, #7): the records the table shows, in its order. A refresh's records join the table once measured
 * (and a scroll under way has ended), so for a moment they are not the page's latest answer: the page's detail drawer
 * steps through these, the rows the reader sees.
 */
const shownRows = computed<AdminUsageLog[]>(() => (tableRef.value?.sortedData as AdminUsageLog[] | undefined) ?? props.data)
defineExpose({ isAtTop, scrollToTop, shownRows })

const rowKey = (row: AdminUsageLog) => `${row.source ?? 'usage'}:${row.id}`

/*
 * Round 20: the list windows its rows against the page's scroll above 40 records (DataTable's window-scroll), with the
 * fully rendered page's columns, heights and reading place. A row's region cell renders the lookup's state, not a field
 * of the record: the window measures the record again when it changes (measure-sig).
 */
const measureSig = (row: AdminUsageLog) => {
  const look = lookSig.value
  if (!showIpGeoToolbar.value || !row.ip_address) return look
  const entry = getEntry(row.ip_address)
  return `${look}\u0001${entry.status}\u0001${entry.label ?? ''}`
}

// The region lookup fills the region column (round 18: the IP and its region are two columns).
const showIpGeoToolbar = computed(() => props.columns.some((col) => col.key === 'ip_geo'))

/**
 * Below 768px the table's first column is frozen as the identity column (the shared table layout): the admin page's
 * user, the user page's API key. Its cell becomes the two-line identity cell; from 768px the cells stay as they are.
 */
const { phone, desktop } = useTableViewport()
/** The columns this viewer may see (admin-only keys dropped for the user page; see USER_FORBIDDEN_USAGE_KEYS). */
const allowedColumns = computed<Column[]>(() =>
  props.columns.filter(
    (col) =>
      (props.viewer === 'admin' || !USER_FORBIDDEN_USAGE_KEYS.has(col.key)) &&
      (col.key !== 'upstream_endpoint' || showUpstreamEndpoint)
  )
)
const identityKey = computed(() => (phone.value ? allowedColumns.value[0]?.key ?? null : null))
/**
 * Below 1024px a 44px "Details" column frozen on the right (the table's actions column, as the accounts list's "⋯"), so
 * a row's detail is one tap away without scrolling to the time; from 1024px the button sits beside the time.
 */
const tableColumns = computed<Column[]>(() => {
  // A sortable column with a header filter keeps its sort in that head (UsageHeadFilter's sort button beside the
  // funnel, never a button inside a button): the table only says how it is sorted (aria-sort).
  // The viewer contract (R18 fix): the user page's table never gets an admin-only column, whatever keys are passed
  // (a dropped slot would fall back to the row's raw value), nor the upstream endpoint where the page turns it off.
  const allowed = allowedColumns.value
  const columns = allowed.map((col) =>
    col.sortable && props.headFilters?.[col.key]
      ? {
          ...col,
          sortable: false,
          ariaSort: (props.sort?.key === col.key ? (props.sort.order === 'asc' ? 'ascending' : 'descending') : 'none') as Column['ariaSort'],
        }
      : col
  )
  return desktop.value
    ? columns
    : [...columns, { key: 'actions', label: t('usage.requestDetail.button'), class: 'w-11 min-w-11 !px-0 text-center' }]
})
/** The shown columns whose header holds a filter. */
const headKeys = computed(() => allowedColumns.value.filter((col) => props.headFilters?.[col.key]).map((col) => col.key))
const sourceColumn = (key: string) => props.columns.find((col) => col.key === key)
const headColumn = sourceColumn

/* ---- click-to-filter (只看此用户 …) ---- */
/** Whether the page filters on this value now (the button then reads "clear"). */
const pickOn = (kind: CellPickKind, value: unknown) => isPicked(props.picks, kind, value)
const pickWord = (kind: CellPickKind, value: unknown) => word(pickWordKey(props.picks, kind, value))
/**
 * The group "only this group" filters on: always the SERVING group (the admin list's group filter matches it). An
 * ordinary row's group cell shows that group; a fallback row offers it on the 服务分组 cell only (R18 fix).
 */
const pickGroupId = (row: AdminUsageLog): number | null => row.group_id ?? row.group?.id ?? null

/** Round 17's tones for the upstream answer's mark (colours unchanged this round, R18 fix): mismatch orange, variant amber. */
const MODEL_MISMATCH_TONE = 'bg-orange-50 text-orange-700 dark:bg-orange-500/10 dark:text-orange-300'
const MODEL_VARIANT_TONE = 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300'

/** The model sent upstream: the mapping's last step, or the model asked for. */
const upstreamModel = (row: AdminUsageLog) => {
  const steps = modelSteps(row)
  return row.upstream_model?.trim() || steps[steps.length - 1] || row.model
}
const RESULT_WORDS: Record<number, string> = {
  1: 'admin.usage.resultSuccess',
  2: 'admin.usage.resultRescued',
  3: 'admin.usage.resultFailed',
  4: 'admin.usage.resultCanceled',
  5: 'admin.usage.resultLocalEnded',
  6: 'admin.usage.resultLocalUndeliverable',
}
const resultWord = (result: number) => (RESULT_WORDS[result] ? word(RESULT_WORDS[result]) : String(result))

/** The list's time in two parts: the time of day, then the date (this year's without the year). */
const timePart = (value: string) => formatListDateTime(value).split(' ')[1] ?? ''
const datePart = (value: string) => formatListDateTime(value).split(' ')[0] ?? ''
/** A mouse-first computer (a touch screen beside the mouse included): no "Details" beside the time, as before the plan. */
const mouseFirst = useMediaQuery(HOVER_PICK_QUERY)
/*
 * Round 20 (review 3, #5): what the cells show besides each record's fields: the language and its messages, the page's
 * display settings (the cache hit rate adds a line to a record whose fields did not change), the phone's identity
 * column and the detail button's form. Part of every record's measure signature (measureSig): a change measures the
 * page's records again, off screen too, so a column's widest record and each row's height follow it.
 */
const lookSig = computed(() =>
  [locale?.value ?? '', t('usage.inbound'), props.showCacheHitRate, props.showTokenSpeed, props.showEndToEnd, showFallbackOrigin.value, identityKey.value ?? '', desktop.value, mouseFirst.value].join('\u0001')
)
const isAdmin = computed(() => props.viewer === 'admin')

const currentPageIps = computed(() =>
  Array.from(new Set(props.data.map((row) => row.ip_address).filter((ip): ip is string => Boolean(ip))))
)

const pendingIpCount = computed(() => {
  if (!showIpGeoToolbar.value) return 0
  return currentPageIps.value.filter((ip) => {
    const status = getEntry(ip).status
    return status === 'idle' || status === 'error'
  }).length
})

const handleBatchFetchIpGeo = async () => {
  ipGeoBatchLoading.value = true
  try {
    const ok = await fetchBatch(currentPageIps.value)
    if (!ok) emit('ipGeoBatchFailed')
  } finally {
    ipGeoBatchLoading.value = false
  }
}

const copyRequestId = (requestId: string) => copyToClipboard(requestId)
const copyUpstreamRequestId = (upstreamRequestId: string) => copyToClipboard(upstreamRequestId)

// Hover tips (desktop): to the right of their icon, or on its left when they would leave the viewport there; kept
// inside it top to bottom. Measured once they render, so a tip's real size decides.
type TipPlace = { x: number; y: number; side: 'right' | 'left' }
const TIP_GAP = 8
const placeTip = async (anchor: DOMRect, place: { value: TipPlace }, el: { value: HTMLElement | null }) => {
  place.value = { x: anchor.right + TIP_GAP, y: anchor.top + anchor.height / 2, side: 'right' }
  await nextTick()
  const box = el.value
  if (!box) return
  const width = box.offsetWidth
  const height = box.offsetHeight
  const room = window.innerWidth - TIP_GAP
  let x = anchor.right + TIP_GAP
  let side: TipPlace['side'] = 'right'
  if (x + width > room) {
    const left = anchor.left - TIP_GAP - width
    if (left >= TIP_GAP) {
      x = left
      side = 'left'
    } else {
      x = Math.max(TIP_GAP, room - width)
    }
  }
  const half = height / 2
  const y = Math.min(Math.max(anchor.top + anchor.height / 2, TIP_GAP + half), window.innerHeight - TIP_GAP - half)
  place.value = { x, y, side }
}

// Tooltip state - cost
const tierDetailRow = ref<AdminUsageLog | null>(null)
const tooltipVisible = ref(false)
const costTip = ref<TipPlace>({ x: 0, y: 0, side: 'right' })
const costTipEl = ref<HTMLElement | null>(null)
const tooltipData = ref<AdminUsageLog | null>(null)

// Tooltip state - token
const tokenTooltipVisible = ref(false)
const tokenTip = ref<TipPlace>({ x: 0, y: 0, side: 'right' })
const tokenTipEl = ref<HTMLElement | null>(null)
const tokenTooltipData = ref<AdminUsageLog | null>(null)


function latencyBarClasses(row: AdminUsageLog) {
  const duration = row.duration_ms == null ? null : durationSeverity(row.duration_ms)
  if (row.first_token_ms == null) {
    return duration == null ? 'bg-(--lat-none-bar)' : LATENCY_BAR_CLASSES[duration]
  }
  return [
    'bg-gradient-to-b from-40% to-60%',
    LATENCY_BAR_FROM_CLASSES[firstTokenSeverity(row.first_token_ms)],
    duration == null ? 'to-(--lat-none-bar)' : LATENCY_BAR_TO_CLASSES[duration],
  ]
}

// Cost tooltip functions
const showTooltip = (event: MouseEvent, row: AdminUsageLog) => {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  tooltipData.value = row
  tooltipVisible.value = true
  void placeTip(rect, costTip, costTipEl)
}

const hideTooltip = () => {
  tooltipVisible.value = false
  tooltipData.value = null
}

// Token tooltip functions
/** The Token tip's id: one tip at a time, named by its focused or pointed button (aria-describedby). */
const TOKEN_TIP_ID = 'usage-token-tip-bubble'
const showTokenTooltip = (event: Event, row: AdminUsageLog) => {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  tokenTooltipData.value = row
  tokenTooltipVisible.value = true
  void placeTip(rect, tokenTip, tokenTipEl)
}

const hideTokenTooltip = () => {
  tokenTooltipVisible.value = false
  tokenTooltipData.value = null
}

// New data closes the tips: rows are keyed by record since round 19, but a sort, a page or rows arriving above can
// move the icon a tip was placed for, and a refreshed record may carry new figures; pointing at an icon again shows its
// record's, placed where it is now.
watch(
  () => props.data,
  () => {
    if (tooltipVisible.value) hideTooltip()
    if (tokenTooltipVisible.value) hideTokenTooltip()
  }
)
</script>

<style>
/* ---- Round 18 (G1/G3/G5): one field a column, composites in two lines at most ---- */
/* Token, cost: the hint mark on the left, the figures in lines that end on the column's right edge (the header's). */
/* The block spans the cell, so every row's mark sits on one left track and the figures on the column's right edge. */
.ut-fig { display: flex; width: 100%; align-items: center; gap: 4px; }
.ut-fig__lines { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; margin-left: auto; }
.ut-fig__line { display: inline-flex; align-items: center; justify-content: flex-end; gap: 6px; white-space: nowrap; }
/* Latency: the band bar, then label | figure rows; the figures right-aligned in their track. */
/* Spans the cell as the figures do: the band bars on one left track, the figures on the right edge. */
.ut-lat { display: flex; width: 100%; align-items: stretch; gap: 8px; text-align: left; }
.ut-lat__grid { margin-left: auto; }
.ut-lat__grid { display: grid; grid-template-columns: max-content max-content; align-items: baseline; gap: 2px 8px; }
.ut-lat__grid > span:nth-child(even) { text-align: right; }
/* The time over its date. */
.ut-time { display: inline-flex; flex-direction: column; line-height: 1.25; }
/* A request id and its copy button: the id wraps (the column's wrap box) only after "-" or "_". */
.ut-id { display: inline-flex; align-items: center; gap: 6px; }
.ut-email { all: unset; cursor: pointer; position: relative; color: var(--accent-ink); font-size: var(--fs-small, 13px); font-weight: var(--fw-medium); text-decoration: underline dashed; text-underline-offset: 3px; }
.ut-email:hover { color: var(--ink-1); }
.ut-email:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; border-radius: 2px; }
/* A 40px tall target over the address, as before. */
.ut-email::before { content: ""; position: absolute; inset: -10px 0; }
/* A small state word after a value (a deleted user, a fallback, a model the upstream answered differently). */
.ut-mark { display: inline-block; margin-left: 6px; padding: 0 4px; border-radius: 4px; font-size: 12px; line-height: 18px; font-weight: var(--fw-medium); white-space: nowrap; vertical-align: 1px; }
.ut-mark--del { color: var(--err-ink); background: color-mix(in oklab, var(--err-ink) 12%, transparent); }
.ut-fb { display: inline-flex; width: 14px; height: 14px; margin-left: 4px; color: var(--warn-ink); vertical-align: -2px; cursor: help; }
.ut-fb > svg { width: 14px; height: 14px; }
.ut-lc { display: inline-block; flex: none; width: 7px; height: 7px; border-radius: 999px; background: var(--warn-ink); }
.ut-result { font-size: var(--fs-small, 13px); color: var(--ink-3); white-space: nowrap; }
.ut-result[data-tone="warn"] { color: var(--warn-ink); }
.ut-result[data-tone="err"] { color: var(--err-ink); }

/* ---- Click-to-filter (owner decision 1, 点选下钻): "only this one" on a cell's hover or focus ----
   The button lies over the row right after the value (an overlay: nothing in the row moves, G7), hidden and not
   clickable until the cell is hovered or something in it has focus; the keyboard reaches it in its cell's order. */
.ut-pick { position: relative; display: inline-block; max-width: 100%; vertical-align: middle; }
.ut-pick__btn {
  all: unset; box-sizing: border-box; position: absolute; left: 100%; top: 50%; z-index: 6; margin-left: 6px;
  display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: var(--r-ctl);
  font-size: 12px; font-weight: var(--fw-medium); line-height: 1; white-space: nowrap; cursor: pointer;
  color: var(--accent-ink);
  background: linear-gradient(var(--accent-soft), var(--accent-soft)), var(--surface-elevated);
  box-shadow: 0 0 0 1px color-mix(in oklab, var(--accent) 22%, transparent), 0 2px 6px rgb(0 0 0 / 0.08);
  transform: translateY(-50%); opacity: 0; pointer-events: none;
}
/* The gap between the value and the button belongs to the button, so the pointer can cross it. */
.ut-pick__btn::before { content: ""; position: absolute; inset: -6px -2px -6px -8px; }
.ut-root td:hover .ut-pick__btn,
.ut-pick:focus-within .ut-pick__btn { opacity: 1; pointer-events: auto; }
.ut-pick__btn:hover { color: var(--ink-1); }
.ut-pick__btn.is-on { color: var(--ink-1); }
.ut-pick__btn:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
.ut-pick__icon { width: 12px; height: 12px; flex: none; }
@media (hover: none) { .ut-pick__btn { display: none; } }
/* In a frozen cell (the identity column, clipped at its edge while the table scrolls sideways, and narrower once the
   list is filtered) the button lies over the cell's own right end, so all of it and its pointer target stay inside
   the cell whatever its width (R18 fix: at 1280 the "clear" button's centre landed on the next cell). The sticky cell
   is the containing block. */
.ut-root td.sticky-col .ut-pick { position: static; }
.ut-root td.sticky-col .ut-pick__btn { left: auto; right: 4px; margin-left: 0; max-width: calc(100% - 8px); }
.ut-root td.sticky-col .ut-pick__btn::before { inset: -6px -2px; }
/* The phone's deleted mark under the address in the frozen cell. */
.ut-mark--below { margin-left: 0; margin-top: 2px; }

/* The keyboard's detail button on a mouse-first desktop (review item 16): it lies over the time cell, takes no room
   and no clicks (a row click is the mouse's way in), and when focused rings the time it opens, covering nothing. */
.usage-detail-quiet {
  all: unset; position: absolute; inset: -4px -6px; border-radius: var(--r-ctl); pointer-events: none;
}
.usage-detail-quiet:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 0; }
</style>
