<template>
  <div
    class="pager-bar flex items-center justify-between px-4 py-3 sm:px-6"
  >
    <!-- Below 1024px (spec 8.6): page size, then previous, page / pages and next on one row -->
    <div class="flex min-w-0 flex-1 items-center justify-between gap-3 lg:hidden" data-test="pagination-compact">
      <div v-if="showPageSizeSelector" class="page-size-select w-20">
        <Select
          :model-value="perPage"
          :options="pageSizeSelectOptions"
          :aria-label="t('pagination.perPage')"
          @update:model-value="handlePageSizeChange"
        />
      </div>
      <div class="ml-auto flex items-center gap-1">
        <button
          type="button"
          class="pager-icon-btn inline-flex h-10 w-10 items-center justify-center disabled:cursor-not-allowed"
          :disabled="page === 1"
          :aria-label="t('pagination.previous')"
          @click="goToPage(page - 1)"
        >
          <Icon name="chevronLeft" size="md" />
        </button>
        <span class="pager-text whitespace-nowrap px-1 text-sm" data-test="pagination-page">
          {{ totalExact ? t('pagination.pageOf', { page, total: totalPages }) : t('pagination.pageOnly', { page }) }}
        </span>
        <button
          type="button"
          class="pager-icon-btn inline-flex h-10 w-10 items-center justify-center disabled:cursor-not-allowed"
          :disabled="page === totalPages"
          :aria-label="t('pagination.next')"
          @click="goToPage(page + 1)"
        >
          <Icon name="chevronRight" size="md" />
        </button>
      </div>
    </div>

    <div ref="wideRef" class="pager-wide hidden min-w-0 lg:flex lg:flex-1 lg:items-center lg:justify-between" :class="{ 'pager-wide--wrap': wrapRow }">
      <!-- Desktop pagination info -->
      <div class="flex items-center space-x-3">
        <!-- "第 1–20 条，共 74 条 · 每页 [20]" (mobile list plan, copy); "第 1–20 条" when the total is not exact -->
        <p class="pager-text whitespace-nowrap text-sm tabular-nums" data-test="pagination-range">
          {{ rangeText }}
        </p>

        <!-- Page size selector -->
        <div v-if="showPageSizeSelector" class="flex items-center space-x-2">
          <span class="pager-text whitespace-nowrap text-sm"
            ><span aria-hidden="true">· </span>{{ t('pagination.perPage') }}</span
          >
          <div class="page-size-select w-20 shrink-0">
            <Select
              :model-value="perPage"
              :options="pageSizeSelectOptions"
              :aria-label="t('pagination.perPage')"
              @update:model-value="handlePageSizeChange"
            />
          </div>
        </div>

        <div v-if="showJump" class="flex items-center space-x-2">
          <span class="pager-text text-sm">{{ t('pagination.jumpTo') }}</span>
          <input
            v-model="jumpPage"
            type="number"
            min="1"
            :max="totalPages"
            class="pager-jump input w-20 text-sm"
            :placeholder="t('pagination.jumpPlaceholder')"
            @keyup.enter="submitJump"
          />
          <button type="button" class="pager-jump btn btn-ghost btn-sm" @click="submitJump">
            {{ t('pagination.jumpAction') }}
          </button>
        </div>
      </div>

      <!-- Desktop pagination buttons -->
      <nav
        class="pager-nav relative z-0 inline-flex"
        aria-label="Pagination"
      >
        <!-- Previous button -->
        <button
          @click="goToPage(page - 1)"
          :disabled="page === 1"
          class="pager-btn relative inline-flex items-center pager-btn--icon disabled:cursor-not-allowed"
          :aria-label="t('pagination.previous')"
        >
          <Icon name="chevronLeft" size="md" />
        </button>

        <!-- Page numbers; a run of skipped pages is a quiet glyph between them, not a button -->
        <template v-for="(pageNum, index) in visiblePages" :key="`${pageNum}-${index}`">
          <span v-if="pageNum === GAP" class="pager-gap" aria-hidden="true" data-test="pagination-gap">
            <Icon name="more" size="sm" />
          </span>
          <button
            v-else
            type="button"
            :class="['pager-btn relative inline-flex items-center', pageNum === page && 'is-cur']"
            :aria-label="t('pagination.goToPage', { page: pageNum })"
            :aria-current="pageNum === page ? 'page' : undefined"
            @click="goToPage(pageNum)"
          >
            {{ pageNum }}
          </button>
        </template>

        <!-- Next button -->
        <button
          @click="goToPage(page + 1)"
          :disabled="page === totalPages"
          class="pager-btn relative inline-flex items-center pager-btn--icon disabled:cursor-not-allowed"
          :aria-label="t('pagination.next')"
        >
          <Icon name="chevronRight" size="md" />
        </button>
      </nav>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import Select from './Select.vue'
