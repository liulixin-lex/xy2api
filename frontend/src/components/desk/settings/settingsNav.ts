import { computed, inject, onBeforeUnmount, onMounted, provide, ref, shallowRef, triggerRef, type InjectionKey, type Ref } from 'vue'
import { isMotionReduced } from '@/composables/useAppearance'

/**
 * The section directory of a settings-type page (系统设置、备份、插件): every SettingsSection on the page registers
 * here; SettingsDesk lists the ones of the current group in its sticky directory, scrolls to one on click and lights
 * the one being read as the page scrolls.
 *
 * A section's group is the `data-settings-group` of its nearest ancestor (the settings page's tabs), so sections kept
 * alive in a hidden group (v-show) stay registered and come back with it. A page with one group leaves it out.
 */
export interface SettingsNavEntry {
  id: string
  title: () => string
  el: HTMLElement
  group: string | null
  danger: boolean
}

export interface SettingsNav {
  /** The sections of the current group, in page order */
  sections: Readonly<Ref<SettingsNavEntry[]>>
  /** The section being read */
  current: Readonly<Ref<string | null>>
  register: (entry: SettingsNavEntry) => () => void
  scrollTo: (id: string) => void
  /** Called by the desk after the group changed: back to the page top */
  resetScroll: () => void
}

export const SETTINGS_NAV_KEY: InjectionKey<SettingsNav> = Symbol('settings-nav')

/** Space kept between the floating bar's bottom edge and a section reached from the directory */
export const SECTION_GAP = 16

/**
 * Which section is being read: the last one whose top has reached the reading line; the first one before any has;
 * the last one once the page cannot scroll any further (a short last section never reaches the line).
 */
export function pickCurrentSection(tops: number[], line: number, atBottom: boolean): number {
  if (!tops.length) return -1
  if (atBottom) return tops.length - 1
  let index = 0
  for (let i = 0; i < tops.length; i++) {
    if (tops[i] <= line) index = i
    else break
  }
  return index
}

/** The bottom of the floating bars (they stick at the top of the viewport), or the shell's estimate before they mount */
export function barBottom(): number {
  const bars = typeof document === 'undefined' ? null : document.querySelector('.bars')
  const rect = bars?.getBoundingClientRect()
  return rect && rect.height ? Math.max(rect.bottom, 0) : 72
}

function byPageOrder(a: SettingsNavEntry, b: SettingsNavEntry) {
  if (a.el === b.el) return 0
  return a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
}

export function createSettingsNav(group: Ref<string | null>): SettingsNav {
  const entries = shallowRef<SettingsNavEntry[]>([])
  const current = ref<string | null>(null)
  /** While a click's smooth scroll runs, the directory keeps the clicked section lit */
  let lockedTo: string | null = null
  let lockTimer: ReturnType<typeof setTimeout> | undefined
  let frame = 0

  const sections = computed(() =>
    entries.value.filter((entry) => group.value === null || entry.group === null || entry.group === group.value).sort(byPageOrder)
  )

  function measure() {
    frame = 0
    if (lockedTo) return
    const list = sections.value.filter((entry) => entry.el.isConnected && entry.el.getClientRects().length > 0)
    const line = barBottom() + SECTION_GAP + 8
    const doc = document.documentElement
    const atBottom = window.scrollY > 0 && window.innerHeight + window.scrollY >= doc.scrollHeight - 2
    const index = pickCurrentSection(list.map((entry) => entry.el.getBoundingClientRect().top), line, atBottom)
    current.value = index < 0 ? null : list[index].id
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure)
  }

  function unlock() {
    lockedTo = null
    clearTimeout(lockTimer)
    window.removeEventListener('scrollend', unlock)
    schedule()
  }

  function register(entry: SettingsNavEntry) {
    entries.value = [...entries.value, entry]
    schedule()
    return () => {
      entries.value = entries.value.filter((item) => item !== entry)
      triggerRef(entries)
      schedule()
    }
  }

  function scrollTo(id: string) {
    const entry = entries.value.find((item) => item.id === id)
    if (!entry) return
    const top = window.scrollY + entry.el.getBoundingClientRect().top - barBottom() - SECTION_GAP
    const smooth = !isMotionReduced()
    current.value = id
    lockedTo = id
    clearTimeout(lockTimer)
    window.removeEventListener('scrollend', unlock)
    if (smooth) {
      window.addEventListener('scrollend', unlock, { once: true })
      // A scroll that goes nowhere (already there) sends no scrollend
      lockTimer = setTimeout(unlock, 900)
    }
    window.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' })
    if (!smooth) lockTimer = setTimeout(unlock, 60)
    // Keyboard users land on the section's title, without a second scroll
    const heading = entry.el.querySelector<HTMLElement>('[data-settings-heading]')
    heading?.focus({ preventScroll: true })
  }

  function resetScroll() {
    lockedTo = null
    window.scrollTo({ top: 0, behavior: 'auto' })
    schedule()
  }

  onMounted(() => {
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule, { passive: true })
    schedule()
  })
  onBeforeUnmount(() => {
    window.removeEventListener('scroll', schedule)
    window.removeEventListener('resize', schedule)
    window.removeEventListener('scrollend', unlock)
    clearTimeout(lockTimer)
    if (frame) cancelAnimationFrame(frame)
  })

  // A group switch changes the list; the scroll position is reset by the desk
  return { sections, current, register, scrollTo, resetScroll }
}

export function provideSettingsNav(group: Ref<string | null>): SettingsNav {
  const nav = createSettingsNav(group)
  provide(SETTINGS_NAV_KEY, nav)
  return nav
}

export function useSettingsNav(): SettingsNav | null {
  return inject(SETTINGS_NAV_KEY, null)
}
