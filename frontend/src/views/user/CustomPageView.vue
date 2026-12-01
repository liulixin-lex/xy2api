<template>
  <AppLayout>
    <!-- The shell and one paper (batch 4 · 4D): the bar carries the page's name; the content is the admin's, shown as is. -->
    <PageBar :title="menuItem?.label || undefined" />
    <div class="custom-page-layout">
      <div class="paper cp-paper flex-1 min-h-0 overflow-hidden">
        <div v-if="loading" class="flex h-full items-center justify-center py-12">
          <span class="cp-spin animate-spin"></span>
        </div>

        <div
          v-else-if="!menuItem"
          class="flex h-full items-center justify-center p-10 text-center"
        >
          <div class="cp-empty">
            <h3 class="cp-empty__t">{{ t('customPage.notFoundTitle') }}</h3>
            <p class="cp-empty__d">{{ t('customPage.notFoundDesc') }}</p>
          </div>
        </div>

        <!-- Markdown mode with TOC -->
        <div v-else-if="isMarkdownMode" class="flex h-full overflow-hidden">
          <!-- TOC Sidebar -->
          <aside
            v-show="tocVisible"
            class="toc-sidebar"
          >
            <div class="toc-header">
              <span class="toc-title">{{ t('customPage.tableOfContents') }}</span>
              <button class="toc-close-btn" @click="tocVisible = false">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
              </button>
            </div>
            <nav class="toc-nav">
              <a
                v-for="item in tocItems"
                :key="item.id"
                :href="'#' + item.id"
                class="toc-item"
                :class="[
                  `toc-level-${item.level}`,
                  { 'toc-active': activeHeadingId === item.id }
                ]"
                @click.prevent="scrollToHeading(item.id)"
              >
                {{ item.text }}
              </a>
            </nav>
          </aside>

          <!-- TOC Toggle Button (when collapsed) -->
          <button
            v-show="!tocVisible && tocItems.length > 0"
            class="toc-toggle-btn"
            @click="tocVisible = true"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h18M3 6h18M3 18h18"/></svg>
            <span>{{ t('customPage.tableOfContents') }}</span>
          </button>

          <!-- Content -->
          <div
            ref="markdownContainer"
            class="markdown-page-content flex-1 h-full overflow-auto"
            v-html="renderedHtml"
            @scroll="onContentScroll"
          ></div>
        </div>

        <!-- URL not configured -->
        <div v-else-if="!isValidUrl" class="flex h-full items-center justify-center p-10 text-center">
          <div class="cp-empty">
            <h3 class="cp-empty__t">{{ t('customPage.notConfiguredTitle') }}</h3>
            <p class="cp-empty__d">{{ t('customPage.notConfiguredDesc') }}</p>
          </div>
        </div>

        <!-- Iframe embed mode -->
        <div v-else ref="embedShell" class="custom-embed-shell">
          <a
            v-if="!menuItem?.hide_open_button"
            ref="openButton"
            :href="embeddedUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-secondary btn-sm custom-open-fab"
            :style="openButtonPosition ? { left: `${openButtonPosition.x}px`, top: `${openButtonPosition.y}px`, right: 'auto' } : undefined"
            @pointerdown="startButtonDrag"
            @pointermove="moveButtonDrag"
            @pointerup="endButtonDrag"
            @pointercancel="endButtonDrag"
            @lostpointercapture="endButtonDrag"
            @dragstart.prevent
            @click="handleOpenButtonClick"
          >
            <Icon name="externalLink" size="sm" class="mr-1.5" :stroke-width="2" />
            {{ t('customPage.openInNewTab') }}
          </a>
          <iframe
            :src="embeddedUrl"
            class="custom-embed-frame"
            allowfullscreen
          ></iframe>
        </div>
      </div>
    </div>
  </AppLayout>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { COPY_FEEDBACK_MS } from '@/utils/copyFeedback'
import { useAppStore } from '@/stores'
import { useAuthStore } from '@/stores/auth'
import { useAdminSettingsStore } from '@/stores/adminSettings'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import Icon from '@/components/icons/Icon.vue'
import { buildApiUrl } from '@/api/client'
import { buildEmbeddedUrl, detectTheme } from '@/utils/embedded-url'
import { marked } from 'marked'
import DOMPurify from 'dompurify'

interface TocItem {
  id: string
  text: string
  level: number
}

