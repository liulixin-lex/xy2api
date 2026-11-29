import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

import FieldInfo from '../FieldInfo.vue'
import { collaborationPlaintextInfo } from '../fieldInfoText'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('FieldInfo (round 10: the ⓘ beside a form label)', () => {
  it('is a named button that shows its text as the app tip at once on click or tap', async () => {
    const wrapper = mount(FieldInfo, { props: { text: 'First paragraph.\n\nSecond paragraph.' }, attachTo: document.body })
    const button = wrapper.get('button[data-testid="afd-info"]')
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('aria-label')).toBe('common.info')
    await button.trigger('click')
    const tip = document.getElementById('sq-tip')
    expect(tip?.hidden).toBe(false)
    expect(tip?.textContent).toBe('First paragraph.\n\nSecond paragraph.')
    wrapper.unmount()
  })

  it('does not submit or toggle the form it sits in', async () => {
    const submit = vi.fn()
    const host = mount({ components: { FieldInfo }, template: '<form @submit.prevent="submit"><label for="x">L</label><FieldInfo text="t" /><input id="x" type="checkbox" /></form>', methods: { submit } }, { attachTo: document.body })
    await host.get('[data-testid="afd-info"]').trigger('click')
    expect(submit).not.toHaveBeenCalled()
    expect((host.get('#x').element as HTMLInputElement).checked).toBe(false)
    host.unmount()
  })
})

describe('collaborationPlaintextInfo', () => {
  it('keeps the description and the three consent points, one per line', () => {
    const text = collaborationPlaintextInfo((key) => key)
    expect(text).toBe(
      'admin.accounts.openai.collaborationPlaintextDesc\n\n' +
        '• admin.resilience.settings.collab.consent.visible\n' +
        '• admin.resilience.settings.collab.consent.moderation\n' +
        '• admin.resilience.settings.collab.consent.permanent'
    )
  })
})
