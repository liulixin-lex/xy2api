import type { InjectionKey } from 'vue'

/**
 * The app's frame (ShellFrame.vue: the sidebar, the floating bars, the backdrop and ⌘K) as seen from inside it. App.vue
 * keeps one frame mounted across the routes marked meta.shell, so moving between them swaps only the page in <main>;
 * a page's own <AppLayout> then renders just the page and tells the frame it has arrived.
 */
export interface ShellFrameContext {
  /** A page has mounted in the frame's <main> */
  pageMounted: () => void
}

export const SHELL_FRAME_KEY: InjectionKey<ShellFrameContext> = Symbol('shell-frame')
