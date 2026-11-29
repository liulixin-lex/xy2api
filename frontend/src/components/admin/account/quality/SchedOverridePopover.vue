<template>
  <Teleport to="body">
    <Transition :css="false" @enter="onEnter" @leave="onLeave">
      <div
        v-if="show"
        ref="rootRef"
        role="dialog"
        :aria-labelledby="titleId"
        class="fixed w-[320px] max-w-[calc(100vw-32px)] rounded-popover border border-line-popover bg-surface-popover p-4 shadow-dropdown"
        :style="{ zIndex: stackZ, top: `${pos.top}px`, left: `${pos.left}px` }"
        data-sq-popover
        @keydown.tab="trapTab($event, rootRef)"
      >
        <h3 :id="titleId" class="text-sm font-semibold text-fg-primary">{{ undo ?? t('admin.schedQuality.action.exempt') }}</h3>
        <div v-if="undo === undefined || undo === null" class="mt-3 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-3 text-sm">
          <label :for="scopeId" class="text-fg-secondary">{{ t('admin.schedQuality.override.scope') }}</label>
          <Select :id="scopeId" ref="scopeRef" v-model="groupId" :options="scopeOptions" :searchable="false" />
          <span class="text-fg-secondary">{{ t('admin.schedQuality.override.duration') }}</span>
          <div role="radiogroup" :aria-label="t('admin.schedQuality.override.duration')" class="inline-flex rounded-md border border-line-control bg-[var(--color-bg-seg)] p-0.5">
            <button
              v-for="option in DURATIONS"
              :key="option"
              type="button"
              role="radio"
              :aria-checked="duration === option"
              :class="['sop-hit sq-focus flex-1 rounded px-2.5 py-1 text-xs font-medium', duration === option ? 'bg-[var(--color-bg-seg-active)] text-fg-primary' : 'text-fg-secondary']"
              @click="duration = option"
            >{{ t(`admin.schedQuality.override.${option}`) }}</button>
          </div>
          <label :for="reasonId" class="text-fg-secondary">{{ t('admin.schedQuality.override.reason') }}</label>
          <input :id="reasonId" v-model="reason" type="text" class="input py-1.5" maxlength="200" />
        </div>
        <div class="mt-4 flex items-center justify-end gap-2">
          <span v-if="failed" class="sq-fail-word">{{ t('admin.schedQuality.result.failed') }}</span>
          <button type="button" class="sop-hit btn btn-secondary btn-sm" @click="emit('close')">{{ t('admin.schedQuality.action.cancel') }}</button>
          <button
            ref="primaryRef"
            type="button"
            class="sop-hit btn btn-primary btn-sm"
            :disabled="busy"
            :aria-busy="busy"
            :data-sq-popover-undo="undo ? '' : undefined"
            @click="undo ? emit('undo') : confirm()"
          >
            <span v-if="busy" class="spinner h-3.5 w-3.5" aria-hidden="true" />{{ undo ? t('admin.schedQuality.action.undoExempt') : t('admin.schedQuality.action.confirm') }}
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { gsap } from 'gsap'
import { isMotionReduced as isReducedMotion } from '@/composables/useAppearance'
import { motionDuration, motionEase } from '@/utils/motionTokens'
import Select from '@/components/common/Select.vue'
import type { SchedOverrideRequest } from '@/api/admin/schedQualityTypes'
import { closeOverlay, isTopOverlay, openOverlay, trapTab } from '@/utils/overlayStack'

// Exemption popover (design spec B.8): non-modal, anchored under its button, closed by Escape, an outside click
// or Cancel. Scope 0 = every group of the account. With `undo` (its title: the exemption in force) it only offers to
// remove that exemption.
type Duration = 'oneHour' | 'today' | 'forever'
const DURATIONS: Duration[] = ['oneHour', 'today', 'forever']

const props = defineProps<{
  show: boolean
  anchor: HTMLElement | null
  groups: Array<{ id: number; name: string }>
  defaultGroupId?: number
  /** Batch use defaults to one hour instead of always. */
  batch?: boolean
  busy?: boolean
  failed?: boolean
  undo?: string | null
  /** Which edge it shares with its anchor: the right (a header button) or the left (a group's place). */
  align?: 'start' | 'end'
}>()
const emit = defineEmits<{ close: []; confirm: [request: SchedOverrideRequest]; undo: [] }>()
const { t } = useI18n()

