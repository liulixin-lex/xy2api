import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** A source file under src/, as written (a CSS import would come back processed, or empty, in the test runner). */
const source = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8')

/** The properties a transition may animate (design rules §3: only transform and opacity; visibility only as a delay). */
const ALLOWED = new Set(['transform', 'opacity', 'translate', 'visibility', 'none'])

/** Every property named by a `transition` or `transition-property` declaration in the source. */
function transitioned(source: string): string[] {
  const names: string[] = []
  for (const match of source.matchAll(/transition(-property)?\s*:\s*([^;}]+)[;}]/g)) {
    for (const part of match[2].split(',')) names.push(part.trim().split(/\s+/)[0])
  }
  return names
}

describe('transitions (3H review fixes)', () => {
  it.each([
    ['views/admin/settings/desk/desk.css'],
    ['views/admin/settings/desk/SettingsDesk.vue'],
    ['views/admin/settings/desk/SettingsHint.vue'],
    ['features/prompt-audit/components/FilterDeleteDialog.vue'],
    ['features/prompt-audit/components/CopyValue.vue'],
    ['components/admin/subscription/SubscriptionUserFilter.vue'],
    // The same rule for the batch's other new transitions the review listed outside its three examples.
    ['components/account/form/accountForm.css'],
    ['components/admin/listDesk/ListToolRow.vue'],
    ['components/admin/listDesk/listDesk.css'],
    ['components/admin/monitor/MonitorFormDialog.vue'],
    ['components/admin/user/UserAllowedGroupsModal.vue'],
    ['features/support-chat/AdminSupportChatInbox.vue'],
  ])('3H-1 #22 %s animates only transform and opacity', (path: string) => {
    const text = source(path)
    expect(text.length).toBeGreaterThan(0)
    expect(transitioned(text).filter((name) => !ALLOWED.has(name))).toEqual([])
  })
})
