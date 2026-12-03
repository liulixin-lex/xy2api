<template>
  <span ref="root" class="roll" :class="{ 'roll--instant': instant }">
    <span class="sr-only">{{ text }}</span>
    <span v-if="parts.pre" class="u pre" aria-hidden="true">{{ parts.pre }}</span>
    <span class="n" aria-hidden="true">
      <template v-for="c in chars" :key="c.key">
        <span v-if="c.digit !== null" class="digit" :data-k="c.key" :style="digitStyle(c.digit)">
          <span class="digit__strip" :style="{ '--d': c.digit }"><span v-for="n in 10" :key="n">{{ n - 1 }}</span></span>
        </span>
        <span v-else class="roll__ch" :data-k="c.key">{{ c.ch }}</span>
      </template>
    </span>
    <span v-if="parts.post" class="u post" data-k="post" aria-hidden="true">{{ parts.post }}</span>
  </span>
</template>

<script setup lang="ts">
/*
 * A KPI's main figure (theme/kit.css .roll / .digit, fx-typeset.css). On an automatic refresh the digits that
 * changed roll to their new value (~0.4s, at most four figures on screen at once); everything else changes in place.
 * Each digit is as wide as itself, not as the widest digit, so a "1" leaves no gap; when the widths change the digits
 * slide to their new places (transform only).
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { isMotionReduced } from '@/composables/useAppearance'
import { heroParts, type HeroKind, type HeroParts } from './heroNumber'
import { claimRoll, digitWidths } from './numberRoll'

const props = withDefaults(
  defineProps<{
    value: number | null | undefined
    kind?: HeroKind
    /** Custom split into prefix, number and unit (percentages, durations) */
    format?: (v: number | null | undefined) => HeroParts
    /** Roll the changed digits (an automatic refresh); otherwise the value changes in place */
    roll?: boolean
  }>(),
  { kind: 'int', format: undefined, roll: false }
)

const root = ref<HTMLElement | null>(null)
const widths = ref<number[] | null>(null)
const instant = ref(true)

const parts = computed<HeroParts>(() => (props.format ? props.format(props.value) : heroParts(props.value, props.kind)))
const text = computed(() => (parts.value.empty ? parts.value.num : parts.value.pre + parts.value.num + parts.value.post))
/** Digits and separators keyed from the right, so the same shape keeps its elements (and its strips roll). */
const chars = computed(() => {
  const s = parts.value.num
  const shape = s.replace(/\d/g, '0')
  return Array.from(s).map((ch, i) => ({
    key: `${shape}:${s.length - i}`,
    ch,
    digit: /\d/.test(ch) ? Number(ch) : null
  }))
})

/** Each digit's width in em of the figure's own size (px only where no size can be read). */
const unit = ref<'em' | 'px'>('px')
function digitStyle(d: number) {
  const w = widths.value?.[d]
  return w ? { width: `${+w.toFixed(4)}${unit.value}` } : undefined
}

/*
 * Round 17: the widths are kept in em, so a band that steps its figures down when one does not fit (KpiBand fit) narrows
 * the digits with the type. In px they kept the full size's widths: a six-cell band at 1440 drew its figures spaced
 * out, and since they never got narrower the band stepped down to its floor and still cut them at 1024.
 */
function measure() {
  if (!root.value) return
  const px = digitWidths(root.value)
  const size = parseFloat(getComputedStyle(root.value).fontSize)
  const em = !!px && size > 0
  widths.value = em ? px.map((w) => w / size) : px
  unit.value = em ? 'em' : 'px'
}

/** Where each glyph sits now, before the change, keyed like the template. */
function snapshot(): Map<string, number> {
  const at = new Map<string, number>()
  root.value?.querySelectorAll<HTMLElement>('[data-k]').forEach((el) => at.set(el.dataset.k as string, el.getBoundingClientRect().left))
  return at
}

watch(
  () => [parts.value.num, parts.value.pre, parts.value.post],
  async ([num], [prevNum]) => {
    const sameShape = num.replace(/\d/g, '0') === prevNum.replace(/\d/g, '0')
    const rolling = props.roll && sameShape && !parts.value.empty && !isMotionReduced() && claimRoll()
    const before = rolling ? snapshot() : null
    instant.value = !rolling
    await nextTick()
    if (!before || !root.value) return
    // The digits changed widths: slide each glyph from its old place (FLIP, transform only).
    root.value.querySelectorAll<HTMLElement>('[data-k]').forEach((el) => {
      const was = before.get(el.dataset.k as string)
      const dx = was === undefined ? 0 : was - el.getBoundingClientRect().left
      if (Math.abs(dx) > 0.25 && typeof el.animate === 'function') {
        el.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 400, easing: 'cubic-bezier(.16,1,.3,1)' })
      }
    })
  },
  { flush: 'pre' }
)

onMounted(() => {
  measure()
  void document.fonts?.ready.then(measure)
})
</script>
