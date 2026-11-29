import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MOTION_GLASS_STORAGE_KEY,
  THEME_STORAGE_KEY,
  __resetAppearanceForTests,
  initAppearance,
  isMotionReduced,
  readMotionGlassPreference,
  readThemePreference,
  useAppearance
} from '../useAppearance'

const DARK = '(prefers-color-scheme: dark)'
const MOTION = '(prefers-reduced-motion: reduce)'
const TRANSPARENCY = '(prefers-reduced-transparency: reduce)'

type Listener = (e: MediaQueryListEvent) => void

/** A controllable window.matchMedia: `system` sets what each query matches, `change` fires the OS switching. */
function installMedia(system: Partial<Record<string, boolean>> = {}, { legacyOnly = false } = {}) {
  const lists = new Map<string, { matches: boolean; listeners: Set<Listener> }>()
  const matchMedia = vi.fn((q: string) => {
    let entry = lists.get(q)
    if (!entry) {
      entry = { matches: !!system[q], listeners: new Set() }
      lists.set(q, entry)
    }
    const e = entry
    return {
      get matches() {
        return e.matches
      },
      media: q,
      onchange: null,
      addEventListener: legacyOnly ? undefined : (_: string, fn: Listener) => e.listeners.add(fn),
      removeEventListener: legacyOnly ? undefined : (_: string, fn: Listener) => e.listeners.delete(fn),
      addListener: (fn: Listener) => e.listeners.add(fn),
      removeListener: (fn: Listener) => e.listeners.delete(fn),
      dispatchEvent: () => true
    } as unknown as MediaQueryList
  })
  window.matchMedia = matchMedia
  return {
    matchMedia,
    listenerCount: (q: string) => lists.get(q)?.listeners.size ?? 0,
    change(q: string, matches: boolean) {
      const e = lists.get(q)
      if (!e) throw new Error(`no list for ${q}`)
      e.matches = matches
      e.listeners.forEach((fn) => fn({ matches, media: q } as MediaQueryListEvent))
    }
  }
}

const html = () => document.documentElement
const originalMatchMedia = window.matchMedia

function resetHtml() {
  html().className = ''
  delete html().dataset.theme
  delete html().dataset.motion
  delete html().dataset.transparency
}

beforeEach(() => {
  localStorage.clear()
  __resetAppearanceForTests()
  resetHtml()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  window.matchMedia = originalMatchMedia
  localStorage.clear()
  resetHtml()
})

describe('useAppearance · theme', () => {
  it('follows a light system by default and writes the light state onto <html>', () => {
    installMedia()
    const a = useAppearance()
    expect(a.theme.value).toBe('system')
    expect(a.isDark.value).toBe(false)
    expect(html().classList.contains('dark')).toBe(false)
    expect(html().dataset.theme).toBe('light')
  })

  it('follows a dark system when nothing is stored', () => {
    installMedia({ [DARK]: true })
    const a = useAppearance()
    expect(a.isDark.value).toBe(true)
    expect(html().classList.contains('dark')).toBe(true)
    expect(html().dataset.theme).toBe('dark')
  })

  it('a stored choice wins over the system', () => {
    installMedia({ [DARK]: true })
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    const a = useAppearance()
    expect(a.theme.value).toBe('light')
    expect(html().classList.contains('dark')).toBe(false)
    expect(html().dataset.theme).toBe('light')
  })

  it('reads anything but light/dark as system', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'sepia')
    expect(readThemePreference()).toBe('system')
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    expect(readThemePreference()).toBe('dark')
  })

  it('setTheme persists explicit choices and forgets the key for system', () => {
    installMedia()
    const a = useAppearance()
    a.setTheme('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(html().classList.contains('dark')).toBe(true)
    expect(html().dataset.theme).toBe('dark')

    a.setTheme('system')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
    expect(html().dataset.theme).toBe('light')
  })

  it('toggleTheme flips the effective theme into an explicit choice', () => {
    installMedia({ [DARK]: true })
    const a = useAppearance()
    a.toggleTheme()
    expect(a.theme.value).toBe('light')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    a.toggleTheme()
    expect(a.theme.value).toBe('dark')
  })

  it('tracks the OS switching while on system, and ignores it after an explicit choice', () => {
    const media = installMedia()
    const a = useAppearance()
    media.change(DARK, true)
    expect(html().dataset.theme).toBe('dark')
    expect(html().classList.contains('dark')).toBe(true)

    a.setTheme('light')
    media.change(DARK, false)
    media.change(DARK, true)
    expect(html().dataset.theme).toBe('light')
  })

  it('cross-fades colours for 300ms only when the effective theme changes and motion is on', () => {
    vi.useFakeTimers()
    installMedia({ [DARK]: true })
    const a = useAppearance()

    // system (dark) -> dark: same look, no fade
    a.setTheme('dark')
    expect(html().classList.contains('theme-anim')).toBe(false)

    a.setTheme('light')
    expect(html().classList.contains('theme-anim')).toBe(true)
    vi.advanceTimersByTime(299)
    expect(html().classList.contains('theme-anim')).toBe(true)
    vi.advanceTimersByTime(1)
    expect(html().classList.contains('theme-anim')).toBe(false)

    a.setMotionGlass('reduce')
    a.setTheme('dark')
    expect(html().classList.contains('theme-anim')).toBe(false)
  })

  it('keeps working when storage throws (private mode)', () => {
    installMedia()
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const a = useAppearance()
    expect(a.theme.value).toBe('system')
    expect(() => a.setTheme('dark')).not.toThrow()
    expect(html().dataset.theme).toBe('dark')
    expect(get).toHaveBeenCalled()
    expect(set).toHaveBeenCalled()
  })
})

