<template>
  <Teleport to="body">
    <Transition name="popup-fade">
      <div
        v-if="displayedAnnouncement"
        ref="rootRef"
        class="ap-scrim"
        :style="{ zIndex: layer.zIndex.value }"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        data-announcement-popup
        @keydown.tab="layer.trapTab"
      >
        <!-- A reading dialog on the dialog material: who sent it and when, the title, the text, one action. -->
        <article ref="panelRef" tabindex="-1" class="ap-panel" @click.stop>
          <header class="ap-head">
            <p class="ap-eyebrow">
              <span v-if="!preview" class="ld-state"><StatusDot tone="info" />{{ t('announcements.unread') }}</span>
              <span v-if="!preview" class="ld-sep">·</span>
              <time class="ld-num" :datetime="displayedAnnouncement.created_at">{{ formatRelativeWithDateTime(displayedAnnouncement.created_at) }}</time>
            </p>
            <h2 :id="titleId" class="ap-title">{{ displayedAnnouncement.title }}</h2>
          </header>

          <div class="ap-body">
            <div class="markdown-body ap-md" v-html="renderedContent"></div>
          </div>

          <footer class="ap-foot">
            <button
              type="button"
              data-testid="announcement-popup-dismiss"
              class="btn"
              :class="preview ? 'btn-secondary' : 'btn-primary'"
              @click="handleDismiss"
            >
              {{ preview ? t('common.close') : t('announcements.markRead') }}
            </button>
          </footer>
        </article>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { marked } from 'marked'
import { sanitizeHtml } from '@/utils/sanitize'
import { useAnnouncementStore } from '@/stores/announcements'
import { formatRelativeWithDateTime } from '@/utils/format'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import type { Announcement, UserAnnouncement } from '@/types'
import StatusDot from '@/components/common/StatusDot.vue'
import '@/components/admin/listDesk/listDesk.css'
import '@/styles/announcement-markdown.css'

type PreviewAnnouncement = Pick<Announcement | UserAnnouncement, 'title' | 'content' | 'created_at'>

const props = withDefaults(defineProps<{
  announcement?: PreviewAnnouncement | null
  preview?: boolean
}>(), {
  announcement: null,
  preview: false,
})

const emit = defineEmits<{
  close: []
}>()

const { t } = useI18n()
const announcementStore = useAnnouncementStore()
const displayedAnnouncement = computed(() => (
  props.preview ? props.announcement : announcementStore.currentPopup
))

marked.setOptions({
  breaks: true,
  gfm: true,
})

const renderedContent = computed(() => {
  const content = displayedAnnouncement.value?.content
  if (!content) return ''
  const html = marked.parse(content) as string
  return sanitizeHtml(html)
})

function handleDismiss() {
  if (props.preview) {
    emit('close')
    return
  }
  announcementStore.dismissPopup()
}

// The popup can arrive while a form or the step-up dialog is open: it is a modal layer of the overlay stack, drawn
// above them, with focus and Escape of its own; Escape does what its button does (close, or mark read and close),
// and focus goes back to the layer below.
const titleId = `announcement-popup-${useId()}`
const rootRef = ref<HTMLElement | null>(null)
const panelRef = ref<HTMLElement | null>(null)
const layer = useOverlayLayer(() => !!displayedAnnouncement.value, {
  root: rootRef,
  panel: panelRef,
  floor: 120,
  onEscape: handleDismiss
})

// Manage body overflow — only set, never unset (bell component handles restore)
watch(
  displayedAnnouncement,
  (popup) => {
    if (popup) {
      document.body.style.overflow = 'hidden'
    } else if (props.preview) {
      document.body.style.overflow = ''
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  if (props.preview) {
    document.body.style.overflow = ''
  }
})
</script>

<style scoped>
/* The user's announcement popup (batch 4 · 4D): the scrim of the dialogs, a 680px panel on the dialog material near
   the top, the title in the display face, the text at a reading measure; no colour blocks, no glow, no bounce. */
.ap-scrim {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  overflow-y: auto;
  padding: 8vh 16px 16px;
  background-color: var(--scrim);
}
.ap-panel {
  display: flex;
  width: 100%;
  max-width: 680px;
  max-height: calc(92vh - 16px);
  flex-direction: column;
  border-radius: var(--r-float);
  background: var(--surface-elevated);
  box-shadow: var(--drawer-shadow);
  outline: none;
}
.ap-head {
  display: grid;
  gap: 8px;
  padding: 24px 32px 18px;
  border-bottom: 1px solid var(--line);
}
.ap-eyebrow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin: 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.ap-eyebrow .ld-state {
  color: var(--ink-1);
}
.ap-title {
  margin: 0;
  color: var(--ink-1);
  font-family: var(--font-display);
  font-size: 22px;
  font-weight: var(--fw-medium);
  letter-spacing: -0.01em;
  line-height: 1.35;
  overflow-wrap: anywhere;
  text-wrap: balance;
}
.ap-body {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  padding: 22px 32px 26px;
}
.ap-md {
  max-width: 68ch;
  color: var(--ink-1);
  font-size: var(--tp-read, 15px);
  line-height: 1.75;
  overflow-wrap: anywhere;
}
.ap-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 14px 32px 18px;
  border-top: 1px solid var(--line);
}
@media (max-width: 639px) {
  .ap-scrim {
    padding: 12px;
  }
  .ap-head,
  .ap-body,
  .ap-foot {
    padding-left: 20px;
    padding-right: 20px;
  }
  .ap-title {
    font-size: 19px;
  }
}

.popup-fade-enter-active,
.popup-fade-leave-active {
  transition: opacity var(--motion-base, 200ms) var(--ease-out, ease-out);
}
.popup-fade-enter-active .ap-panel,
.popup-fade-leave-active .ap-panel {
  transition: transform var(--motion-base, 200ms) var(--ease-out, ease-out), opacity var(--motion-base, 200ms) var(--ease-out, ease-out);
}
.popup-fade-enter-from,
.popup-fade-leave-to {
  opacity: 0;
}
.popup-fade-enter-from .ap-panel,
.popup-fade-leave-to .ap-panel {
  transform: translateY(-8px);
  opacity: 0;
}
</style>
