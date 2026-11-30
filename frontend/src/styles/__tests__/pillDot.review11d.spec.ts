// Round 11 D1 (the lead's C4): a status pill names its state with its wash and ink; the same-colour dot inside it is not
// drawn, except the off state's hollow ring. The real component and the app's compiled styles.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import StatusDot from '@/components/common/StatusDot.vue'
import { applyAppStyles } from '@/__tests__/helpers/appStyles'

let remove: (() => void) | undefined
afterEach(() => {
  remove?.()
  document.body.innerHTML = ''
})

const Pills = defineComponent({
  components: { StatusDot },
  template: `<div>
    <span class="ld-state" data-t="ok"><StatusDot tone="ok" />正常</span>
    <span class="st-pill" data-t="error"><StatusDot tone="error" />错误</span>
    <span class="pf-state" data-t="back"><StatusDot tone="back" />限流</span>
    <span class="set-state" data-t="info"><StatusDot tone="info" />同步中</span>
    <span class="ld-state" data-t="off"><StatusDot tone="off" />停用</span>
    <span class="legend" data-t="bare"><StatusDot tone="ok" />图例</span>
  </div>`
})

describe('status pills without the inner dot (round 11 D1)', () => {
  it('hides the same-colour dot in every kind of pill and keeps the off ring and any dot outside a pill', async () => {
    const w = mount(Pills, { attachTo: document.body })
    remove = await applyAppStyles()
    const dot = (t: string) => getComputedStyle(w.get(`[data-t="${t}"] .status-dot`).element)
    for (const t of ['ok', 'error', 'back', 'info']) expect(dot(t).display, t).toBe('none')
    expect(dot('off').display).not.toBe('none')
    expect(w.get('[data-t="off"] .status-dot').classes()).toContain('status-dot--off')
    expect(dot('bare').display).not.toBe('none')
    // The words stay whole in the pill.
    expect(w.get('[data-t="ok"]').text()).toBe('正常')
  })
})