import { getConfiguredTablePageSizeOptions, normalizeTablePageSize } from '@/utils/tablePreferences'
import { setPersistedPageSize } from '@/composables/usePersistedPageSize'
import { useMediaQuery } from '@vueuse/core'

const i18n = useI18n()
const { t } = i18n
/** Counts with thousands separators ("1,234"), in the page's language. */
const formatCount = (value: number) => value.toLocaleString(i18n.locale?.value)

interface Props {
  total: number
  page: number
  pageSize: number
  showPageSizeSelector?: boolean
  showJump?: boolean
  /**
   * Whether `total` is the exact count (default). False for a list that counts only as far as it needs: its total is
   * "the end of this page, plus one" when there is a next page. Then the range reads "第 1–20 条" / "1–20" and the
   * narrow line "第 2 页" / "Page 2", with no total; the page buttons and "next" still go by `total`.
   */
  totalExact?: boolean
  /**
   * The most a page holds where the list's API caps it (review 11, G1 #1: the risk records serve at most 100): larger
   * configured sizes are not offered, and a size above it counts as it.
   */
  maxPageSize?: number
}

interface Emits {
  (e: 'update:page', page: number): void
  (e: 'update:pageSize', pageSize: number): void
}

const props = withDefaults(defineProps<Props>(), {
  showPageSizeSelector: true,
  showJump: false,
  totalExact: true
})

const emit = defineEmits<Emits>()

/** The list's own cap, when it has one (maxPageSize). */
const capOf = (size: number) => (props.maxPageSize && props.maxPageSize > 0 ? Math.min(size, props.maxPageSize) : size)
/** The page size the range and the paging go by: the one given, no more than the cap. */
const perPage = computed(() => capOf(props.pageSize))

const totalPages = computed(() => Math.ceil(props.total / perPage.value))

const fromItem = computed(() => {
  if (props.total === 0) return 0
  return (props.page - 1) * perPage.value + 1
})

const toItem = computed(() => {
  const to = props.page * perPage.value
  return to > props.total ? props.total : to
})

/** The wide row's range: "第 1–20 条，共 74 条", or "第 1–20 条" when the total is not exact. */
const rangeText = computed(() =>
  props.totalExact
    ? t('pagination.range', { from: formatCount(fromItem.value), to: formatCount(toItem.value), total: formatCount(props.total) })
    : t('pagination.rangeOpen', { from: formatCount(fromItem.value), to: formatCount(toItem.value) })
)

// The current page size is always one of the choices (round 11, from P3): a size the request or a saved preference
// carries that the configured list lacks (12) would otherwise leave the select on its placeholder ("Select").
// Above a list's cap (maxPageSize) a size is not offered: the cap itself is, in its place.
const pageSizeSelectOptions = computed(() => {
  const current = Number(props.pageSize)
  const options = Array.from(
    new Set(
      [
        ...getConfiguredTablePageSizeOptions(),
        normalizeTablePageSize(props.pageSize),
        ...(Number.isInteger(current) && current > 0 ? [current] : [])
      ].map(capOf)
    )
  ).sort((a, b) => a - b)

  return options.map((size) => ({
    value: size,
    label: String(size)
  }))
})

const jumpPage = ref('')

/**
 * Pages shown either side of the current one in the wide row: 2, fewer where the row is too narrow for them (an iPad
 * at 1024px with thousands of pages), down to 0 (first, current, last).
 */
const siblings = ref(2)
/** Even with none either side the pages do not fit beside the range: they take a line of their own. */
const wrapRow = ref(false)
const wideRef = ref<HTMLElement | null>(null)
/** The row runs past its edge: its range and page size keep one line and their width, so a tight row overflows. */
const tooTight = (row: HTMLElement) => row.scrollWidth > row.clientWidth + 1

