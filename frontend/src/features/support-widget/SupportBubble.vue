<template>
  <!-- The lane the bubble moves in (round 10 review #9): fixed, as wide as the page right of the sidebar, cutting what
       lies past its edges. Its edge is the docked bubble's cut: the bubble only slides (translate), the cut never moves. -->
  <div v-lock-gap class="support-bubble-lane" :style="{ '--lane-left': `${bubble.bounds.value.leftInset}px` }" data-testid="support-bubble-lane">
  <button
    type="button"
    class="support-bubble absolute top-0 flex touch-none select-none items-center justify-center rounded-full bg-primary-700 text-white shadow-[0_6px_16px_rgb(15_23_42/0.18)] hover:bg-primary-800 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-300 dark:shadow-[0_6px_16px_rgb(0_0_0/0.5)] dark:ring-1 dark:ring-primary-300/35 dark:focus-visible:ring-4 dark:focus-visible:ring-primary-400/70"
    :class="[bubble.dragging.value ? 'cursor-grabbing' : 'cursor-pointer', { 'is-docked': docked, 'is-left': bubble.side.value === 'left' }]"
    :style="[bubble.style.value, { '--peek-out': `${bubble.peekOut.value}px` }]"
    :data-docked="docked ? '' : undefined"
    :aria-label="expanded ? t('supportChat.bubble.close') : t('supportChat.bubble.open')"
    :aria-expanded="expanded"
    data-testid="support-bubble"
    v-on="bubble.handlers"
    @click="onClick"
  >
    <span
      v-if="showHalo"
      class="support-bubble-halo pointer-events-none absolute -inset-[5px] rounded-full"
      aria-hidden="true"
      data-testid="support-bubble-halo"
    />
    <Icon v-if="expanded" name="x" size="lg" />
    <span
      v-else
      class="support-bubble__mark flex flex-col items-center"
      aria-hidden="true"
      data-testid="support-bubble-mark"
    >
      <span class="text-[18px] font-bold leading-none tracking-[0.02em] sm:text-[19px]">GG</span>
      <span class="mt-[3px] whitespace-nowrap text-[12px] font-medium leading-none" data-testid="support-bubble-label">{{ t('supportChat.bubble.label') }}</span>
    </span>
    <span
      v-if="badge > 0"
      class="absolute -right-0.5 -top-0.5 inline-flex min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-[12px] font-semibold leading-5 text-white ring-2 ring-white dark:ring-dark-900"
      data-testid="support-bubble-badge"
    >{{ badge > 99 ? '99+' : badge }}</span>
  </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import { useAppearance } from '@/composables/useAppearance'
import { vLockGap } from '@/utils/scrollLock'
import type { useFloatingBubble } from './useFloatingBubble'

const props = defineProps<{ bubble: ReturnType<typeof useFloatingBubble>; expanded: boolean; badge: number }>()
const emit = defineEmits<{ (e: 'toggle'): void }>()
const { t } = useI18n()
const { motionReduced: reducedMotion } = useAppearance()
const showHalo = computed(() => !props.expanded && !reducedMotion.value)
/*
 * Round 10: at rest the bubble docks to its edge as a 12px half-moon in the page's gutter, so it covers no row, pager or
 * action, even at the end of a page. It slides out under the pointer, on keyboard focus, while dragged, while the chat
 * is open and while something is unread. A click or a tap on the half-moon opens the chat as before.
 */
const docked = computed(() => !props.expanded && !props.bubble.dragging.value && props.badge === 0)

function onClick(event: MouseEvent) {
  if (props.bubble.acceptClick(event)) emit('toggle')
}
</script>

<style scoped>
@reference "../../style.css";

/* The 16px between the bubble and its edge (useFloatingBubble's margin) still belong to it: the pointer that came out
   on the 12px half-moon is still on the bubble once it has slid out to its place, so it stays out instead of sliding
   back and forth. Invisible; nothing else lives in that gutter. */
.support-bubble::after {
  content: '';
  position: absolute;
  top: 0;
  right: -16px;
  bottom: 0;
  width: 16px;
}
.support-bubble.is-left::after {
  right: auto;
  left: -16px;
}
/* The lane: the viewport right of the sidebar (and left of a classic scrollbar: a fixed box's right: 0, and of the room
   a modal layer's scroll lock gives back: --lock-gap, utils/scrollLock.ts), z 45 as the bubble was. It takes no
   pointer; the bubble does. overflow: clip, not hidden: it is no scroll container, so a focus on a docked bubble never
   scrolls it. The bubble keeps the viewport's coordinates (useFloatingBubble's transform):
   its left is moved back by the lane's. */
.support-bubble-lane {
  position: fixed;
  top: 0;
  right: var(--lock-gap, 0px);
  bottom: 0;
  left: var(--lane-left, 0px);
  z-index: 45;
  overflow: clip;
  pointer-events: none;
}
.support-bubble {
  left: calc(-1 * var(--lane-left, 0px));
  pointer-events: auto;
}
/* Docked: moved out past the edge (translate, on top of the position's transform), so only 12px is left inside the
   lane; on the left the lane's edge is the sidebar's, so it never lies over the sidebar. It comes out by the same
   translate alone. */
.support-bubble.is-docked {
  translate: var(--peek-out) 0;
}
.support-bubble.is-docked:focus-visible {
  translate: 0 0;
}
@media (hover: hover) {
  .support-bubble.is-docked:hover {
    translate: 0 0;
  }
}
/* A docked half-moon is still: its halo rests (and costs nothing) until the bubble comes out, and its words wait too:
   the 12px edge would show a cut sliver of a character, and text is shown whole or not at all. */
.support-bubble__mark {
  transition: opacity 160ms cubic-bezier(0.2, 0, 0, 1);
}
.support-bubble.is-docked:not(:hover, :focus-visible) .support-bubble__mark,
.support-bubble.is-docked:not(:hover, :focus-visible) .support-bubble-halo {
  opacity: 0;
}
.support-bubble.is-docked:not(:hover, :focus-visible) .support-bubble-halo {
  animation-play-state: paused;
}

/* 收起时外圈的细光环：一段渐亮的弧绕按钮转，3.2 秒一圈。
   只转 transform，由合成层完成、不逐帧重绘；开启“减少动画”时不渲染（见 docs/development/frontend.md）。 */
.support-bubble-halo {
  /* An arc of the ink brightening round the button (the redesign has no teal and no glow) */
  background: conic-gradient(
    color-mix(in oklab, var(--ink-1) 0%, transparent) 0deg,
    color-mix(in oklab, var(--ink-1) 12%, transparent) 120deg,
    color-mix(in oklab, var(--ink-1) 70%, transparent) 300deg,
    var(--ink-1) 350deg,
    color-mix(in oklab, var(--ink-1) 0%, transparent) 360deg
  );
  /* 只留最外 2.5px，与按钮之间空出 2.5px */
  mask: radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px));
  animation: support-bubble-halo-spin 3.2s linear infinite;
  will-change: transform;
}

@keyframes support-bubble-halo-spin {
  to {
    transform: rotate(1turn);
  }
}
</style>
