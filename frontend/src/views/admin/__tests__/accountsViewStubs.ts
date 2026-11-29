/**
 * Shared stubs for the AccountsView specs. The page fills the floating bar through PageBar, which teleports into the
 * shell's header; a spec mounts the page without the shell, so the stub renders the bar's slots in place and offers
 * the bar's refresh button and turns its live switch off (pause).
 */
export const PageBarStub = {
  name: 'PageBar',
  props: ['title', 'stamp', 'autoRefresh', 'refreshInterval', 'refreshing', 'ring', 'bulk'],
  emits: ['refresh', 'update:autoRefresh', 'clear-bulk'],
  template:
    '<div data-test="page-bar"><button type="button" data-test="bar-refresh" @click="$emit(\'refresh\')"></button>' +
    '<button type="button" data-test="bar-auto-off" @click="$emit(\'update:autoRefresh\', false)"></button>' +
    '<slot name="filters" /><slot name="actions" /><slot name="bulk" /></div>'
}