/** A run of skipped pages between two page buttons */
const GAP = 'gap' as const
const visiblePages = computed(() => {
  const pages: Array<number | typeof GAP> = []
  const around = siblings.value
  const maxVisible = around * 2 + 3
  const total = totalPages.value

  if (total <= maxVisible) {
    // Show all pages if total is small
    for (let i = 1; i <= total; i++) {
      pages.push(i)
    }
  } else {
    // Always show first page
    pages.push(1)

    const start = Math.max(2, props.page - around)
    const end = Math.min(total - 1, props.page + around)

    // Add ellipsis before if needed
    if (start > 2) {
      pages.push(GAP)
    }

    // Add middle pages
    for (let i = start; i <= end; i++) {
      pages.push(i)
    }

    // Add ellipsis after if needed
    if (end < total - 1) {
      pages.push(GAP)
    }

    // Always show last page
    pages.push(total)
  }

  return pages
})

/**
 * Below 1024px the wide row is hidden (the narrow row shows no page buttons): nothing to fit, and reading its width
 * would still lay the page out in the frame a new list arrives in (round 11, P2: 130ms on a 980t profile). The media
 * query is read, not the layout.
 */
const narrowViewport = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !window.matchMedia('(min-width: 1024px)').matches

/** Shows as many pages around the current one as the wide row holds without running past its edge. */
let fitting = false
let fitAgain = false
async function fitPages() {
  if (fitting) {
    fitAgain = true
    return
  }
  fitting = true
  try {
    do {
      fitAgain = false
      siblings.value = 2
      wrapRow.value = false
      if (narrowViewport()) continue
      await nextTick()
      const row = wideRef.value
      // Hidden below 1024px (the narrow row shows no page buttons).
      if (!row || !row.clientWidth) continue
      while (siblings.value > 0 && tooTight(row)) {
        siblings.value--
        await nextTick()
      }
      if (tooTight(row)) wrapRow.value = true
    } while (fitAgain)
  } finally {
    fitting = false
  }
}
/*
 * Round 19 (P1, the owner: "刷新和滚动流畅丝滑，毫无卡顿"): the row is fitted only when what it holds can change: its width,
 * the pages (the page, the page count, the page size), the range's text up to its digits (tabular figures: "共 12,345"
 * and "共 12,350" are as wide), the pointer, the language and the fonts. A live refresh that only moves the total by a
 * few records measures nothing (round 18 measured the row in a frame after every refresh: ~90ms of forced layout on a
 * full usage page). The fit runs in the ResizeObserver's report, after the browser's own layout, so its first read lays
 * nothing out; a change noticed elsewhere observes the row's parent again, which makes it report after the next
 * layout. The fit's own changes (pages dropped, the pages on a line of their own) are not part of the shape: they never
 * ask for another fit.
 */
const coarse = useMediaQuery('(pointer: coarse)')
const shape = computed(() =>
  [props.page, totalPages.value, perPage.value, props.showJump, props.showPageSizeSelector, coarse.value, rangeText.value.replace(/\d/g, '0')].join('|')
)
let observer: ResizeObserver | null = null
let lastWidth = -1
let fitWanted = false
/** Without a ResizeObserver (an old browser): the next frame, with that frame's layout (one measure however many ask). */
let fitFrame = 0
function fitSoon() {
  if (fitFrame) return
  fitFrame = requestAnimationFrame(() => {
    fitFrame = 0
    void fitPages()
  })
}
function refit() {
  const parent = wideRef.value?.parentElement
  if (!observer || !parent) return fitSoon()
  fitWanted = true
  observer.unobserve(parent)
  observer.observe(parent)
}
watch(shape, refit)
const fonts = typeof document !== 'undefined' ? document.fonts : undefined
onMounted(() => {
  const parent = wideRef.value?.parentElement
  fonts?.addEventListener?.('loadingdone', refit)
  if (typeof ResizeObserver === 'undefined' || !parent) return fitSoon()
  // Its width only: fewer pages can change the row's height (a line of its own on touch), which must not refit. The
  // first report (the observation itself) makes the first fit.
  observer = new ResizeObserver(([entry]) => {
    const width = entry?.contentRect ? Math.round(entry.contentRect.width) : Number.NaN
    const moved = Number.isNaN(width) || width !== lastWidth
    if (!Number.isNaN(width)) lastWidth = width
    if (!moved && !fitWanted) return
    fitWanted = false
    void fitPages()
  })
  fitWanted = true
  observer.observe(parent)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  fonts?.removeEventListener?.('loadingdone', refit)
  if (fitFrame) cancelAnimationFrame(fitFrame)
})

