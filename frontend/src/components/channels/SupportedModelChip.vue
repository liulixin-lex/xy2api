<template>
  <div class="relative inline-block">
    <!-- Round 13 (P): a model takes its platform's colour (upstream SupportedModelChip: platformBadgeClass), a capsule
         like every other (styles/capsule.css). -->
    <!-- Round 18 (G6): the pricing shows on hover or focus and stays while the pointer is on it; a click (a tap) holds it
         until a press elsewhere or Escape; it is never taller than the viewport and scrolls inside (the wheel, or the
         arrow keys from the chip). -->
    <span
      ref="triggerEl"
      class="ac-chip capsule capsule--code capsule--hover"
      :data-pf="effectivePlatform || undefined"
      :aria-describedby="show ? popId : undefined"
      :aria-expanded="show ? 'true' : 'false'"
      @mouseenter="onEnter"
      @mouseleave="onLeave"
      @focusin="onEnter"
      @focusout="onLeave"
      @click="onClick"
      @keydown="onKeydown"
      tabindex="0"
    >
      <PlatformIcon
        v-if="showPlatform && effectivePlatform"
        :platform="effectivePlatform as GroupPlatform"
        size="xs"
      />
      <span
        v-if="showPlatform && model.platform"
        class="ac-chip__plat"
      >
        {{ model.platform }}
      </span>
      {{ model.name }}
    </span>

    <!-- Teleport to body so the popover is not clipped by card/overflow-hidden
         ancestors. Fixed-position coords are computed from the trigger's
         bounding rect; re-measured on enter / scroll / resize. -->
    <Teleport to="body">
      <div
        v-show="show"
        :id="popId"
        ref="popoverEl"
        role="tooltip"
        data-popover-keep
        class="ac-pop fixed z-[99999] w-80 max-w-[min(22rem,calc(100vw-1rem))]"
        :style="popoverStyle"
        data-testid="model-pricing-pop"
        @mouseenter="onPopEnter"
        @mouseleave="onPopLeave"
      >
        <!-- Header：平台主题色背景，含模型名 + 平台徽章 -->
        <div class="ac-pop__head">
          <span class="ac-pop__name">{{ model.name }}</span>
          <span
            v-if="model.platform"
            class="ac-chip__plat"
          >
            {{ model.platform }}
          </span>
        </div>

        <div class="ac-pop__body">
          <div v-if="!model.pricing" class="ac-pop__k">
            {{ noPricingLabel }}
          </div>

          <div v-else class="ac-pop__rows">
            <div class="ac-pop__row">
              <span class="ac-pop__k">{{ t(prefixKey('billingMode')) }}</span>
              <span>{{ billingModeLabel }}</span>
            </div>

            <template v-if="model.pricing.billing_mode === BILLING_MODE_TOKEN">
              <PricingRow
                :label="t(prefixKey('inputPrice'))"
                :value="model.pricing.input_price"
                :unit="t(prefixKey('unitPerMillion'))"
                :scale="perMillionScale"
              />
              <PricingRow
                :label="t(prefixKey('outputPrice'))"
                :value="model.pricing.output_price"
                :unit="t(prefixKey('unitPerMillion'))"
                :scale="perMillionScale"
              />
              <PricingRow
                :label="t(prefixKey('cacheWrite5mPrice'))"
                :value="model.pricing.cache_write_price"
                :unit="t(prefixKey('unitPerMillion'))"
                :scale="perMillionScale"
              />
              <PricingRow
                v-if="model.pricing.cache_write_1h_price != null"
                :label="t(prefixKey('cacheWrite1hPrice'))"
                :value="model.pricing.cache_write_1h_price"
                :unit="t(prefixKey('unitPerMillion'))"
                :scale="perMillionScale"
              />
              <PricingRow
                :label="t(prefixKey('cacheReadPrice'))"
                :value="model.pricing.cache_read_price"
                :unit="t(prefixKey('unitPerMillion'))"
                :scale="perMillionScale"
              />
              <PricingRow
                v-if="model.pricing.image_input_price != null && model.pricing.image_input_price > 0"
                :label="t(prefixKey('imageInputPrice'))"
                :value="model.pricing.image_input_price"
                :unit="t(prefixKey('unitPerMillion'))"
                :scale="perMillionScale"
              />
              <PricingRow
                v-if="model.pricing.image_output_price != null && model.pricing.image_output_price > 0"
                :label="t(prefixKey('imageOutputPrice'))"
                :value="model.pricing.image_output_price"
                :unit="t(prefixKey('unitPerMillion'))"
                :scale="perMillionScale"
              />
            </template>

            <PricingRow
              v-if="
                model.pricing.billing_mode === BILLING_MODE_PER_REQUEST &&
                model.pricing.per_request_price != null
              "
              :label="t(prefixKey('perRequestPrice'))"
              :value="model.pricing.per_request_price"
              :unit="t(prefixKey('unitPerRequest'))"
              :scale="1"
            />

            <PricingRow
              v-if="
                model.pricing.billing_mode === BILLING_MODE_IMAGE &&
                model.pricing.image_output_price != null
              "
              :label="t(prefixKey('imageOutputPrice'))"
              :value="model.pricing.image_output_price"
              :unit="t(prefixKey('unitPerRequest'))"
              :scale="1"
            />

            <PricingRow
              v-if="model.pricing.billing_mode === BILLING_MODE_VIDEO && model.pricing.per_request_price != null"
              :label="t(prefixKey('videoPrice'))"
              :value="model.pricing.per_request_price"
              :unit="t(prefixKey('unitPerSecond'))"
              :scale="1"
            />

            <!-- Round 18 (G1): a token tier's input and output prices in two columns under their names (they were one
                 "A / B"); the unit once, beside the title. Other modes: one price per tier. -->
            <div
              v-if="model.pricing.intervals && model.pricing.intervals.length > 0"
              class="ac-pop__iv"
            >
              <div class="ac-pop__ivt">
                {{ t(prefixKey('intervals')) }}<span v-if="tokenTiers" class="ac-pop__ivu">{{ t(prefixKey('unitPerMillion')) }}</span>
              </div>
              <table class="ac-pop__ivtab" data-testid="pricing-intervals">
                <thead v-if="tokenTiers">
                  <tr>
                    <th scope="col"><span class="sr-only">{{ t(prefixKey('intervals')) }}</span></th>
                    <th scope="col">{{ t(prefixKey('inputPrice')) }}</th>
                    <th scope="col">{{ t(prefixKey('outputPrice')) }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(iv, idx) in model.pricing.intervals" :key="idx">
                    <th scope="row" class="ac-pop__k">
                      <template v-if="iv.tier_label">{{ iv.tier_label }}</template>
                      <template v-else>{{ formatRange(iv.min_tokens, iv.max_tokens) }}</template>
                    </th>
                    <template v-if="tokenTiers">
                      <td class="num" data-testid="interval-input">{{ intervalPrices(iv, model.pricing).input }}</td>
                      <td class="num" data-testid="interval-output">{{ intervalPrices(iv, model.pricing).output }}</td>
                    </template>
                    <td v-else class="num">{{ formatInterval(iv, model.pricing) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import PricingRow from './PricingRow.vue'
import { formatScaled, resolveIntervalPrices } from '@/utils/pricing'
import {
  BILLING_MODE_TOKEN,
  BILLING_MODE_PER_REQUEST,
  BILLING_MODE_IMAGE,
  BILLING_MODE_VIDEO
} from '@/constants/channel'
// 复用 api/channels.ts 的用户侧最小形态 DTO。
// admin 侧 ChannelModelPricing 字段更多，但结构上是用户 DTO 的超集，admin 视图传入可直接通过结构化子类型检查。
import type { UserPricingInterval, UserSupportedModel, UserSupportedModelPricing } from '@/api/channels'
import PlatformIcon from '@/components/common/PlatformIcon.vue'
import type { GroupPlatform } from '@/types'
import './channelsDesk.css'

const props = withDefaults(
  defineProps<{
    model: UserSupportedModel
    /** i18n 前缀：管理端传 `admin.availableChannels.pricing`，用户端传 `availableChannels.pricing`。 */
    pricingKeyPrefix?: string
    noPricingLabel?: string
    showPlatform?: boolean
    /**
     * 当 model.platform 缺失（如 admin 聚合场景）时，用父行的平台作为兜底着色。
     * 仅用于视觉，不影响业务逻辑。
     */
    platformHint?: string
  }>(),
  {
    pricingKeyPrefix: 'availableChannels.pricing',
    noPricingLabel: '',
    showPlatform: true,
    platformHint: ''
  }
)

const effectivePlatform = computed<string>(() => props.model.platform || props.platformHint || '')

const { t } = useI18n()

/** 按 token 定价展示时的换算单位：每百万 token。 */
const perMillionScale = 1_000_000


function prefixKey(k: string): string {
  return `${props.pricingKeyPrefix}.${k}`
}

const billingModeLabel = computed(() => {
  const mode = props.model.pricing?.billing_mode
  switch (mode) {
    case BILLING_MODE_TOKEN:
      return t(prefixKey('billingModeToken'))
    case BILLING_MODE_PER_REQUEST:
      return t(prefixKey('billingModePerRequest'))
    case BILLING_MODE_IMAGE:
      return t(prefixKey('billingModeImage'))
    case BILLING_MODE_VIDEO:
      return t(prefixKey('billingModeVideo'))
    default:
      return '-'
  }
})

function formatRange(min: number, max: number | null): string {
  const maxLabel = max == null ? '∞' : String(max)
  return `(${min}, ${maxLabel}]`
}

/** Token tiers (input and output prices in two columns), as opposed to one price per tier. */
const tokenTiers = computed(() => {
  const mode = props.model.pricing?.billing_mode
  return mode !== BILLING_MODE_VIDEO && mode !== BILLING_MODE_PER_REQUEST && mode !== BILLING_MODE_IMAGE
})

function intervalPrices(iv: UserPricingInterval, pricing: UserSupportedModelPricing): { input: string; output: string } {
  const resolved = resolveIntervalPrices(iv, pricing)
  return {
    input: formatScaled(resolved.input_price, perMillionScale),
    output: formatScaled(resolved.output_price, perMillionScale)
  }
}

function formatInterval(iv: UserPricingInterval, pricing: UserSupportedModelPricing): string {
  if (pricing.billing_mode === BILLING_MODE_VIDEO) {
    return `${formatScaled(iv.per_request_price, 1)} ${t(prefixKey('unitPerSecond'))}`
  }
  if (pricing.billing_mode === BILLING_MODE_PER_REQUEST || pricing.billing_mode === BILLING_MODE_IMAGE) {
    return formatScaled(iv.per_request_price, 1)
  }
  const resolved = resolveIntervalPrices(iv, pricing)
  const input = formatScaled(resolved.input_price, perMillionScale)
  const output = formatScaled(resolved.output_price, perMillionScale)
  return `${input} / ${output}`
}

// ── Popover positioning ─────────────────────────────────────────────
// Teleport-to-body + fixed positioning avoids being clipped by overflow-hidden ancestors (the parent table card).
// Round 18 (G6): below the chip; above it when there is no room below and room between the page's sticky bars and the
// chip; else against the viewport's bottom edge. Never taller than the viewport less 8px each side (CSS), scrolling
// inside; it takes the pointer, so it can be scrolled, and stays while the pointer is on it.
const show = ref(false)
const pinned = ref(false)
const popId = `ac-pop-${useId()}`
const triggerEl = ref<HTMLElement | null>(null)
const popoverEl = ref<HTMLElement | null>(null)
const popoverStyle = ref<Record<string, string>>({ top: '0px', left: '0px' })
const LEAVE_MS = 120
let hideTimer: ReturnType<typeof setTimeout> | undefined

/** The bottom of the sticky bars over the page (shell .bars) above the chip. */
function barsBottom(top: number, margin: number): number {
  let bottom = margin
  for (const bar of document.querySelectorAll<HTMLElement>('.bars')) {
    const r = bar.getBoundingClientRect()
    if (r.height > 0 && r.bottom <= top + 1) bottom = Math.max(bottom, r.bottom + margin)
  }
  return bottom
}

function updatePosition() {
  const trigger = triggerEl.value
  if (!trigger) return
  const rect = trigger.getBoundingClientRect()
  const margin = 8
  const popover = popoverEl.value
  const popWidth = popover?.offsetWidth ?? 320
  const popHeight = popover?.offsetHeight ?? 240
  const vw = window.innerWidth
  const vh = window.innerHeight

  let top = rect.bottom + margin
  if (top + popHeight > vh - margin) {
    const above = rect.top - popHeight - margin
    top = above >= barsBottom(rect.top, margin) ? above : Math.max(margin, vh - margin - popHeight)
  }

  let left = rect.left + rect.width / 2 - popWidth / 2
  if (left < margin) left = margin
  if (left + popWidth > vw - margin) left = vw - margin - popWidth

  popoverStyle.value = {
    top: `${Math.round(top)}px`,
    left: `${Math.round(Math.max(margin, left))}px`,
  }
}

function listen(on: boolean) {
  const method = on ? 'addEventListener' : 'removeEventListener'
  window[method]('scroll', onScroll, true)
  window[method]('resize', updatePosition)
  document[method]('pointerdown', onPressOutside, true)
}

/** A scroll of the page moves it with the chip; its own scrolling does not. */
function onScroll(event: Event) {
  if (event.target instanceof Node && popoverEl.value?.contains(event.target)) return
  updatePosition()
}

function onPressOutside(event: Event) {
  const target = event.target instanceof Node ? event.target : null
  if (target && (triggerEl.value?.contains(target) || popoverEl.value?.contains(target))) return
  close()
}

function open() {
  clearTimeout(hideTimer)
  if (show.value) return
  show.value = true
  nextTick(() => {
    if (popoverEl.value) popoverEl.value.scrollTop = 0
    updatePosition()
    listen(true)
  })
}

function close() {
  clearTimeout(hideTimer)
  pinned.value = false
  if (!show.value) return
  show.value = false
  listen(false)
}

function onEnter() {
  open()
}

/** Leaving the chip for the popover (or focus moving into it) keeps it; otherwise it goes a moment later. */
function onLeave(event?: Event) {
  if (pinned.value) return
  const to = event && 'relatedTarget' in event ? ((event as MouseEvent | FocusEvent).relatedTarget as Node | null) : null
  if (to && popoverEl.value?.contains(to)) return
  clearTimeout(hideTimer)
  hideTimer = setTimeout(close, LEAVE_MS)
}

function onPopEnter() {
  clearTimeout(hideTimer)
}

function onPopLeave(event: MouseEvent) {
  if (pinned.value) return
  const to = event.relatedTarget as Node | null
  if (to && triggerEl.value?.contains(to)) return
  clearTimeout(hideTimer)
  hideTimer = setTimeout(close, LEAVE_MS)
}

/** A click or a tap holds it open; a second one closes it. */
function onClick() {
  if (pinned.value) {
    close()
    return
  }
  pinned.value = true
  open()
}

const SCROLL_KEYS: Record<string, number> = { ArrowDown: 40, ArrowUp: -40, PageDown: 240, PageUp: -240 }
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && show.value) {
    event.stopPropagation()
    close()
    return
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    onClick()
    return
  }
  const step = SCROLL_KEYS[event.key]
  const pop = popoverEl.value
  if (step && show.value && pop && pop.scrollHeight > pop.clientHeight) {
    event.preventDefault()
    pop.scrollTop += step
  }
}

onBeforeUnmount(() => {
  clearTimeout(hideTimer)
  listen(false)
})
</script>
