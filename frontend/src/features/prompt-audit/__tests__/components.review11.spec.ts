import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import CopyValue from '../components/CopyValue.vue'
import EventWorkspace from '../components/EventWorkspace.vue'
import type { PromptAuditEvent } from '../types'
import { emptyEventFilters } from '../viewModel'

vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ locale: { value: 'en' }, t: (key: string) => key }) }
})

/** The markup without Vue's comment placeholders (removed as DOM nodes) and scope attributes. */
const strip = (html: string) => {
  const box = document.createElement('div')
  box.innerHTML = html
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_COMMENT)
  const comments: Node[] = []
  while (walker.nextNode()) comments.push(walker.currentNode)
  for (const comment of comments) comment.parentNode?.removeChild(comment)
  return box.innerHTML.replace(/ data-v-[a-z0-9]+=""/g, '')
}
const event = {
  id: 1, job_id: 1, decision: 'flag', risk_level: 'medium', action: 'Flag', categories: [], matched_scanners: [], scanner_scores: {}, scanner_evidence: {}, scanner_backend: 'x', scanner_version: '1', guard_endpoint_id: 'g', policy_id: 'p', policy_version: 1, config_version: 1, chunk_total: 1, latency_ms: 10, issue_summaries: [], created_at: '2026-07-16T00:00:00Z',
  snapshot: { request_id: 'r', user_id: 1, username: 'hello_world_2026', user_email: 'hello_world_2026@example.test', api_key_id: 2, api_key_name: 'k', group_id: 3, group_name: 'Alpha', provider: 'openai', endpoint: '/v1/chat/completions', protocol: 'openai_chat', model: 'gpt-5.2-codex', prompt_hash: 'a', redacted_preview: 'x', full_prompt: 'x', prompt_length: 1, message_count: 1, stage: 'http' },
} as unknown as PromptAuditEvent

// Review 11: narrow cells broke values inside a word ("hello_world_2026@example.co" / "m", "gpt-5.2-co" / "dex"); they
// break between their parts now, and the row's action carries its word.
describe('prompt audit cells (review 11)', () => {
  it('breaks a copied value after its separators and before its "@"', () => {
    const w = mount(CopyValue, { props: { value: 'hello_world_2026@example.test', label: 'Email' } })
    expect(strip(w.get('.pa-copy__v').html())).toContain('hello_<wbr>world_<wbr>2026<wbr>@example.<wbr>test')
    expect(w.get('.pa-copy__v').text()).toBe('hello_world_2026@example.test')
  })

  it('breaks the model after its hyphens and dots and words the row action', () => {
    const w = mount(EventWorkspace, {
      props: { events: [event], total: 1, page: 1, pageSize: 20, filters: emptyEventFilters(), selectedIds: [], loading: false, error: '', canDelete: true },
      global: { stubs: { Pagination: true, UiMenu: true } },
    })
    expect(strip(w.get('.pa-events__via').html())).toContain('gpt-<wbr>5.<wbr>2-<wbr>codex<wbr>')
    const del = w.get('[data-test="event-delete"]')
    expect(del.classes()).toEqual(expect.arrayContaining(['cd-op--text', 'cd-op--stack']))
    expect(del.get('.cd-op__w').text()).toBe('common.delete')
  })
})