const goToPage = (newPage: number) => {
  if (newPage >= 1 && newPage <= totalPages.value && newPage !== props.page) {
    emit('update:page', newPage)
  }
}

const handlePageSizeChange = (value: string | number | boolean | null) => {
  if (value === null || typeof value === 'boolean') return
  const newPageSize = capOf(normalizeTablePageSize(typeof value === 'string' ? parseInt(value, 10) : value))
  setPersistedPageSize(newPageSize)
  emit('update:pageSize', newPageSize)
}

const submitJump = () => {
  const value = String(jumpPage.value).trim()
  if (!value) return
  const pageNum = Number.parseInt(value, 10)
  if (Number.isNaN(pageNum)) return
  const nextPage = Math.min(Math.max(pageNum, 1), totalPages.value)
  jumpPage.value = ''
  goToPage(nextPage)
}
</script>

<style scoped>
@reference "../../style.css";

/* The prototype's pager (theme/kit.css .pager, .pg): a recessed strip, no box borders; page buttons are capsules in
   ink, the current one the segmented control's ink thumb; arrows fade when they cannot go. */
.pager-bar {
  background-color: var(--sp-recede, var(--surface-base));
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.pager-text {
  color: var(--ink-2);
}
.pager-nav {
  align-items: center;
  gap: 2px;
}
.pager-btn {
  min-width: 30px;
  height: 30px;
  padding: 0 8px;
  justify-content: center;
  border: 0;
  border-radius: var(--btn-radius);
  background: transparent;
  color: var(--ink-2);
  font-size: var(--fs-small);
  font-variant-numeric: tabular-nums;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}
.pager-btn::after {
  content: '';
  position: absolute;
  inset: -7px 0;
}
.pager-btn--icon {
  padding: 0;
}
.pager-btn:hover:not(:disabled):not(.is-cur),
.pager-icon-btn:hover:not(:disabled) {
  background-color: var(--surface-hover);
  color: var(--ink-1);
}
.pager-btn.is-cur {
  background: var(--seg-thumb-bg, var(--ink-1));
  color: var(--seg-thumb-ink, var(--ink-inverse));
  cursor: default;
}
.pager-btn:disabled {
  color: var(--ink-4);
}
.pager-gap {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 30px;
  color: var(--ink-4);
}
.pager-btn--icon:disabled,
.pager-icon-btn:disabled {
  opacity: 0.45;
}
.pager-btn:focus-visible,
.pager-icon-btn:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.pager-icon-btn {
  border-radius: var(--btn-radius);
  color: var(--ink-2);
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.page-size-select :deep(.select-trigger) {
  @apply px-3 py-1.5 text-sm;
}
/* Too narrow for the pages even with none either side of the current one (1024px, thousands of pages): they take a
   line of their own, on the right. Touch does so first (below). */
.pager-wide--wrap {
  flex-wrap: wrap;
  gap: 8px 16px;
}
.pager-wide--wrap > .pager-nav {
  margin-left: auto;
}
/* Touch (pointer: coarse, mobile list plan): every control 40px to hit and 8px apart, so the page buttons part from
   their joined group; the jump field takes 16px type (no zoom on focus). Where a long run of pages does not fit beside
   the range (an iPad at 1024px), the buttons take a line of their own, on the right. A mouse keeps the joined 38px
   buttons on one line. */
@media (pointer: coarse) {
  .pager-wide {
    flex-wrap: wrap;
    gap: 8px 16px;
  }
  .pager-wide > .pager-nav {
    margin-left: auto;
  }
  .page-size-select :deep(.select-trigger) {
    min-height: 40px;
  }
  .pager-nav {
    gap: 8px;
    box-shadow: none;
  }
  .pager-nav > .pager-btn:not([hidden]) {
    min-width: 40px;
    min-height: 40px;
    justify-content: center;
    margin: 0;
    border-radius: var(--btn-radius);
  }
  .pager-jump {
    min-height: 40px;
  }
  input.pager-jump {
    font-size: 16px;
  }
}
</style>
