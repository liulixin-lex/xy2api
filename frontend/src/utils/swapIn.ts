import type { Directive } from 'vue'
import { blurIn, riseIn } from './interactionSpring'

/**
 * v-swap-in="key": the element's content was swapped for another (a tab, a view mode, a step) whenever `key` changes;
 * it then comes in once (utils/interactionSpring.ts riseIn: from .4 opacity, 6px below, 200ms fade and the soft
 * spring). Nothing on mount, on an unchanged key, or with reduced motion. For page tabs whose panels are v-if / v-show
 * blocks inside one container (round 11, M: a tab's content switched in a single frame).
 *
 *   <section v-swap-in="tab"><ConfigPanel v-if="tab === 'config'" /><RecordsPanel v-else /></section>
 *
 * Panels kept alive with v-show may each carry it, after their v-show: only the one shown comes in. Branches swapped
 * with no element that stays (v-if / v-else at the page's top level) use <SwapIn> (components/ui/SwapIn.ts).
 *
 *   <div v-show="tab === 'a'" v-swap-in="tab">…</div><div v-show="tab === 'b'" v-swap-in="tab">…</div>
 */
export const vSwapIn: Directive<HTMLElement, unknown> = {
  updated(el, binding) {
    if (binding.value === binding.oldValue) return
    // A v-show panel that is (now) hidden does not move (F1): put v-swap-in after v-show, which has set it by now.
    if (el.style.display === 'none') return
    riseIn(el)
  }
}

/**
 * v-blur-swap="value": a figure that shows a new value comes into focus (utils/interactionSpring.ts blurIn) whenever
 * `value` changes; nothing on mount, on an unchanged value (a refresh that changes nothing changes nothing on screen),
 * or with reduced motion (round 22: the channel status figures).
 */
export const vBlurSwap: Directive<HTMLElement, unknown> = {
  updated(el, binding) {
    if (binding.value !== binding.oldValue) blurIn(el)
  }
}
