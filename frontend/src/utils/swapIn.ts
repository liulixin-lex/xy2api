import type { Directive } from 'vue'
import { riseIn } from './interactionSpring'

/**
 * v-swap-in="key": the element's content was swapped for another (a tab, a view mode, a step) whenever `key` changes;
 * it then comes in once (utils/interactionSpring.ts riseIn: from .4 opacity, 6px below, 200ms fade and the soft
 * spring). Nothing on mount, on an unchanged key, or with reduced motion. For page tabs whose panels are v-if / v-show
 * blocks inside one container (round 11, M: a tab's content switched in a single frame).
 *
 *   <section v-swap-in="tab"><ConfigPanel v-if="tab === 'config'" /><RecordsPanel v-else /></section>
 */
export const vSwapIn: Directive<HTMLElement, unknown> = {
  updated(el, binding) {
    if (binding.value === binding.oldValue) return
    riseIn(el)
  }
}
