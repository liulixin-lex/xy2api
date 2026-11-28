import { computed, readonly, ref } from 'vue'

/**
 * Appearance preferences: the theme and how much motion and glass the interface uses.
 *
 * - theme: light, dark, or the system's (the default). <html> gets the .dark class (Tailwind's dark: variant) and
 *   data-theme="light|dark" (the redesign's tokens, theme/).
 * - motion and glass: by default the system decides (prefers-reduced-motion for motion, prefers-reduced-transparency
 *   for glass). "Always on" keeps both on whatever the system says; "reduce motion" turns motion off and leaves glass to
 *   the system. <html> gets data-motion="full|reduce" and data-transparency="full|reduce".
 *
 * Both are stored in localStorage and applied before the app mounts (index.html applies them for the first frame).
 */
export type ThemePreference = 'light' | 'dark' | 'system'
export type MotionGlassPreference = 'system' | 'on' | 'reduce'

export const THEME_STORAGE_KEY = 'theme'
export const MOTION_GLASS_STORAGE_KEY = 'appearance_motion_glass'
/** The earlier "reduce motion" switch, read once so its choice carries over. */
const LEGACY_MOTION_KEY = 'motion_preference'

const DARK_QUERY = '(prefers-color-scheme: dark)'
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'
const REDUCED_TRANSPARENCY_QUERY = '(prefers-reduced-transparency: reduce)'
/** How long the colour cross-fade runs after a theme switch (matches --theme-dur). */
const THEME_FADE_MS = 300

const theme = ref<ThemePreference>('system')
const motionGlass = ref<MotionGlassPreference>('system')
const systemDark = ref(false)
const systemReducedMotion = ref(false)
const systemReducedTransparency = ref(false)
let initialized = false
let fadeTimer: ReturnType<typeof setTimeout> | undefined

const isDark = computed(() => (theme.value === 'system' ? systemDark.value : theme.value === 'dark'))
const motionReduced = computed(() =>
  motionGlass.value === 'on' ? false : motionGlass.value === 'reduce' ? true : systemReducedMotion.value
)
const transparencyReduced = computed(() => (motionGlass.value === 'on' ? false : systemReducedTransparency.value))

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Private mode and the like: the choice holds for this visit only.
  }
}

export function readThemePreference(): ThemePreference {
  const v = read(THEME_STORAGE_KEY)
  return v === 'light' || v === 'dark' ? v : 'system'
}

export function readMotionGlassPreference(): MotionGlassPreference {
  const v = read(MOTION_GLASS_STORAGE_KEY)
  if (v === 'on' || v === 'reduce') return v
  return read(LEGACY_MOTION_KEY) === 'reduced' ? 'reduce' : 'system'
}

function query(q: string): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(q) : null
}

function listen(mql: MediaQueryList | null, fn: (matches: boolean) => void) {
  if (!mql) return
  const handler = (e: MediaQueryListEvent) => fn(e.matches)
  if (typeof mql.addEventListener === 'function') mql.addEventListener('change', handler)
  else mql.addListener?.(handler)
}

/** Writes the effective state onto <html>. */
export function applyAppearance() {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.classList.toggle('dark', isDark.value)
  root.dataset.theme = isDark.value ? 'dark' : 'light'
  root.dataset.motion = motionReduced.value ? 'reduce' : 'full'
  root.dataset.transparency = transparencyReduced.value ? 'reduce' : 'full'
}

/** A user-made theme switch cross-fades colours (only then, and only with motion on). */
function fadeTheme() {
  if (typeof document === 'undefined' || motionReduced.value) return
  const root = document.documentElement
  root.classList.add('theme-anim')
  clearTimeout(fadeTimer)
  fadeTimer = setTimeout(() => root.classList.remove('theme-anim'), THEME_FADE_MS)
}

/** Call once before the app mounts. */
export function initAppearance() {
  if (initialized || typeof window === 'undefined') return
  initialized = true
  theme.value = readThemePreference()
  motionGlass.value = readMotionGlassPreference()
  const dark = query(DARK_QUERY)
  const motion = query(REDUCED_MOTION_QUERY)
  const transparency = query(REDUCED_TRANSPARENCY_QUERY)
  systemDark.value = !!dark?.matches
  systemReducedMotion.value = !!motion?.matches
  systemReducedTransparency.value = !!transparency?.matches
  listen(dark, (m) => {
    systemDark.value = m
    applyAppearance()
  })
  listen(motion, (m) => {
    systemReducedMotion.value = m
    applyAppearance()
  })
  listen(transparency, (m) => {
    systemReducedTransparency.value = m
    applyAppearance()
  })
  applyAppearance()
}

export function setThemePreference(value: ThemePreference) {
  if (theme.value === value) return
  const wasDark = isDark.value
  theme.value = value
  write(THEME_STORAGE_KEY, value === 'system' ? null : value)
  if (wasDark !== isDark.value) fadeTheme()
  applyAppearance()
}

export function setMotionGlassPreference(value: MotionGlassPreference) {
  motionGlass.value = value
  write(MOTION_GLASS_STORAGE_KEY, value === 'system' ? null : value)
  write(LEGACY_MOTION_KEY, null)
  applyAppearance()
}

/** Non-reactive read for one-off JS animations (WAAPI, number rolls) before they start. */
export function isMotionReduced(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.motion) {
    return document.documentElement.dataset.motion === 'reduce'
  }
  return motionReduced.value
}

export function useAppearance() {
  initAppearance()
  return {
    theme: readonly(theme),
    motionGlass: readonly(motionGlass),
    isDark,
    motionReduced,
    transparencyReduced,
    systemReducedMotion: readonly(systemReducedMotion),
    setTheme: setThemePreference,
    setMotionGlass: setMotionGlassPreference,
    /** Flips between light and dark (leaving "system" for an explicit choice). */
    toggleTheme: () => setThemePreference(isDark.value ? 'light' : 'dark')
  }
}

/** Test hook: forget the module state so each test starts from storage and media queries again. */
export function __resetAppearanceForTests() {
  initialized = false
  theme.value = 'system'
  motionGlass.value = 'system'
  systemDark.value = false
  systemReducedMotion.value = false
  systemReducedTransparency.value = false
}