const { t, locale } = useI18n()
const route = useRoute()
const appStore = useAppStore()
const authStore = useAuthStore()
const adminSettingsStore = useAdminSettingsStore()

const loading = ref(false)
const pageTheme = ref<'light' | 'dark'>('light')
const renderedHtml = ref('')
const markdownContainer = ref<HTMLElement | null>(null)
const tocItems = ref<TocItem[]>([])
const tocVisible = ref(typeof window !== 'undefined' ? window.innerWidth > 768 : true)
const activeHeadingId = ref('')
let themeObserver: MutationObserver | null = null
let markdownRequestVersion = 0

const embedShell = ref<HTMLElement | null>(null)
const openButton = ref<HTMLAnchorElement | null>(null)
const openButtonPosition = ref<{ x: number; y: number } | null>(null)
let buttonDrag: { pointerId: number; startX: number; startY: number; x: number; y: number } | null = null
let suppressButtonClick = false

function setOpenButtonPosition(x: number, y: number) {
  const shell = embedShell.value
  const button = openButton.value
  if (!shell || !button) return
  openButtonPosition.value = {
    x: Math.max(0, Math.min(x, shell.clientWidth - button.offsetWidth)),
    y: Math.max(0, Math.min(y, shell.clientHeight - button.offsetHeight)),
  }
}

function startButtonDrag(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary || !openButton.value) return
  const button = openButton.value
  suppressButtonClick = false
  buttonDrag = {
    pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
    x: button.offsetLeft, y: button.offsetTop,
  }
  // Capture keeps receiving moves when the pointer crosses the embedded iframe.
  button.setPointerCapture(event.pointerId)
}

function moveButtonDrag(event: PointerEvent) {
  if (!buttonDrag || event.pointerId !== buttonDrag.pointerId) return
  const dx = event.clientX - buttonDrag.startX
  const dy = event.clientY - buttonDrag.startY
  if (!suppressButtonClick && Math.hypot(dx, dy) < 4) return
  suppressButtonClick = true
  setOpenButtonPosition(buttonDrag.x + dx, buttonDrag.y + dy)
  event.preventDefault()
}

function endButtonDrag(event: PointerEvent) {
  if (!buttonDrag || event.pointerId !== buttonDrag.pointerId) return
  buttonDrag = null
  if (openButton.value?.hasPointerCapture(event.pointerId)) {
    openButton.value.releasePointerCapture(event.pointerId)
  }
}

function handleOpenButtonClick(event: MouseEvent) {
  if (suppressButtonClick && event.detail !== 0) event.preventDefault()
  suppressButtonClick = false
}

useResizeObserver([embedShell, openButton], () => {
  if (openButtonPosition.value) {
    setOpenButtonPosition(openButtonPosition.value.x, openButtonPosition.value.y)
  }
})

const menuItemId = computed(() => route.params.id as string)

const menuItem = computed(() => {
  const id = menuItemId.value
  const publicItems = appStore.cachedPublicSettings?.custom_menu_items ?? []
  const found = publicItems.find((item) => item.id === id) ?? null
  if (found) return found
  if (authStore.isAdmin) {
    return adminSettingsStore.customMenuItems.find((item) => item.id === id) ?? null
  }
  return null
})

const markdownSlug = computed(() => {
  const item = menuItem.value
  if (!item) return ''
  if (item.page_slug) return item.page_slug
  if (item.url?.startsWith('md:')) return item.url.slice(3)
  return ''
})

const isMarkdownMode = computed(() => !!markdownSlug.value)

const embeddedUrl = computed(() => {
  if (!menuItem.value || isMarkdownMode.value) return ''
  return buildEmbeddedUrl(
    menuItem.value.url,
    authStore.user?.id,
    authStore.token,
    pageTheme.value,
    locale.value,
  )
})

const isValidUrl = computed(() => {
  if (isMarkdownMode.value) return false
  const url = embeddedUrl.value
  return url.startsWith('http://') || url.startsWith('https://')
})

