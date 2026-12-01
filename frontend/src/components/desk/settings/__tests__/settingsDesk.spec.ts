import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import SettingsDesk from '../SettingsDesk.vue'
import SettingsSection from '../SettingsSection.vue'
import SettingsRow from '../SettingsRow.vue'
import UiHint from '@/components/ui/UiHint.vue'
import SettingsSaveBar from '../SettingsSaveBar.vue'
import { pickCurrentSection } from '../settingsNav'
import { useSettingsDirty } from '../useSettingsDirty'

const i18n = () =>
  createI18n({
    legacy: false,
    locale: 'zh',
    missingWarn: false,
    fallbackWarn: false,
    messages: { zh: {} }
  })

describe('pickCurrentSection', () => {
  it('lights the last section whose top reached the reading line', () => {
    expect(pickCurrentSection([80, 600, 1400], 100, false)).toBe(0)
    expect(pickCurrentSection([-400, 90, 900], 100, false)).toBe(1)
    expect(pickCurrentSection([-900, -300, 100], 100, false)).toBe(2)
  })

  it('keeps the first section before any reached the line, and the last once the page cannot scroll', () => {
    expect(pickCurrentSection([300, 900], 100, false)).toBe(0)
    expect(pickCurrentSection([-200, 400, 700], 100, true)).toBe(2)
    expect(pickCurrentSection([], 100, false)).toBe(-1)
  })
})

describe('useSettingsDirty', () => {
  it('is clean until the state differs from the copy taken at load or save', async () => {
    const form = reactive({ name: 'a', list: [1, 2] })
    const { dirty, markClean, reset } = useSettingsDirty(() => form)
    expect(dirty.value).toBe(false)
    markClean()
    expect(dirty.value).toBe(false)
    form.name = 'b'
    expect(dirty.value).toBe(true)
    form.name = 'a'
    expect(dirty.value).toBe(false)
    form.list.push(3)
    expect(dirty.value).toBe(true)
    markClean()
    expect(dirty.value).toBe(false)
    form.name = 'c'
    reset()
    expect(dirty.value).toBe(false)
  })

  it('takes a snapshot taken earlier as saved, so later edits stay unsaved (3H-10)', () => {
    const form = reactive({ name: 'a' })
    const { dirty, snapshot, markClean } = useSettingsDirty(() => form)
    markClean()
    form.name = 'sent'
    const sent = snapshot()
    form.name = 'typed after'
    markClean(sent)
    expect(dirty.value).toBe(true)
    form.name = 'sent'
    expect(dirty.value).toBe(false)
  })
})

describe('SettingsRow', () => {
  it('names its control group by the label and folds the description into a tip', () => {
    const w = mount(SettingsRow, {
      props: { label: '站点名称', hint: '显示在邮件和页面标题中', labelFor: 'site-name' },
      slots: { default: '<input id="site-name" class="input" />' },
      global: { plugins: [i18n()] }
    })
    const label = w.get('label')
    expect(label.text()).toBe('站点名称')
    expect(label.attributes('for')).toBe('site-name')
    expect(w.get('[role="group"]').attributes('aria-labelledby')).toBe(label.attributes('id'))
    expect(w.findComponent(UiHint).props('text')).toBe('显示在邮件和页面标题中')
    expect(w.text()).not.toContain('显示在邮件和页面标题中')
  })

  it('has no tip button without a description, and keeps a switch row on its line', () => {
    const w = mount(SettingsRow, {
      props: { label: '开放注册', control: 'switch' },
      slots: { default: '<button role="switch" />' },
      global: { plugins: [i18n()] }
    })
    expect(w.find('[data-ui-hint]').exists()).toBe(false)
    expect(w.classes()).toContain('set-row--switch')
    expect(w.get('.set-row__label').element.tagName).toBe('SPAN')
  })
})

describe('SettingsSaveBar', () => {
  it('submits the page form from the bar and shows the capsule only while there are changes', async () => {
    const w = mount(SettingsSaveBar, {
      props: { form: 'settings-form', dirty: false, saving: false },
      global: { plugins: [i18n()] }
    })
    const button = w.get('[data-test="settings-save"]')
    expect(button.attributes('type')).toBe('submit')
    expect(button.attributes('form')).toBe('settings-form')
    expect(w.find('[data-test="settings-dirty"]').exists()).toBe(false)
    await w.setProps({ dirty: true })
    expect(w.get('[data-test="settings-dirty"]').attributes('role')).toBe('status')
    await w.setProps({ saving: true })
    expect(button.attributes('disabled')).toBeDefined()
  })
})

