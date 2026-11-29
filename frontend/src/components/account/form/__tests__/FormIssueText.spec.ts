import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import FormIssueText from '../FormIssueText.vue'
import { useFormIssues } from '@/composables/useFormIssues'

describe('FormIssueText', () => {
  it("shows its field's message only, and goes when the message clears", async () => {
    let issues!: ReturnType<typeof useFormIssues>
    const Host = {
      components: { FormIssueText },
      setup() {
        issues = useFormIssues({ root: () => document.body, fallback: () => {} })
        // The test environment lays nothing out: set the state as a laid-out field would.
        return { issues }
      },
      template: '<div><FormIssueText :issues="issues" field="name" /><FormIssueText :issues="issues" field="key" /></div>'
    }
    const wrapper = mount(Host)
    expect(wrapper.find('.afd-issue').exists()).toBe(false)
    issues.state.field = 'key'
    issues.state.message = 'API key required'
    await nextTick()
    expect(wrapper.findAll('.afd-issue').map((p) => [p.attributes('data-issue'), p.text()])).toEqual([['key', 'API key required']])
    issues.clear()
    await nextTick()
    expect(wrapper.find('.afd-issue').exists()).toBe(false)
  })
})