function generateHeadingId(text: string, index: number): string {
  const base = text
    .toLowerCase()
    .replace(/[^\w一-鿿]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base ? `${base}-${index}` : `heading-${index}`
}

function isRelativeMarkdownAsset(src: string): boolean {
  const trimmed = src.trim()
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith('//') || trimmed.startsWith('/')) {
    return false
  }
  const [pathPart] = trimmed.split(/([?#].*)/, 2)
  return pathPart
    .split('/')
    .filter((part) => part && part !== '.')
    .every((part) => part !== '..' && !part.includes('\\'))
}

function buildPageImageUrl(slug: string, src: string): string {
  const trimmed = src.trim()
  const [pathPart, suffix = ''] = trimmed.split(/([?#].*)/, 2)
  const encodedPath = pathPart
    .split('/')
    .filter((part) => part && part !== '.')
    .map((part) => encodeURIComponent(part))
    .join('/')
  return buildApiUrl(`/pages/${encodeURIComponent(slug)}/images/${encodedPath}${suffix}`)
}

async function fetchAndRenderMarkdown(slug: string) {
  const version = ++markdownRequestVersion
  loading.value = true
  tocItems.value = []
  activeHeadingId.value = ''
  try {
    const resp = await fetch(buildApiUrl(`/pages/${encodeURIComponent(slug)}`), {
      headers: authStore.token ? { Authorization: `Bearer ${authStore.token}` } : {},
    })
    if (version !== markdownRequestVersion) return
    if (!resp.ok) {
      renderedHtml.value = `<p class="text-red-500">${t('common.pageNotFound')}</p>`
      return
    }
    let raw = await resp.text()
    if (version !== markdownRequestVersion) return

    raw = raw.replace(
      /!\[([^\]]*)\]\(([^)]+)\)/g,
      (match, alt, src) => isRelativeMarkdownAsset(src) ? `![${alt}](${buildPageImageUrl(slug, src)})` : match
    )

    const html = marked.parse(raw) as string
    const sanitized = DOMPurify.sanitize(html, {
      ADD_TAGS: ['iframe'],
      ADD_ATTR: ['allowfullscreen', 'frameborder', 'src'],
    })

    // Inject IDs into headings and build TOC
    const toc: TocItem[] = []
    let headingIndex = 0
    const withIds = sanitized.replace(
      /<(h[1-4])[^>]*>(.*?)<\/h[1-4]>/gi,
      (_, tag: string, content: string) => {
        const level = parseInt(tag[1])
        const text = content.replace(/<[^>]+>/g, '').trim()
        const id = generateHeadingId(text, headingIndex++)
        toc.push({ id, text, level })
        return `<${tag} id="${id}">${content}</${tag}>`
      }
    )

    renderedHtml.value = withIds
    tocItems.value = toc
  } catch {
    if (version === markdownRequestVersion) {
      renderedHtml.value = '<p class="text-red-500">Failed to load page</p>'
    }
  } finally {
    if (version === markdownRequestVersion) {
      loading.value = false
      await nextTick()
      await nextTick()
      if (version === markdownRequestVersion) injectCopyButtons()
    }
  }
}

function scrollToHeading(id: string) {
  const container = markdownContainer.value
  if (!container) return
  const el = container.querySelector(`#${CSS.escape(id)}`)
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    activeHeadingId.value = id
    if (window.innerWidth <= 640) {
      tocVisible.value = false
    }
  }
}

let scrollRafId = 0
function onContentScroll() {
  if (scrollRafId) return
  scrollRafId = requestAnimationFrame(() => {
    scrollRafId = 0
    const container = markdownContainer.value
    if (!container || tocItems.value.length === 0) return

    const containerRect = container.getBoundingClientRect()
    let current = ''

    for (const item of tocItems.value) {
      const el = container.querySelector(`#${CSS.escape(item.id)}`) as HTMLElement | null
      if (el) {
        const elRect = el.getBoundingClientRect()
        if (elRect.top - containerRect.top <= 100) {
          current = item.id
        }
      }
    }
    activeHeadingId.value = current
  })
}

function injectCopyButtons() {
  const container = markdownContainer.value
  if (!container) return

  container.querySelectorAll('pre').forEach((pre) => {
    if (pre.querySelector('.copy-btn')) return
    const btn = document.createElement('button')
    btn.className = 'copy-btn'
    btn.textContent = t('customPage.copyCode')
    btn.addEventListener('click', async () => {
      const code = pre.querySelector('code')?.textContent ?? pre.textContent ?? ''
      try {
        await navigator.clipboard.writeText(code)
        btn.textContent = t('customPage.copiedCode')
        setTimeout(() => { btn.textContent = t('customPage.copyCode') }, COPY_FEEDBACK_MS)
      } catch {
        btn.textContent = t('customPage.copyCodeFailed')
        setTimeout(() => { btn.textContent = t('customPage.copyCode') }, COPY_FEEDBACK_MS)
      }
    })
    pre.style.position = 'relative'
    pre.appendChild(btn)
  })
}

watch(markdownSlug, (slug) => {
  if (slug) {
    fetchAndRenderMarkdown(slug)
  } else {
    markdownRequestVersion++
    loading.value = false
    renderedHtml.value = ''
    tocItems.value = []
  }
}, { immediate: true })

onMounted(async () => {
  pageTheme.value = detectTheme()

  if (typeof document !== 'undefined') {
    themeObserver = new MutationObserver(() => {
      pageTheme.value = detectTheme()
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    })
  }

  if (appStore.publicSettingsLoaded) return
  loading.value = true
  try {
    await appStore.fetchPublicSettings()
  } finally {
    loading.value = false
  }
})

onUnmounted(() => {
  markdownRequestVersion++
  if (themeObserver) {
    themeObserver.disconnect()
    themeObserver = null
  }
})
</script>

<style scoped>
/* One paper as tall as the window under the floating bar; the table of contents a quiet column on its left. */
.custom-page-layout {
  display: flex;
  flex-direction: column;
  height: calc(100dvh - var(--bar-stick-top, 12px) - var(--bars-h, var(--bar-h, 48px)) - 40px);
  min-height: 24rem;
}
.cp-paper {
  position: relative;
  display: flex;
  flex-direction: column;
}
.cp-paper > * {
  flex: 1;
  min-height: 0;
}
.cp-spin {
  width: 22px;
  height: 22px;
  border: 2px solid var(--line-strong);
  border-top-color: var(--ink-1);
  border-radius: 999px;
}
.cp-empty {
  max-width: 28rem;
}
.cp-empty__t {
  margin: 0;
  color: var(--ink-1);
  font-family: var(--font-display);
  font-size: 17px;
  font-weight: var(--fw-medium);
}
.cp-empty__d {
  margin: 8px 0 0;
  color: var(--ink-3);
  font-size: var(--fs-ui);
  line-height: 1.6;
}

.toc-sidebar {
  display: flex;
  width: min(248px, 30%);
  min-width: 168px;
  max-width: 280px;
  height: 100%;
  flex-direction: column;
  overflow: hidden;
  border-right: 1px solid var(--line);
  background: var(--surface-base);
}

@media (max-width: 640px) {
  .toc-sidebar {
    position: absolute;
    left: 0;
    top: 0;
    z-index: 20;
    width: 76%;
    max-width: 260px;
    height: 100%;
    background: var(--surface-elevated);
    box-shadow: var(--drawer-shadow);
  }
}

.toc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 12px 10px 16px;
  border-bottom: 1px solid var(--line);
}

.toc-title {
  color: var(--ink-2);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
}

.toc-close-btn {
  display: inline-flex;
  width: 28px;
  height: 28px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--ink-3);
  cursor: pointer;
}
.toc-close-btn:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.toc-close-btn:focus-visible,
.toc-item:focus-visible,
.toc-toggle-btn:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}

