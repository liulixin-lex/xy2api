import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import AmbientBackdrop from '../AmbientBackdrop.vue'
import { useShellMetric } from '@/composables/useShellMetric'

// The selected metric's light is written on the layers that use it, never on <html>: flipping an attribute on the root
// restyled the whole document (about 30ms on the usage page with 100 rows) on every KPI switch.
describe('the metric attribute', () => {
  it('sits on the backdrop, not on <html>, and follows the page', async () => {
    const metric = ref<string | null>('tokens')
    const Page = defineComponent({
      setup() {
        useShellMetric(metric)
        return () => h(AmbientBackdrop)
      }
    })
    const w = mount(Page)
    await nextTick()
    expect(w.get('.app-bg').attributes('data-metric')).toBe('token')
    expect(document.documentElement.hasAttribute('data-metric')).toBe(false)
    metric.value = 'actual_cost'
    await nextTick()
    expect(w.get('.app-bg').attributes('data-metric')).toBe('cost')
    metric.value = null
    await nextTick()
    expect(w.get('.app-bg').attributes('data-metric')).toBeUndefined()
    w.unmount()
  })

  it('is never read from the root in the theme', () => {
    const dir = join(process.cwd(), 'src/styles/theme/')
    const rootKeyed = /:root(?:\[[^\]]*\])*\[data-metric/
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.css'))) {
      expect(rootKeyed.test(readFileSync(dir + file, 'utf8')), file).toBe(false)
    }
  })
})