describe('SettingsDesk', () => {
  let scrollTo: ReturnType<typeof vi.fn>
  beforeEach(() => {
    scrollTo = vi.fn()
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo
  })
  afterEach(() => {
    document.body.innerHTML = ''
  })

  const Page = defineComponent({
    props: { showLast: { type: Boolean, default: true } },
    setup(props) {
      const group = ref('general')
      return () =>
        h(
          SettingsDesk,
          {
            groups: [
              { key: 'general', label: '通用设置' },
              { key: 'security', label: '安全与认证' }
            ],
            group: group.value,
            'onUpdate:group': (value: string) => (group.value = value)
          },
          () => [
            h('div', { 'data-settings-group': 'general', style: group.value === 'general' ? '' : 'display:none' }, [
              h(SettingsSection, { title: '站点设置' }, () => 'a'),
              props.showLast ? h(SettingsSection, { title: '自定义菜单页面' }, () => 'b') : null
            ]),
            h('div', { 'data-settings-group': 'security', style: group.value === 'security' ? '' : 'display:none' }, [
              h(SettingsSection, { title: '注册设置' }, () => 'c'),
              h(SettingsSection, { title: '管理员 API Key', danger: true }, () => 'd')
            ])
          ]
        )
    }
  })

  it('lists the groups and, under the current one, its sections in page order', async () => {
    const w = mount(Page, { attachTo: document.body, global: { plugins: [i18n()] } })
    await flushPromises()
    const groups = w.findAll('.set-nav__group')
    expect(groups.map((g) => g.text())).toEqual(['通用设置', '安全与认证'])
    expect(groups[0].attributes('aria-current')).toBe('page')
    expect(w.findAll('.set-nav__sec').map((a) => a.text())).toEqual(['站点设置', '自定义菜单页面'])

    await groups[1].trigger('click')
    await flushPromises()
    expect(w.findAll('.set-nav__sec').map((a) => a.text())).toEqual(['注册设置', '管理员 API Key'])
    expect(w.findAll('.set-nav__sec')[1].classes()).toContain('is-danger')
    // A new group starts at its top
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' })
    w.unmount()
  })

  it('drops a section from the directory when it leaves the page', async () => {
    const w = mount(Page, { attachTo: document.body, global: { plugins: [i18n()] } })
    await flushPromises()
    expect(w.findAll('.set-nav__sec')).toHaveLength(2)
    await w.setProps({ showLast: false })
    await nextTick()
    expect(w.findAll('.set-nav__sec').map((a) => a.text())).toEqual(['站点设置'])
    w.unmount()
  })

  it('scrolls to a section from the directory and lights it, focusing its title without a second scroll', async () => {
    const w = mount(Page, { attachTo: document.body, global: { plugins: [i18n()] } })
    await flushPromises()
    const target = w.findAll('[data-settings-section]')[1].element as HTMLElement
    target.getBoundingClientRect = () => ({ top: 900, bottom: 1200, left: 0, right: 0, width: 0, height: 300, x: 0, y: 900, toJSON: () => ({}) })
    const focus = vi.spyOn(target.querySelector('[data-settings-heading]') as HTMLElement, 'focus')
    await w.findAll('.set-nav__sec')[1].trigger('click')
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 900 - 72 - 16 }))
    expect(w.findAll('.set-nav__sec')[1].attributes('aria-current')).toBe('location')
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    w.unmount()
  })

  it('brings the new group in once it is switched to (round 11, A0 M-04)', async () => {
    document.documentElement.dataset.motion = 'full'
    const calls: Array<{ el: Element; frames: Keyframe[] }> = []
    const proto = HTMLElement.prototype as unknown as { animate?: unknown }
    proto.animate = function (this: Element, frames: Keyframe[]) {
      calls.push({ el: this, frames })
      return { cancel() {} }
    }
    try {
      const w = mount(Page, { attachTo: document.body, global: { plugins: [i18n()] } })
      await flushPromises()
      expect(calls).toHaveLength(0)
      await w.findAll('.set-nav__group')[1].trigger('click')
      await flushPromises()
      const security = w.get('[data-settings-group="security"]').element
      expect(calls.map((c) => c.el)).toEqual([security, security])
      expect(calls[0].frames).toEqual([{ opacity: 0.4 }, { opacity: 1 }])
      expect(String(calls[1].frames[0].transform)).toContain('6px')
      w.unmount()
    } finally {
      delete proto.animate
      delete document.documentElement.dataset.motion
    }
  })
})