.toc-nav {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
}

/* An entry: its heading whole (wrapping), the current one marked by the 2px ink edge the side nav uses */
.toc-item {
  position: relative;
  display: block;
  padding: 6px 8px;
  border-radius: var(--r-ctl);
  color: var(--ink-2);
  font-size: var(--fs-ui);
  line-height: 1.45;
  overflow-wrap: anywhere;
  text-decoration: none;
  transition: background-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
}
.toc-item:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.toc-item.toc-active {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
  box-shadow: inset 2px 0 0 var(--ink-1);
}

.toc-level-1 { padding-left: 10px; }
.toc-level-2 { padding-left: 22px; }
.toc-level-3 { padding-left: 34px; }
.toc-level-4 { padding-left: 46px; }

.toc-toggle-btn {
  position: absolute;
  left: 12px;
  top: 12px;
  z-index: 10;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--btn-radius);
  background: color-mix(in oklab, var(--surface-base) 88%, transparent);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  color: var(--ink-1);
  cursor: pointer;
  font-size: var(--fs-small);
}
.toc-toggle-btn:hover {
  background: var(--surface-hover);
}

.custom-embed-shell {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  padding: 0;
  background: var(--surface-base);
}

.custom-open-fab {
  position: absolute;
  right: 12px;
  top: 12px;
  z-index: 10;
  width: max-content;
  max-width: 100%;
  touch-action: none;
  user-select: none;
  box-shadow: inset 0 0 0 1px var(--line-strong), var(--shadow-dropdown, none);
}

