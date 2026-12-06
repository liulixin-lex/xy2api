<template>
  <div
    ref="rootRef"
    class="table-page-layout"
    :class="{
      'mobile-mode': isMobile && !tableLayout,
      'table-page-layout--table': tableLayout,
      'table-page-layout--region': tableLayout && region
    }"
  >
    <!-- 固定区域：操作按钮 -->
    <div v-if="$slots.actions" class="layout-section-fixed">
      <slot name="actions" />
    </div>

    <!-- 固定区域：搜索和过滤器 -->
    <div v-if="$slots.filters" class="layout-section-fixed">
      <slot name="filters" />
    </div>

    <!-- 滚动区域：表格 -->
    <div class="layout-section-scrollable">
      <div class="paper table-scroll-container">
        <slot name="table" />
      </div>
    </div>

    <!-- 固定区域：分页器 -->
    <div v-if="$slots.pagination" class="layout-section-fixed">
      <slot name="pagination" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, provide, ref } from 'vue'
import { useTableViewport } from '@/composables/useTableViewport'
import { TABLE_REGION_KEY, useTableRegion } from './tableRegion'

const props = defineProps<{
  /**
   * The table layout (mobile list plan): the table keeps its card frame on a tablet
   * and a desktop and runs edge to edge on a phone. While the table region fits (useTableRegion: tall enough, room
   * for the header and a row after the toolbar, tags, bulk bar and pagination) the page fills the visible height and
   * only the region scrolls, both ways under its sticky header; otherwise the whole page scrolls. At every width.
   */
  tableLayout?: boolean
  /** With `tableLayout`: the whole page always scrolls, never the table region on its own. */
  pageScroll?: boolean
}>()

const rootRef = ref<HTMLElement | null>(null)
const { desktop } = useTableViewport()
const isMobile = computed(() => !desktop.value)
const { region } = useTableRegion(rootRef, () => !!props.tableLayout && !props.pageScroll)
// The table layout windows rows only in the bounded region; the cards layout keeps its desktop rule (from 1024px).
provide(TABLE_REGION_KEY, computed(() => (props.tableLayout ? region.value : desktop.value)))
</script>

<style scoped>
@reference "../../style.css";

/* 桌面端：Flexbox 布局 */
.table-page-layout {
  @apply flex flex-col gap-6;
}

/* 从 1024px 起页面定高：视口减去外壳在内容上下占的高度（--shell-top：外边距、浮条、浮条下的留白；--shell-bottom：底部留白，
   见 theme/app.css 与 shellLayout.ts），表格在容器内滚动、表头吸顶。1024 以下不定高：页面自然滚动，浮条始终吸顶（7n-2） */
@media (min-width: 1024px) {
  .table-page-layout:not(.table-page-layout--table) {
    height: calc(100vh - var(--shell-top) - var(--shell-bottom));
  }
}

.layout-section-fixed {
  @apply flex-shrink-0;
}

.layout-section-scrollable {
  @apply flex-1 min-h-0 flex flex-col;
  /* Round 20 triage 2: with reduced motion every element eases every property for 0.01ms (styles/motion.css), and this
     section's flex changes with the mode (none on the page, 1 1 0% in the region). Its first frame in the region then
     had no room (flex-grow 0: the table's box 0px tall), useTableRegion measured that frame, found no room and went back
     to the page, which found room again: the accounts page switched every frame (1280–1536 px with layout scrollbars,
     2,400 switches in 10 s). A layout box never animates. */
  transition-property: none;
}

/* 表格滚动容器是一张纸（theme/shell.css、fx-space.css 的 .paper：直角、无框线、宽柔阴影、四角渐隐短线）。
   relative：「有 N 条变动」提示（PendingChangesPill）在宽屏以它为定位框，落在表头带内 */
.table-scroll-container {
  @apply relative flex flex-col overflow-hidden h-full;
}

.table-scroll-container :deep(.table-wrapper) {
  @apply flex-1 overflow-x-auto overflow-y-auto;
  /* 确保横向滚动条显示在最底部 */
  scrollbar-gutter: stable;
}

.table-scroll-container :deep(table) {
  @apply w-full;
  min-width: max-content; /* 关键：确保表格宽度根据内容撑开，从而触发横向滚动 */
  display: table; /* 使用标准 table 布局以支持 sticky 列 */
}

.table-scroll-container :deep(tbody) {
  /* 保持默认 table-row-group 显示，不使用 block */
}

/* 行线、表头的分隔线由 DataTable 画（两端渐隐），这里只给格子留白和字 */
.table-scroll-container :deep(th) {
  @apply px-5 py-3 text-left font-medium;
}

.table-scroll-container :deep(td) {
  @apply px-5 py-4 text-fg-primary;
  font-size: var(--fs-small);
}
/* Round 18 (G2): DataTable's extra gap between data columns (fitGaps: --dt-gap-half a side) on this padding. :where keeps
   these as light as the two rules above, so a page's own cell padding (the list desk, the accounts table) still wins. */
.table-scroll-container :deep(:is(th, td):where(.dt-gl)) {
  padding-left: calc(1.25rem + var(--dt-gap-half, 0px));
}
.table-scroll-container :deep(:is(th, td):where(.dt-gr)) {
  padding-right: calc(1.25rem + var(--dt-gap-half, 0px));
}

/* The table layout (mobile list plan). Sections 12px apart below 1024px. In the bounded region the page is the visible
   height less the shell above and below the content (--shell-top, --shell-bottom): dvh follows the browser's address
   bar, vh is the fallback. The table region alone scrolls; nothing outside it does. Without the region
   (useTableRegion) the page scrolls as a whole and the table takes its content's height. */
.table-page-layout--table:not(.table-page-layout--region) .layout-section-scrollable {
  flex: none;
}
.table-page-layout--region {
  height: calc(100vh - var(--shell-top) - var(--shell-bottom));
  height: calc(100dvh - var(--shell-top) - var(--shell-bottom));
}
@media (max-width: 1023px) {
  .table-page-layout--table {
    gap: 12px;
  }
}
/* A phone: the table runs to the screen's edges, without the card's rounded frame. */
@media (max-width: 767px) {
  .table-page-layout--table .table-scroll-container {
    margin-inline: calc(-1 * var(--gutter));
    border-inline: 0;
    border-radius: 0;
    box-shadow: none;
  }
}

/* 移动端：恢复正常滚动；各区之间按原型收紧到 12px */
.table-page-layout.mobile-mode {
  @apply gap-3;
}

.table-page-layout.mobile-mode .table-scroll-container {
  @apply h-auto overflow-visible border-none shadow-none bg-transparent;
}
/* 卡片列表不是一张纸：不画纸角和纸边 */
.table-page-layout.mobile-mode .table-scroll-container::before,
.table-page-layout.mobile-mode .table-scroll-container::after {
  display: none;
}

.table-page-layout.mobile-mode .layout-section-scrollable {
  @apply flex-none min-h-fit;
}

.table-page-layout.mobile-mode .table-scroll-container :deep(table) {
  @apply flex-none;
  display: table;
  min-width: 100%;
}
</style>
