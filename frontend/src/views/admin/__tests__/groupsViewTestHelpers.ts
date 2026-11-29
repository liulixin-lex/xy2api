/**
 * Shared helpers for the GroupsView specs (batch 3). The page fills the floating bar through PageBar (its stub renders
 * the bar's slots in place: "create" is there); a row has the board, the pencil and "⋯", whose menu (GroupActionMenu, the
 * kit's UiMenu in a popover on the body) holds the row's other actions.
 */
import { flushPromises, type VueWrapper } from '@vue/test-utils'

export { PageBarStub } from './accountsViewStubs'

/** The menu's item keys (GroupActionMenu on the kit's UiMenu, batch 3F) by the names the specs use. */
const ITEM_KEY: Record<string, string> = { 'composite-routes': 'composite', 'rate-multipliers': 'rate', 'rpm-overrides': 'rpm' }

/** Opens the first row's "⋯" menu and returns its item for an action (null when the menu has no such item). */
export async function openRowMenuItem(wrapper: VueWrapper, action: string): Promise<HTMLButtonElement | null> {
  await wrapper.get('[data-test="group-row-more"]').trigger('click')
  await flushPromises()
  return document.body.querySelector<HTMLButtonElement>(`.menu__item[data-key="${ITEM_KEY[action] ?? action}"]`)
}

/** Runs a row action through the first row's "⋯" menu. */
export async function clickRowAction(wrapper: VueWrapper, action: string): Promise<void> {
  const item = await openRowMenuItem(wrapper, action)
  if (!item) throw new Error(`the row menu has no "${action}" item`)
  item.click()
  await flushPromises()
}
