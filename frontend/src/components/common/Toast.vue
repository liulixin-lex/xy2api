<template>
  <Teleport to="body">
    <!-- v-lock-gap: a modal layer opening or closing leaves the toasts where they are (utils/scrollLock.ts). -->
    <div
      v-lock-gap
      class="pointer-events-none fixed right-4 top-4 z-[9999] space-y-3"
      :style="{ top: 'calc(1rem + env(safe-area-inset-top, 0px))', right: 'calc(1rem + env(safe-area-inset-right, 0px) + var(--lock-gap, 0px))' }"
      aria-live="polite"
      aria-atomic="true"
    >
      <TransitionGroup
        enter-active-class="toast-enter-active"
        enter-from-class="toast-enter-from"
        leave-active-class="toast-leave-active"
        leave-to-class="toast-leave-to"
        move-class="toast-move"
      >
        <div
          v-for="toast in toasts"
          :key="toast.id"
          :class="[
            'xy-toast-pane pointer-events-auto min-w-[min(320px,calc(100vw-2rem))] max-w-[min(28rem,calc(100vw-2rem))] overflow-hidden'
          ]"
        >
          <div class="p-4">
            <div class="flex items-start gap-3">
              <!-- Icon -->
              <div class="mt-0.5 flex-shrink-0">
                <Icon
                  :name="getToastIconName(toast.type)"
                  size="md"
                  :class="getIconColor(toast.type)"
                  aria-hidden="true"
                />
              </div>

              <!-- Content -->
              <div class="min-w-0 flex-1">
                <p v-if="toast.title" class="toast-title text-sm">
                  {{ toast.title }}
                </p>
                <p
                  :class="[
                    'text-sm leading-relaxed',
                    toast.title ? 'toast-body mt-1' : 'toast-title'
                  ]"
                >
                  {{ toast.message }}
                </p>
              </div>

              <!-- Close button -->
              <button
                @click="removeToast(toast.id)"
                class="toast-close -m-1 flex-shrink-0 p-1"
                aria-label="Close notification"
              >
                <Icon name="x" size="sm" />
              </button>
            </div>
          </div>

          <!-- Progress bar -->
          <div v-if="toast.duration" class="toast-track">
            <div
              :class="['h-full toast-progress', getProgressBarColor(toast.type)]"
              :style="{ animationDuration: `${toast.duration}ms` }"
            ></div>
          </div>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import Icon from '@/components/icons/Icon.vue'
import { useAppStore } from '@/stores/app'
import { vLockGap } from '@/utils/scrollLock'

const appStore = useAppStore()

const toasts = computed(() => appStore.toasts)

const getToastIconName = (type: string): 'checkCircle' | 'xCircle' | 'exclamationTriangle' | 'infoCircle' => {
  switch (type) {
    case 'success':
      return 'checkCircle'
    case 'error':
      return 'xCircle'
    case 'warning':
      return 'exclamationTriangle'
    case 'info':
    default:
      return 'infoCircle'
  }
}

/** The status tokens (theme/): the icon in the status's ink, the time line in its colour. */
const getIconColor = (type: string): string => {
  const colors: Record<string, string> = {
    success: 'text-[var(--ok-ink)]',
    error: 'text-[var(--err-ink)]',
    warning: 'text-[var(--warn-ink)]',
    info: 'text-[var(--ink-2)]'
  }
  return colors[type] || colors.info
}

const getProgressBarColor = (type: string): string => {
  const colors: Record<string, string> = {
    success: 'bg-[var(--ok)]',
    error: 'bg-[var(--err)]',
    warning: 'bg-[var(--warn)]',
    info: 'bg-[var(--ink-3)]'
  }
  return colors[type] || colors.info
}

const removeToast = (id: string) => {
  appStore.hideToast(id)
}
</script>

<style scoped>
/* A small solid pane in the pop's look (theme/app.css .xy-toast-pane: no backdrop-filter, so a queue of them never
   breaks the screen's budget of four): it slides in from the right edge and fades out; with reduced motion it only
   fades. */
.toast-title {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.toast-body {
  color: var(--ink-2);
}
.toast-close {
  border-radius: var(--r-ctl);
  color: var(--ink-3);
  transition: background-color var(--motion-fast), color var(--motion-fast);
}
.toast-close:hover {
  background-color: var(--surface-hover);
  color: var(--ink-1);
}
.toast-track {
  height: 2px;
  background-color: color-mix(in oklab, var(--ink-1) 6%, transparent);
}
.toast-enter-active {
  transition: opacity 200ms var(--ease-out), transform var(--fx-dur-pop, 260ms) var(--fx-ease-pop, var(--ease-out));
}
.toast-leave-active {
  transition: opacity var(--motion-exit, 160ms) var(--ease-in), transform var(--motion-exit, 160ms) var(--ease-in);
}
.toast-enter-from {
  opacity: 0;
  transform: translateX(24px);
}
/* Round 11 (M): a toast that goes leaves the flow at once, so the ones below slide up on the standard spring (the group's
   move) instead of jumping once it is gone. */
.toast-leave-active {
  position: absolute;
  right: 0;
}
.toast-move {
  transition: transform var(--spring-standard-dur, 240ms) var(--spring-standard, var(--ease-out));
}
.toast-leave-to {
  opacity: 0;
  transform: translateX(12px);
}
:root[data-motion='reduce'] .toast-enter-from,
:root[data-motion='reduce'] .toast-leave-to {
  transform: none;
}
.toast-progress {
  width: 100%;
  transform-origin: left center;
  animation-name: toast-progress-shrink;
  animation-timing-function: linear;
  animation-fill-mode: forwards;
}

/* The time left, drawn with a transform only (no layout per frame). */
@keyframes toast-progress-shrink {
  from {
    transform: scaleX(1);
  }
  to {
    transform: scaleX(0);
  }
}
</style>
