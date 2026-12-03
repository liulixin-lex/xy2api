<template>
  <div :class="flat ? '' : 'card overflow-hidden max-md:-mx-4 max-md:rounded-none max-md:border-x-0'">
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
        reuse-rows
        :dimmed="dimmed"
        :loading="loading"
        :server-side-sort="serverSideSort"
        :sort="sort"
        :scroll-label="scrollLabel"
        :clickable-rows="rowOpen"
        @sort="(key, order) => $emit('sort', key, order)"
        @row-click="(row: AdminUsageLog) => rowOpen && $emit('open', row)"
      >
        <!--
          手机上第一列冻结为身份列：邮箱写全，放不下时先在 @ 前换行，点邮箱照旧看充值记录（伪元素把可点区域扩到 40px 高）；#编号和“已删除”在明细里。
          从 768px 起编号和“已删除”跟在邮箱后面，第一列照样冻结：768–1023px 最宽 240px，从 1024px 起最宽为表格可视宽度的 40%
          （DataTable 的 .table-identity-box），其余列留出横滑的空间。表格单元格是 nowrap，所以邮箱自己设正常换行、任意处断开，
          先在 @ 前换行，在本列里写全，不越出、不压到旁边的格子（审查 9 第 3 条）。密钥名同样。
        -->
        <template #cell-user="{ row }">
          <template v-if="identityKey === 'user'">
            <button
              v-if="row.user?.email"
              type="button"
              data-testid="usage-identity-user"
              class="relative block w-full text-left text-sm font-medium text-primary-600 before:absolute before:inset-x-0 before:-inset-y-3 before:content-[''] dark:text-primary-400"
              :title="row.user.email"
              @click.stop="$emit('userClick', row.user_id, row.user?.email)"
            ><span class="block whitespace-normal [overflow-wrap:anywhere] underline decoration-dashed underline-offset-2">{{ emailHead(row.user.email) }}<wbr />{{ emailAt(row.user.email) }}</span></button>
            <CellEmpty v-else />
          </template>
          <div v-else class="table-identity-box flex items-center text-sm max-lg:max-w-[240px]" data-testid="usage-user-cell">
            <button
              v-if="row.user?.email"
              type="button"
              data-testid="usage-user-email"
              class="relative min-w-0 whitespace-normal text-left font-medium text-primary-600 underline decoration-dashed underline-offset-2 [overflow-wrap:anywhere] before:absolute before:inset-x-0 before:-inset-y-3 before:content-[''] hover:text-primary-700 dark:text-primary-400 dark:hover:text-primary-300"
              :title="`${row.user.email}\n${word('admin.usage.clickToViewBalance')}`"
              @click.stop="$emit('userClick', row.user_id, row.user?.email)"
            >{{ emailHead(row.user.email) }}<wbr />{{ emailAt(row.user.email) }}</button>
            <CellEmpty v-else />
            <span v-if="row.user?.deleted_at" class="ml-1 inline-flex flex-none items-center rounded px-1 py-px text-xs font-medium leading-tight bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-400">
              {{ word('admin.usage.userDeletedBadge') }}
            </span>
            <span class="tx-3 ml-1 flex-none tabular-nums">#{{ row.user_id }}</span>
          </div>
        </template>

        <template #cell-api_key="{ row }">
          <TableIdentityCell v-if="identityKey === 'api_key' && row.api_key?.name" :primary="row.api_key.name" />
          <!-- Frozen (the user page's first column): the identity's share of the view from 1024px. Further right (the admin
               page) up to 320px, as the endpoint, so a long name never outgrows the room beside the frozen column. -->
          <span
            v-else-if="row.api_key?.name"
            class="tx-1 block whitespace-normal [overflow-wrap:anywhere] text-sm max-lg:max-w-[240px]"
            :class="columns[0]?.key === 'api_key' ? 'table-identity-box' : 'max-w-[320px]'"
            data-testid="usage-key-name"
          >{{ row.api_key.name }}</span>
          <CellEmpty v-else />
        </template>

        <template #cell-account="{ row }">
          <span class="inline-flex max-w-[220px] flex-wrap items-baseline whitespace-normal align-middle">
            <span v-if="row.account?.name" class="tx-1 min-w-0 [overflow-wrap:anywhere] text-sm">{{ row.account.name }}</span>
            <CellEmpty v-else />
            <!-- 后端 0.6.5 请求层：换号后成功的请求标"已救回"，换过号的标次数；与账号同一行 -->
            <span v-if="row.result === 2 || (row.switches ?? 0) > 0" class="ml-1.5 inline-flex flex-none gap-x-1.5 text-xs" data-testid="usage-request-marks">
              <span v-if="row.result === 2" class="text-amber-600 dark:text-amber-400">{{ word('admin.usage.resultRescued') }}</span>
              <span v-if="(row.switches ?? 0) > 0" class="tx-3">{{ t('admin.usage.switches', { n: row.switches }) }}</span>
            </span>
          </span>
        </template>

        <!--
          照改版前：12px，请求的模型一行，管理端发往上游的模型在下面用“↳”逐级缩进（映射链每级多缩一格），上游答回的模型不一致属
          少见的异常，再另起一行标出。用户端只写请求的模型（不推断、不显示上游映射），明细同样。
        -->
        <template #cell-model="{ row }">
          <div class="space-y-0.5 text-xs" data-testid="usage-model-cell">
            <div v-if="shownModelSteps(row).length > 1" class="space-y-0.5" data-testid="usage-model-steps">
              <div
                v-for="(step, i) in shownModelSteps(row)"
                :key="i"
                class="wrap-anywhere"
                :class="i === 0 ? 'tx-1 font-medium' : 'tx-3'"
                :style="i > 0 && isMappingChain(row) ? `padding-left: ${i * 0.75}rem` : ''"
              ><span v-if="i > 0" class="mr-0.5">↳</span>{{ step }}</div>
            </div>
            <span v-else class="tx-1 font-medium" data-testid="usage-model-steps">{{ row.model }}</span>
            <div
              v-if="isAdmin && hasModelAudit(row)"
              class="wrap-anywhere pl-3 text-[12px]"
              :class="isLikelyModelVariant(row) ? 'text-amber-600 dark:text-amber-400' : 'text-orange-600 dark:text-orange-400'"
              :title="modelAuditTitle(row, t)"
            >
              <span class="mr-1">↳ {{ word('usage.upstreamResponseModel') }}:</span>{{ row.upstream_response_model }}
              <span
                class="ml-1 inline-flex rounded px-1 py-px text-[12px] font-medium"
                :class="isLikelyModelVariant(row)
                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300'
                  : 'bg-orange-50 text-orange-700 dark:bg-orange-500/10 dark:text-orange-300'"
              >
                {{ isLikelyModelVariant(row) ? word('usage.modelVariant') : word('usage.modelMismatch') }}
              </span>
            </div>
          </div>
        </template>

        <template #cell-reasoning_effort="{ row }">
          <span data-testid="reasoning-effort-cell" class="whitespace-nowrap text-sm">
            <span class="tx-1" :class="{ 'font-medium': isAdmin && hasReasoningEffortMapping(row) }">{{ formatReasoningEffort(row.reasoning_effort) }}</span>
            <template v-if="isAdmin && hasReasoningEffortMapping(row)">
              <span class="tx-4 mx-1" aria-hidden="true">→</span>
              <span class="tx-3">{{ formatReasoningEffort(row.upstream_reasoning_effort) }}</span>
            </template>
          </span>
        </template>

        <!-- 两行“入站: … / 上游: …”（上游只有管理端有）。Round 11 D1: where the two are the same path (most rows), the path
             once under a label naming both, not the same path twice. -->
        <!-- Round 14 (column widths by measure): the endpoints' 90th percentile is about 220px, so the column stopped at 240px
             and a rarer, longer path wrapped inside it (the cell says it wraps: a table cell is nowrap, and before, a path
             longer than the cap ran over the next column). Round 17 raises the cap to 320px. -->
        <!-- Round 17 (owner: "入\n站:" and "streamGenerateCo\nntent"): each line is a label | path grid. The label never
             wraps or shrinks; the path breaks only after "/" or ":" (endpointParts), its next line hangs under the path,
             not the label; the cap fits production's longest common path "入站: /v1beta/models:streamGenerateContent" on
             one line (.ut-ep below). -->
        <template #cell-endpoint="{ row }">
          <div class="ut-ep text-xs" data-testid="usage-endpoint">
            <div v-if="showUpstreamEndpoint && sameEndpoint(row)" class="ut-ep__line tx-2">
              <span class="ut-ep__k tx-4">{{ word('usage.inbound') }} / {{ word('usage.upstream') }}:</span>
              <span class="ut-ep__v"><template v-for="(part, i) in endpointParts(row.inbound_endpoint)" :key="i"><wbr v-if="i > 0" /><span class="ut-ep__p">{{ part }}</span></template></span>
            </div>
            <template v-else>
            <div class="ut-ep__line tx-2">
              <span class="ut-ep__k tx-4">{{ word('usage.inbound') }}:</span>
              <span class="ut-ep__v"><template v-for="(part, i) in endpointParts(row.inbound_endpoint)" :key="i"><wbr v-if="i > 0" /><span class="ut-ep__p">{{ part }}</span></template></span>
            </div>
            <div v-if="showUpstreamEndpoint" class="ut-ep__line tx-2">
              <span class="ut-ep__k tx-4">{{ word('usage.upstream') }}:</span>
              <span class="ut-ep__v"><template v-for="(part, i) in endpointParts(row.upstream_endpoint)" :key="i"><wbr v-if="i > 0" /><span class="ut-ep__p">{{ part }}</span></template></span>
            </div>
            </template>
          </div>
        </template>

        <template #cell-group="{ row }">
          <div class="ut-group flex items-center gap-1.5">
            <!-- Round 11 (reference two): the group as one pill — its platform's icon, the name, the rate in its band. An
                 original group of a fallback has its name only (the row carries no more of it). -->
            <GroupBadge
              v-if="groupLabel(row, showFallbackOrigin)"
              :name="groupLabel(row, showFallbackOrigin)"
              :platform="servedGroupShown(row, showFallbackOrigin) ? row.group?.platform : undefined"
              :subscription-type="servedGroupShown(row, showFallbackOrigin) ? row.group?.subscription_type : undefined"
              :rate-multiplier="servedGroupShown(row, showFallbackOrigin) ? row.group?.rate_multiplier : undefined"
              always-show-rate
            />
            <CellEmpty v-else />
            <span
              v-if="crossGroup(row, showFallbackOrigin)"
              data-testid="usage-fallback-marker"
              class="text-xs text-amber-700 dark:text-amber-300"
              :title="word('admin.resilience.usage.fallbackTitle')"
            >
              {{ t('admin.resilience.usage.fallback', { group: row.group?.name || `#${row.group_id}` }) }}
            </span>
          </div>
        </template>

        <template #cell-stream="{ row }">
          <div class="flex items-center gap-1">
            <span data-testid="request-type-badge" class="cat-tag" :data-cat="categoryCat('requestType', resolveUsageRequestType(row))">
              {{ requestTypeLabel(row, word) }}
            </span>
            <span
              v-if="row.native_compaction_v2"
              data-testid="native-compaction-badge"
              class="cat-tag"
              data-cat="3"
            >
              {{ word('usage.nativeCompactionV2') }}
            </span>
          </div>
        </template>

        <!-- Round 13 (as upstream): every billing mode in its colour, by token too (utils/categoryTone.ts). -->
        <template #cell-billing_mode="{ row }">
          <span class="cat-tag" :data-cat="categoryCat('billingMode', getDisplayBillingMode(row))" data-testid="usage-billing-mode">
            {{ getBillingModeLabel(getDisplayBillingMode(row), word) }}
          </span>
        </template>

        <!--
          照改版前：输入（↓）/ 输出（↑）一行，缓存读取（天蓝）/ 写入（琥珀，带 1h、TTL 已改）一行，缓存读取占比、图片 Token
          各占一行；右侧小图标悬停看 Token 明细。数字等宽，整格靠右，各行的数字右缘对齐。
          Round 11 D1 (the lead's C3): the in / out arrows keep their shape in the quiet ink, the figures in the body ink.
          Round 11 review 6: the row's icons (here and the cost's ⓘ) are inline svgs, Icon.vue's paths and sizes, not Icon
          components: a sort or a page renders 100 rows at once, and four components a row were half of their mounts.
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
          <!-- Token 请求 -->
          <div v-else class="inline-flex items-center gap-1.5 align-middle" data-testid="usage-token-cell">
            <div class="space-y-1 text-sm tabular-nums">
              <div class="flex items-center justify-end gap-2">
                <div class="inline-flex items-center gap-1">
                  <svg class="tok-in h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75" data-testid="usage-token-in-arrow" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" /></svg>
                  <span class="tx-1">{{ row.input_tokens?.toLocaleString() || 0 }}</span>
                </div>
                <div class="inline-flex items-center gap-1">
                  <svg class="tok-out h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75" data-testid="usage-token-out-arrow" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 10l7-7m0 0l7 7m-7-7v18" /></svg>
                  <span class="tx-1">{{ row.output_tokens?.toLocaleString() || 0 }}</span>
                </div>
              </div>
              <div v-if="row.cache_read_tokens > 0 || row.cache_creation_tokens > 0" class="flex items-center justify-end gap-2">
                <div v-if="row.cache_read_tokens > 0" class="inline-flex items-center gap-1" data-testid="usage-cache-read">
                  <svg class="tok-cache h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" /></svg>
                  <span class="tok-cache-ink">{{ formatCacheTokens(row.cache_read_tokens) }}</span>
                </div>
                <div v-if="row.cache_creation_tokens > 0" class="inline-flex items-center gap-1" data-testid="usage-cache-creation">
                  <svg class="tok-cw h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                  <span class="tok-cw-ink">{{ formatCacheTokens(row.cache_creation_tokens) }}</span>
                  <span v-if="row.cache_creation_1h_tokens > 0" class="inline-flex items-center rounded px-1 py-px text-[12px] font-medium leading-tight bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-400">1h</span>
                  <span v-if="row.cache_ttl_overridden" class="inline-flex items-center whitespace-nowrap rounded px-1 py-px text-[12px] font-medium leading-tight bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-400">{{ word('usage.cacheTtlOverriddenLabel') }}</span>
                </div>
              </div>
              <div v-if="props.showCacheHitRate && hasUsageTokenMetrics(row)" class="flex items-center justify-end gap-2 text-xs" :title="word('usage.cacheHitRateHint')">
                <span data-testid="usage-cache-hit-rate" :aria-label="`${word('usage.cacheHitRate')}: ${formatCacheHitRate(row)}`" class="tok-cache-ink">{{ formatCacheHitRate(row) }}</span>
              </div>
              <div v-if="hasImageInputTokens(row)" class="flex items-center justify-end gap-2">
                <div class="inline-flex items-center gap-1">
                  <svg class="h-3.5 w-3.5 text-fuchsia-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                  <span class="font-medium text-fuchsia-600 dark:text-fuchsia-400">{{ row.image_input_tokens.toLocaleString() }}</span>
                </div>
              </div>
              <div v-if="hasImageOutputTokens(row)" class="flex items-center justify-end gap-2">
                <div class="inline-flex items-center gap-1">
                  <svg class="h-3.5 w-3.5 text-pink-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                  <span class="font-medium text-pink-600 dark:text-pink-400">{{ row.image_output_tokens.toLocaleString() }}</span>
                </div>
              </div>
            </div>
            <!-- Token Detail Tooltip（账单明细只有 usage 行才有；触屏没有悬停，明细在抽屉里）。Round 13 review 6: a button, as
                 the cost's ⓘ beside it, so the keyboard reaches it too: focus shows the tip, Escape and blur close it, and
                 :focus-visible takes the hint's blue. A click (or Enter) keeps it shown and does not open the row. -->
            <button
              v-if="!isUnbilled(row)"
              type="button"
              class="hint-host relative flex cursor-help rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [@media(hover:none)]:hidden"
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
              <div class="hint-disc flex h-4 w-4 items-center justify-center rounded-full">
                <svg class="hint-mark h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" /></svg>
              </div>
            </button>
          </div>
        </template>

        <!--
          第一行实付（绿色，长上下文标记在前）和 16px 小图标：悬停看费用明细，点击开档位明细；主指针是触屏时可点区放大到 40px，
          图标不变。第二行管理端的账号计费“A $…”（橙色）。金额等宽，两行右缘对齐。
        -->
        <template #cell-cost="{ row }">
          <!-- 无账单请求没有费用：显示 —，失败 / 取消的标上结果 -->
          <div v-if="isUnbilled(row) && row.actual_cost == null" class="tx-empty whitespace-nowrap text-sm" data-testid="usage-unbilled">
            —<span v-if="unbilledWord(row, t)" class="ml-1.5 text-xs">{{ unbilledWord(row, t) }}</span>
          </div>
          <div v-else class="inline-grid grid-cols-[auto_16px] items-center gap-x-1.5 gap-y-0.5 text-sm tabular-nums" data-testid="usage-cost-cell">
            <span class="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
              <span
                v-if="row.long_context_billing_applied"
                data-testid="long-context-billing-marker"
                :title="word('admin.usage.longContextPricingTooltip')"
                class="inline-flex items-center rounded px-1 py-px text-[12px] font-semibold leading-tight bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300"
              >{{ word('admin.usage.longContext') }}</span>
              <span class="amt-paid font-medium">{{ formatUsd(row.actual_cost, 6) }}</span>
            </span>
            <button
              type="button"
              class="hint-host hint-disc relative flex h-4 w-4 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:-inset-3 [@media(pointer:coarse)]:before:content-['']"
              :aria-label="word('usage.tierDetails.title')"
              aria-haspopup="dialog"
              data-testid="usage-tier-details"
              @mouseenter="showTooltip($event, row)"
              @mouseleave="hideTooltip"
              @click.stop="hideTooltip(); tierDetailRow = row"
            >
              <svg class="hint-mark h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" /></svg>
            </button>
            <span v-if="showAccountBilling && row.account_rate_multiplier != null" data-testid="usage-account-billed" class="amt-account whitespace-nowrap text-right text-[12px]">
              A {{ formatUsd(accountBilled(row), 6) }}
            </span>
          </div>
        </template>

        <!--
          左侧色条上端按首字分档，下端按耗时分档。管理端四行：等待（端到端首输出，灰色）、首字、耗时（末次尝试，分档着色）、
          TPS（不着色），标签悬停说明口径；用户端：首字、总耗时、平均 TPS。列靠左（表头在色条上方），值等宽、在格内右对齐。
        -->
        <template #cell-latency="{ row }">
          <div class="inline-flex items-stretch gap-2 align-middle" data-testid="usage-latency-cell">
            <span
              class="w-1 shrink-0 rounded-full"
              :class="latencyBarClasses(row)"
              aria-hidden="true"
            ></span>
            <div class="grid grid-cols-[max-content_max-content] items-baseline gap-x-2 gap-y-0.5 text-left text-xs [&>span:nth-child(even)]:text-right">
              <template v-if="showEndToEnd">
                <span class="tx-4" :title="word('usage.latencyEndToEndHint')">{{ word('usage.latencyWaitShort') }}</span>
                <span v-if="row.end_to_end_first_output_ms != null" data-testid="usage-latency-e2e" class="tx-3 tabular-nums">{{ formatLatency(row.end_to_end_first_output_ms) }}</span>
                <span v-else data-testid="usage-latency-e2e" class="tx-empty cursor-help" :title="word('usage.latencyEndToEndUnknownHint')">{{ word('usage.latencyUnknown') }}</span>
                <span class="tx-4" :title="word('usage.latencyLastAttemptHint')">{{ word('usage.latencyFirstToken') }}</span>
                <span v-if="row.first_token_ms != null" data-testid="usage-latency-last-attempt" class="font-medium tabular-nums" :class="LATENCY_TEXT_CLASSES[firstTokenSeverity(row.first_token_ms)]">{{ formatLatency(row.first_token_ms) }}</span>
                <span v-else data-testid="usage-latency-last-attempt" class="tx-empty cursor-help" :title="word('usage.latencyLastAttemptUnknownHint')">{{ word('usage.latencyUnknown') }}</span>
              </template>
              <template v-else>
                <span class="tx-4">{{ word('usage.latencyFirstToken') }}</span>
                <span v-if="row.first_token_ms != null" data-testid="usage-latency-first-token" class="font-medium tabular-nums" :class="LATENCY_TEXT_CLASSES[firstTokenSeverity(row.first_token_ms)]">{{ formatLatency(row.first_token_ms) }}</span>
                <span v-else data-testid="usage-latency-first-token" class="tx-empty">—</span>
              </template>
              <span class="tx-4" :title="showEndToEnd ? word('usage.latencyLastAttemptDurationHint') : undefined">{{ showEndToEnd ? word('usage.duration') : word('usage.latencyDuration') }}</span>
              <span data-testid="usage-latency-duration" class="font-medium tabular-nums" :class="row.duration_ms == null ? 'tx-empty' : LATENCY_TEXT_CLASSES[durationSeverity(row.duration_ms)]">{{ formatLatency(row.duration_ms) }}</span>
              <template v-if="props.showTokenSpeed && hasUsageTokenMetrics(row)">
                <span class="tx-4" :title="showEndToEnd ? word('usage.outputTpsHint') : undefined">{{ showEndToEnd ? word('usage.outputTpsShort') : word('usage.outputTps') }}</span>
                <span data-testid="usage-token-speed" class="tx-2 whitespace-nowrap tabular-nums" :title="showEndToEnd ? word('usage.outputTpsHint') : undefined">{{ formatTokenSpeed(row) }}</span>
              </template>
            </div>
          </div>
        </template>

        <!--
          时间（今年省略年份）。1024 以下“明细”在右侧冻结的 44px 列里（与账号页“⋯”同一做法），不用横滑到最后一列；从 1024px 起
          主指针是触屏（没有悬停）时时间旁一个“明细”按钮。鼠标为主的电脑（带触摸屏的也算）和改版前一样没有“明细”：四列的细项都在
          格子和悬停里，档位明细从费用的小图标点开。点按、Enter、Space 都打开同一个明细对话框。
        -->
        <template #cell-created_at="{ row, value }">
          <div class="relative flex items-center gap-3 whitespace-nowrap">
            <span class="tx-3 text-sm tabular-nums">{{ formatListDateTime(value) }}</span>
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

        <template #cell-request_id="{ row }">
          <div v-if="row.request_id" class="flex max-w-[200px] items-center gap-1.5">
            <span class="tx-3 wrap-anywhere font-mono text-xs">
              {{ row.request_id }}
            </span>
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
          <div v-if="row.upstream_request_id" class="flex max-w-[200px] items-center gap-1.5">
            <span class="tx-3 wrap-anywhere font-mono text-xs">
              {{ row.upstream_request_id }}
            </span>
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

        <template #cell-user_agent="{ row }">
          <span v-if="row.user_agent" class="tx-3 block max-w-[320px] wrap-anywhere text-xs">{{ row.user_agent }}</span>
          <CellEmpty v-else />
        </template>

        <!-- IP 和归属地查询同一行 -->
        <template #cell-ip_address="{ row }">
          <div v-if="row.ip_address" class="flex items-center gap-2">
            <span class="tx-3 text-sm font-mono">{{ row.ip_address }}</span>
            <IpGeoCell :ip="row.ip_address" class="!mt-0" />
          </div>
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
import { formatImageBillingSize, hasImageInputTokens, hasImageOutputTokens } from '@/utils/imageUsage'
import { formatCacheTokens } from '@/utils/formatters'
import { formatCacheHitRate, formatTokenSpeed, hasUsageTokenMetrics } from '@/utils/usageMetrics'
import { resolveUsageRequestType } from '@/utils/usageRequestType'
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
  hasReasoningEffortMapping,
  isLikelyModelVariant,
  isUnbilled,
  modelAuditTitle,
  modelSteps,
  requestTypeLabel,
  unbilledWord,
} from './usageRow'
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
  ipToolbarTo: undefined
})
const emit = defineEmits<{
  userClick: [userID: number, email?: string]
  sort: [key: string, order: 'asc' | 'desc']
  ipGeoBatchFailed: []
  open: [row: AdminUsageLog]
}>()
const { t } = useI18n()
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
const showAccountBilling = props.showAccountBilling
const showUpstreamEndpoint = props.showUpstreamEndpoint

