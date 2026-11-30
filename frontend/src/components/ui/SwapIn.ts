import { Transition, defineComponent, h } from 'vue'
import { riseIn } from '@/utils/interactionSpring'

/**
 * <SwapIn>: tab content swapped by v-if / v-else (a tab's panel, a drawer's or a dialog's view) comes in when it
 * changes (round 11, F1): the old branch goes at once, the new one rises in as v-swap-in does (utils/swapIn.ts,
 * interactionSpring.ts riseIn: from .4 opacity and 6px below, 200ms fade on the soft spring). It is a transition with no
 * element of its own and no leave, so the page's layout does not change. Nothing on the first render or with reduced
 * motion. For panels kept alive with v-show inside one container, use v-swap-in.
 *
 *   <SwapIn><ConfigPanel v-if="tab === 'config'" /><RecordsPanel v-else /></SwapIn>
 */
export default defineComponent({
  name: 'SwapIn',
  setup(_, { slots }) {
    const onEnter = (el: Element, done: () => void) => {
      const animations = riseIn(el)
      if (!animations.length) return done()
      void Promise.all(animations.map((a) => a.finished)).then(done, done)
    }
    return () => h(Transition, { css: false, onEnter }, slots)
  }
})