const titleId = `sq-pop-${useId()}`
const scopeId = `sq-pop-scope-${useId()}`
const reasonId = `sq-pop-reason-${useId()}`
const token = Symbol('popover')
const rootRef = ref<HTMLElement | null>(null)
const scopeRef = ref<{ $el?: HTMLElement } | null>(null)
const primaryRef = ref<HTMLElement | null>(null)
const stackZ = ref<number>()
const pos = reactive({ top: 0, left: 0 })
const groupId = ref(0)
const duration = ref<Duration>('forever')
const reason = ref('')

const scopeOptions = computed(() => [
  { value: 0, label: t('admin.schedQuality.override.allGroups') },
  ...props.groups.map((group) => ({ value: group.id, label: group.name }))
])

function expiresAt(): string | null {
  if (duration.value === 'forever') return null
  if (duration.value === 'oneHour') return new Date(Date.now() + 3600_000).toISOString()
  const end = new Date()
  end.setHours(23, 59, 59, 0)
  return end.toISOString()
}

const confirm = () => emit('confirm', { group_id: groupId.value, mode: 'exempt', expires_at: expiresAt(), reason: reason.value.trim() })

function place() {
  const anchor = props.anchor?.getBoundingClientRect()
  const panel = rootRef.value
  if (!anchor || !panel) return
  const width = panel.offsetWidth
  const height = panel.offsetHeight
  const edge = props.align === 'start' ? anchor.left : anchor.right - width
  const left = Math.max(16, Math.min(edge, window.innerWidth - width - 16))
  const below = anchor.bottom + 6
  pos.left = left
  pos.top = below + height <= window.innerHeight - 8 ? below : Math.max(8, anchor.top - height - 6)
}

function onPointerDown(event: PointerEvent) {
  const target = event.target as Element | null
  if (!target || rootRef.value?.contains(target) || props.anchor?.contains(target) || target.closest('.select-dropdown-portal')) return
  emit('close')
}

function onEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || !isTopOverlay(token)) return
  event.preventDefault()
  emit('close')
}

function detach() {
  document.removeEventListener('pointerdown', onPointerDown, true)
  document.removeEventListener('keydown', onEscape)
  window.removeEventListener('resize', place)
  closeOverlay(token)
}

watch(
  () => props.show,
  async (open) => {
    if (!open) return detach()
    groupId.value = props.defaultGroupId ?? 0
    duration.value = props.batch ? 'oneHour' : 'forever'
    reason.value = ''
    stackZ.value = openOverlay(token, { modal: false, root: () => rootRef.value, panel: () => rootRef.value, onCovered: () => { if (props.show) emit('close') } })
    await nextTick()
    place()
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onEscape)
    window.addEventListener('resize', place)
    if (props.undo) primaryRef.value?.focus()
    else scopeRef.value?.$el?.querySelector<HTMLElement>('button')?.focus()
  },
  { immediate: true }
)

// Spec F.3: fades in from 4px above (--motion-fast, --ease-out) and fades out in 160ms; at once under reduced motion.
let running: gsap.core.Tween | undefined
function onEnter(el: Element, done: () => void) {
  running?.kill()
  if (isReducedMotion()) return done()
  running = gsap.fromTo(el, { opacity: 0, y: -4 }, { opacity: 1, y: 0, duration: motionDuration('--motion-fast'), ease: motionEase('--ease-out'), clearProps: 'opacity,transform', onComplete: done })
}
function onLeave(el: Element, done: () => void) {
  running?.kill()
  if (isReducedMotion()) return done()
  running = gsap.to(el, { opacity: 0, duration: motionDuration('--motion-exit'), ease: motionEase('--ease-in'), onComplete: done })
}

onUnmounted(() => {
  running?.revert()
  detach()
})
</script>

<style scoped>
/* Touch: the durations (24px) and the two buttons (28px; "cancel" inside a 1px border, which an absolute area does
   not count) reach 40px high with an invisible area centred on them, sized on 40px rather than grown by a margin
   (7q-8: 28 + 10 came to 38). Wider than 40px already, they reach only up and down, 8px and 6px into the 12px and
   16px around them (7n-3). */
@media (pointer: coarse) {
  .sop-hit {
    position: relative;
  }
  .sop-hit::after {
    position: absolute;
    top: 50%;
    left: 50%;
    width: max(100%, 40px);
    height: max(100%, 40px);
    transform: translate(-50%, -50%);
    content: '';
  }
}
</style>