/** The request went upstream on the path it came in on (both known): the cell writes it once. */
function sameEndpoint(row: AdminUsageLog): boolean {
  const inbound = row.inbound_endpoint?.trim()
  return !!inbound && inbound === row.upstream_endpoint?.trim()
}
/**
 * Round 17: an endpoint path in the pieces it may break between, each ending in "/" or ":" (the cell puts a <wbr>
 * between them): "/v1beta/models:streamGenerateContent" → "/v1beta/", "models:", "streamGenerateContent". The leading
 * "/" stays on its first piece, so a line never ends in a lone slash. An unknown path is "—".
 */
function endpointParts(path: string | null | undefined): string[] {
  const p = path?.trim()
  if (!p) return ['—']
  const parts = p.split(/(?<=[/:])/)
  if (parts.length > 1 && parts[0] === '/') parts.splice(0, 2, `/${parts[1]}`)
  return parts
}
const showFallbackOrigin = computed(() => props.showFallbackOrigin)
const ipGeoBatchLoading = ref(false)
/** An e-mail in the narrow frozen column breaks before its "@" first ("name" over "@domain"), not mid-word. */
const emailHead = (email: string) => (email.indexOf('@') > 0 ? email.slice(0, email.indexOf('@')) : email)
const emailAt = (email: string) => (email.indexOf('@') > 0 ? email.slice(email.indexOf('@')) : '')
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
defineExpose({ isAtTop, scrollToTop })