describe('useAppearance · motion and glass', () => {
  it('defaults to full motion and full transparency', () => {
    installMedia()
    const a = useAppearance()
    expect(a.motionGlass.value).toBe('system')
    expect(html().dataset.motion).toBe('full')
    expect(html().dataset.transparency).toBe('full')
  })

  it('system follows prefers-reduced-motion and prefers-reduced-transparency', () => {
    installMedia({ [MOTION]: true, [TRANSPARENCY]: true })
    const a = useAppearance()
    expect(a.motionReduced.value).toBe(true)
    expect(a.transparencyReduced.value).toBe(true)
    expect(a.systemReducedMotion.value).toBe(true)
    expect(html().dataset.motion).toBe('reduce')
    expect(html().dataset.transparency).toBe('reduce')
  })

  it('reacts to the OS changing either preference later', () => {
    const media = installMedia()
    useAppearance()
    media.change(MOTION, true)
    expect(html().dataset.motion).toBe('reduce')
    media.change(TRANSPARENCY, true)
    expect(html().dataset.transparency).toBe('reduce')
    media.change(MOTION, false)
    expect(html().dataset.motion).toBe('full')
  })

  it("'on' forces full motion and glass even when the OS asks to reduce both", () => {
    installMedia({ [MOTION]: true, [TRANSPARENCY]: true })
    const a = useAppearance()
    a.setMotionGlass('on')
    expect(html().dataset.motion).toBe('full')
    expect(html().dataset.transparency).toBe('full')
    expect(localStorage.getItem(MOTION_GLASS_STORAGE_KEY)).toBe('on')
  })

  it("'reduce' turns motion off and leaves glass to the system", () => {
    const media = installMedia()
    const a = useAppearance()
    a.setMotionGlass('reduce')
    expect(html().dataset.motion).toBe('reduce')
    expect(html().dataset.transparency).toBe('full')
    media.change(TRANSPARENCY, true)
    expect(html().dataset.transparency).toBe('reduce')
  })

  it("'system' forgets the stored key", () => {
    installMedia()
    const a = useAppearance()
    a.setMotionGlass('reduce')
    expect(localStorage.getItem(MOTION_GLASS_STORAGE_KEY)).toBe('reduce')
    a.setMotionGlass('system')
    expect(localStorage.getItem(MOTION_GLASS_STORAGE_KEY)).toBeNull()
    expect(html().dataset.motion).toBe('full')
  })

  it('restores a stored choice on start-up', () => {
    installMedia({ [MOTION]: true })
    localStorage.setItem(MOTION_GLASS_STORAGE_KEY, 'on')
    const a = useAppearance()
    expect(a.motionGlass.value).toBe('on')
    expect(html().dataset.motion).toBe('full')
  })

  it('carries the legacy motion_preference=reduced over, and drops it once a new choice is made', () => {
    installMedia()
    localStorage.setItem('motion_preference', 'reduced')
    expect(readMotionGlassPreference()).toBe('reduce')
    const a = useAppearance()
    expect(a.motionGlass.value).toBe('reduce')
    expect(html().dataset.motion).toBe('reduce')

    a.setMotionGlass('system')
    expect(localStorage.getItem('motion_preference')).toBeNull()
  })

  it('the new key wins over the legacy one; other legacy values mean system', () => {
    localStorage.setItem('motion_preference', 'reduced')
    localStorage.setItem(MOTION_GLASS_STORAGE_KEY, 'on')
    expect(readMotionGlassPreference()).toBe('on')
    localStorage.removeItem(MOTION_GLASS_STORAGE_KEY)
    localStorage.setItem('motion_preference', 'full')
    expect(readMotionGlassPreference()).toBe('system')
  })
})

describe('useAppearance · start-up', () => {
  it('initialises once: storage and media queries are read and listened to a single time', () => {
    const media = installMedia()
    useAppearance()
    useAppearance()
    initAppearance()
    expect(media.matchMedia).toHaveBeenCalledTimes(3)
    expect(media.listenerCount(DARK)).toBe(1)

    // a later storage change is not re-read until the state is reset
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    expect(useAppearance().theme.value).toBe('system')
    __resetAppearanceForTests()
    expect(useAppearance().theme.value).toBe('dark')
  })

  it('falls back to the legacy addListener API', () => {
    const media = installMedia({}, { legacyOnly: true })
    useAppearance()
    media.change(DARK, true)
    expect(html().dataset.theme).toBe('dark')
  })

  it('works without matchMedia at all', () => {
    // @ts-expect-error simulate an environment without matchMedia
    window.matchMedia = undefined
    const a = useAppearance()
    expect(a.isDark.value).toBe(false)
    expect(html().dataset.motion).toBe('full')
  })
})

describe('isMotionReduced', () => {
  it('reads <html data-motion> when present', () => {
    html().dataset.motion = 'reduce'
    expect(isMotionReduced()).toBe(true)
    html().dataset.motion = 'full'
    expect(isMotionReduced()).toBe(false)
  })

  it('falls back to the module state before anything was applied', () => {
    installMedia()
    useAppearance().setMotionGlass('reduce')
    delete html().dataset.motion
    expect(isMotionReduced()).toBe(true)
  })
})
