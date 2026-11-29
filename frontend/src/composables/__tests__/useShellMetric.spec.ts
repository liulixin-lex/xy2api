import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, effectScope, h, nextTick, ref, type Ref } from 'vue'
import { toShellMetric, useCurrentShellMetric, useShellMetric } from '../useShellMetric'

/** A component that owns the shell metric while mounted. */
function owner(source: Ref<string | null | undefined>) {
  return mount(
    defineComponent({
      setup() {
        useShellMetric(source)
        return () => h('div')
      }
    })
  )
}

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
})

describe('toShellMetric', () => {
  it.each([
    ['token', 'token'],
    ['tokens', 'token'],
    ['request', 'request'],
    ['requests', 'request'],
    ['cost', 'cost'],
    ['actual_cost', 'cost'],
    ['money', 'cost'],
    ['cache', 'cache']
  ])('maps %s to %s', (id, metric) => {
    expect(toShellMetric(id)).toBe(metric)
  })

  it.each([null, undefined, '', 'latency', 'TOKENS', 'constructor', 'toString'])('maps %s to null', (id) => {
    expect(toShellMetric(id)).toBeNull()
  })
})

describe('useShellMetric', () => {
  it('publishes the mounted page metric and follows its changes', async () => {
    const current = useCurrentShellMetric()
    const source = ref<string | null>('tokens')
    wrappers.push(owner(source))
    expect(current.value).toBe('token')

    source.value = 'actual_cost'
    await nextTick()
    expect(current.value).toBe('cost')

    source.value = 'unknown'
    await nextTick()
    expect(current.value).toBeNull()
  })

  it('releases the metric on unmount', () => {
    const current = useCurrentShellMetric()
    const w = owner(ref('requests'))
    expect(current.value).toBe('request')
    w.unmount()
    expect(current.value).toBeNull()
  })

  it('the newest owner with a metric wins; an earlier one neither overrides it nor clears it', async () => {
    const current = useCurrentShellMetric()
    const first = ref<string | null>('cost')
    const a = owner(first)
    const b = owner(ref('cache'))
    wrappers.push(b)
    expect(current.value).toBe('cache')

    first.value = 'tokens'
    await nextTick()
    expect(current.value).toBe('cache')

    a.unmount()
    expect(current.value).toBe('cache')
  })

  it('an owner without a metric claims nothing', () => {
    const current = useCurrentShellMetric()
    wrappers.push(owner(ref('tokens')))
    wrappers.push(owner(ref(null)))
    expect(current.value).toBe('token')
  })

  it('when the newest owner goes, the one before it shows again', () => {
    const current = useCurrentShellMetric()
    wrappers.push(owner(ref('requests')))
    const section = owner(ref('cache'))
    expect(current.value).toBe('cache')
    section.unmount()
    expect(current.value).toBe('request')
  })

  it('works in a bare effect scope (released on stop)', () => {
    const current = useCurrentShellMetric()
    const scope = effectScope()
    scope.run(() => useShellMetric(() => 'money'))
    expect(current.value).toBe('cost')
    scope.stop()
    expect(current.value).toBeNull()
  })

  it('the read side is read-only', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const current = useCurrentShellMetric()
    // @ts-expect-error readonly ref
    current.value = 'token'
    expect(current.value).toBeNull()
    warn.mockRestore()
  })
})