const rowKey = (row: AdminUsageLog) => `${row.source ?? 'usage'}:${row.id}`

const showIpGeoToolbar = computed(() => props.columns.some((col) => col.key === 'ip_address'))

/**
 * Below 768px the table's first column is frozen as the identity column (the shared table layout): the admin page's
 * user, the user page's API key. Its cell becomes the two-line identity cell; from 768px the cells stay as they are.
 */
const { phone, desktop } = useTableViewport()
const identityKey = computed(() => (phone.value ? props.columns[0]?.key ?? null : null))
/**
 * Below 1024px a 44px "Details" column frozen on the right (the table's actions column, as the accounts list's "⋯"), so
 * a row's detail is one tap away without scrolling to the time; from 1024px the button sits beside the time.
 */
const tableColumns = computed<Column[]>(() =>
  desktop.value
    ? props.columns
    : [...props.columns, { key: 'actions', label: t('usage.requestDetail.button'), class: 'w-11 min-w-11 !px-0 text-center' }]
)
/** A mouse-first computer (a touch screen beside the mouse included): no "Details" beside the time, as before the plan. */
const mouseFirst = useMediaQuery('(hover: hover) and (pointer: fine)')
const isAdmin = computed(() => props.viewer === 'admin')
/** The model steps a page may show: the admin page the whole mapping, the user page the model asked for. */
const shownModelSteps = (row: AdminUsageLog) => (isAdmin.value ? modelSteps(row) : [row.model])
/** The steps come from the mapping chain (each step one more indent), not just requested and upstream. */
const isMappingChain = (row: AdminUsageLog) => !!row.model_mapping_chain?.includes('→')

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