.custom-embed-frame {
  display: block;
  margin: 0;
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  background: transparent;
}
</style>
<style>
/* A Markdown page (the admin's content): the reading layer — the type ladder, about 68 characters to the line, code
   in the code face; colours only through tokens. */
.markdown-page-content {
  padding: 40px clamp(20px, 6vw, 72px) 64px;
  color: var(--ink-1);
  font-size: var(--tp-read, 15px);
  line-height: 1.75;
}
.markdown-page-content > * {
  max-width: 68ch;
}
.markdown-page-content > pre,
.markdown-page-content > table {
  max-width: 88ch;
}
.markdown-page-content h1,
.markdown-page-content h2,
.markdown-page-content h3,
.markdown-page-content h4 {
  color: var(--ink-1);
  font-family: var(--font-display);
  font-weight: var(--fw-medium);
  letter-spacing: -0.01em;
  line-height: 1.3;
  text-wrap: balance;
  scroll-margin-top: 16px;
}
.markdown-page-content h1 { margin: 0 0 0.9em; font-size: 28px; }
.markdown-page-content h2 { margin: 1.8em 0 0.6em; padding-bottom: 0.4em; border-bottom: 1px solid var(--line); font-size: 21px; }
.markdown-page-content h3 { margin: 1.5em 0 0.5em; font-size: 17px; }
.markdown-page-content h4 { margin: 1.3em 0 0.4em; font-size: 15px; letter-spacing: 0; }
.markdown-page-content p { margin: 0 0 1em; }
.markdown-page-content ul { margin: 0 0 1em; padding-left: 1.4em; list-style: disc; }
.markdown-page-content ol { margin: 0 0 1em; padding-left: 1.4em; list-style: decimal; }
.markdown-page-content li { margin-bottom: 0.35em; }
.markdown-page-content li::marker { color: var(--ink-3); }
.markdown-page-content a { color: var(--ink-1); text-decoration: underline; text-decoration-color: var(--line-strong); text-underline-offset: 3px; }
.markdown-page-content a:hover { text-decoration-color: var(--ink-1); }
.markdown-page-content blockquote { margin: 1.2em 0; padding: 2px 0 2px 16px; box-shadow: inset 1px 0 0 var(--line-strong); color: var(--ink-2); }
.markdown-page-content img { max-width: 100%; height: auto; margin: 1.2em 0; border-radius: var(--r-ctl); }
.markdown-page-content table { width: 100%; margin: 1.2em 0; border-collapse: collapse; font-size: 14px; }
.markdown-page-content th { padding: 8px 12px; border-bottom: 1px solid var(--line-strong); color: var(--ink-2); font-size: var(--fs-small); font-weight: var(--fw-medium); text-align: left; }
.markdown-page-content td { padding: 8px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
.markdown-page-content code { padding: 0.1em 0.35em; border-radius: var(--r-ctl); background: var(--surface-recessed); font-family: var(--tp-code, var(--font-mono)); font-size: max(var(--fs-micro), 0.87em); }
.markdown-page-content pre { position: relative; margin: 1.2em 0; overflow-x: auto; padding: 14px 16px; border-radius: var(--r-struct); background: var(--surface-recessed); box-shadow: inset 0 0 0 1px var(--line); }
.markdown-page-content pre code { padding: 0; background: transparent; font-size: 14px; line-height: 1.65; }
.markdown-page-content hr { height: 1px; margin: 2em 0; border: 0; background: linear-gradient(90deg, transparent, var(--line) 8%, var(--line) 92%, transparent); }

.copy-btn {
  position: absolute;
  top: 8px;
  right: 8px;
  min-height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--btn-radius);
  background: var(--surface-base);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  color: var(--ink-1);
  cursor: pointer;
  font-family: inherit;
  font-size: var(--fs-small);
  opacity: 0;
  transition: opacity var(--motion-fast) var(--ease-out), background-color var(--motion-fast) var(--ease-out);
}
.copy-btn:hover { background: var(--surface-hover); }
.copy-btn:focus-visible { opacity: 1; outline: 2px solid var(--focus-ring); outline-offset: 1px; }
pre:hover .copy-btn { opacity: 1; }
@media (hover: none) {
  .copy-btn { opacity: 1; }
}
</style>