// The table reuses its rows (round 11, G4): after a sort, a page or new rows, the icon a tip was shown for may hold
// another record, so the tips go; pointing at an icon again shows its record's.
watch(
  () => props.data,
  () => {
    if (tooltipVisible.value) hideTooltip()
    if (tokenTooltipVisible.value) hideTokenTooltip()
  }
)
</script>

<style>
/* Round 11: the group pill (GroupBadge) — a long name wraps inside the pill (the cell is nowrap), the rate block keeps
   its line, so the cell never runs into the next one. */
.ut-group {
  max-width: 240px;
  white-space: normal;
}
.ut-group .group-badge {
  max-width: 100%;
}
.ut-group .group-badge__name {
  min-width: 0;
}
.ut-group .group-badge__label {
  flex: none;
}
/* Round 17: the endpoint cell. One grid for its lines (each line `display: contents`), so the label column is as wide
   as its longest label and the paths start together; a path's next line hangs under the path. The label is nowrap and
   never shrinks; the path breaks only at its <wbr>s (after "/" or ":"), and only a single piece wider than the whole
   column breaks inside (break-word, never `anywhere`, which would let the column shrink to a character). 320px holds
   "入站: /v1beta/models:streamGenerateContent" (278px measured at the table's 13px, 1920 and 1440), "Inbound: …"
   (299px) and "入站 / 上游: …" (315px) on one line. */
.ut-ep {
  display: grid;
  grid-template-columns: max-content auto;
  gap: 4px;
  max-width: 320px;
  min-width: min-content;
  white-space: normal;
}
.ut-ep__line {
  display: contents;
}
.ut-ep__k {
  white-space: nowrap;
}
.ut-ep__v {
  min-width: 0;
}
/* Review (round 17): each piece between the delimiters is one unbreakable run, so a line breaks only at the <wbr>s —
   never at a hyphen inside a piece ("…-regional-|stream-…"). The cell grows past its 320px only when one piece alone is
   longer than that (min-width: min-content on .ut-ep wins over its max-width). */
.ut-ep__p {
  white-space: nowrap;
}
/* The keyboard's detail button on a mouse-first desktop (review item 16): it lies over the time cell, takes no room
   and no clicks (a row click is the mouse's way in), and when focused rings the time it opens, covering nothing. */
.usage-detail-quiet {
  all: unset; position: absolute; inset: -4px -6px; border-radius: var(--r-ctl); pointer-events: none;
}
.usage-detail-quiet:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 0; }
</style>
