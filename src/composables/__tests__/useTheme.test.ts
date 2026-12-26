import { describe, it, expect, beforeEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { getLocalStorageMock } from '../../__tests__/helpers'

const localStorageMock = getLocalStorageMock()

// Mock matchMedia — no longer required before import (side effects are deferred
// to initTheme()), but still needed when initTheme() is called in tests.
const listeners: Array<() => void> = []
vi.stubGlobal('matchMedia', vi.fn(() => ({
  matches: false,
  addEventListener: vi.fn((_: string, cb: () => void) => listeners.push(cb)),
  removeEventListener: vi.fn(),
})))

vi.mock('../../lib/syncQueue', () => ({
  syncQueue: { enqueue: vi.fn(), enqueueDelete: vi.fn() }
}))

// Module no longer runs side effects at import — safe to import directly.
import { useTheme, initTheme, THEMES, THEME_PREVIEWS, connectThemeStore } from '../useTheme'
import { usePreferencesStore } from '../../stores/preferences'

describe('useTheme', () => {
  let theme: ReturnType<typeof useTheme>

  beforeEach(() => {
    localStorageMock.clear()
    localStorageMock.setItem.mockClear()
    localStorageMock.getItem.mockClear()
    // The progression store (connected via connectProgressionStore) reads from
    // Pinia, so a Pinia instance must be active before useTheme() is called.
    setActivePinia(createPinia())
    // initTheme() is guarded against double-init in production, but tests need
    // fresh state. We call it here so watchers and DOM attributes are set up.
    // The guard is tested separately below.
    initTheme()
    theme = useTheme()
  })

  describe('theme switching', () => {
    it('defaults to eternal theme', () => {
      expect(theme.currentTheme.value).toBe('eternal')
    })

    it('switches theme when currentTheme is updated', async () => {
      theme.currentTheme.value = 'water'
      await nextTick()
      expect(theme.currentTheme.value).toBe('water')
      expect(localStorageMock.setItem).toHaveBeenCalledWith('app-theme', 'water')
    })

    it('exposes all available themes', () => {
      expect(THEMES).toHaveLength(10)
      const ids = THEMES.map(t => t.id)
      expect(ids).toContain('fire')
      expect(ids).toContain('water')
      expect(ids).toContain('luck')
      expect(ids).toContain('air')
      expect(ids).toContain('eternal')
      expect(ids).toContain('amethyst')
      expect(ids).toContain('pearl')
      expect(ids).toContain('midnight')
      expect(ids).toContain('love')
      expect(ids).toContain('earth')
    })

    it('provides theme previews with dark and light variants', () => {
      for (const id of Object.keys(THEME_PREVIEWS)) {
        expect(THEME_PREVIEWS[id]).toHaveProperty('dark')
        expect(THEME_PREVIEWS[id]).toHaveProperty('light')
        expect(THEME_PREVIEWS[id].dark).toHaveProperty('bg')
        expect(THEME_PREVIEWS[id].dark).toHaveProperty('accent')
      }
    })
  })

  describe('color mode toggling', () => {
    it('defaults to dark mode', () => {
      expect(theme.colorMode.value).toBe('dark')
    })

    it('switches to dark mode', () => {
      theme.colorMode.value = 'dark'
      expect(theme.colorMode.value).toBe('dark')
      expect(theme.resolvedMode.value).toBe('dark')
    })

    it('switches to light mode', () => {
      theme.colorMode.value = 'light'
      expect(theme.resolvedMode.value).toBe('light')
    })

    it('resolves auto mode based on system preference', () => {
      // matchMedia mock returns matches: false (light), so auto → light
      theme.colorMode.value = 'auto'
      expect(theme.resolvedMode.value).toBe('light')
    })
  })

  // LIFT-1177: the preferences store is the single source of truth for theme +
  // colorMode. The composable exposes writable computeds bound to it — there is
  // no second module-scope ref that a direct store mutation (cross-tab
  // _reloadFromStorage, Supabase override during init) could leave stale.
  describe('single source of truth (LIFT-1177)', () => {
    it('currentTheme reflects a direct store mutation', () => {
      const prefs = usePreferencesStore()
      prefs.setTheme('water')
      expect(theme.currentTheme.value).toBe('water')
    })

    it('colorMode reflects a direct store mutation', () => {
      const prefs = usePreferencesStore()
      prefs.setColorMode('light')
      expect(theme.colorMode.value).toBe('light')
      expect(theme.resolvedMode.value).toBe('light')
    })

    it('writing currentTheme flows through to the store', () => {
      const prefs = usePreferencesStore()
      theme.currentTheme.value = 'fire'
      expect(prefs.theme).toBe('fire')
    })

    it('writing colorMode flows through to the store', () => {
      const prefs = usePreferencesStore()
      theme.colorMode.value = 'auto'
      expect(prefs.colorMode).toBe('auto')
    })
  })

  // LIFT-1494: these accessors used to re-narrow a bare-`string` store field
  // with `as ColorMode` / `as ThemeId`, so a corrupt or future-version stored
  // value reached `applyTheme`/`applyMode` and landed on `data-theme` with no
  // matching palette. The store now carries the unions, so the accessors can
  // only ever hand out something the app can render.
  describe('corrupt stored appearance settings (LIFT-1494)', () => {
    it('reports a renderable theme, mode and resolved mode', () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        theme: 'future-theme', colorMode: 'sepia',
      }))
      setActivePinia(createPinia())
      const corrupt = useTheme()
      expect(THEMES.some(t => t.id === corrupt.currentTheme.value)).toBe(true)
      expect(['light', 'dark', 'auto']).toContain(corrupt.colorMode.value)
      // resolvedMode selects the light/dark half of every theme palette.
      expect(['light', 'dark']).toContain(corrupt.resolvedMode.value)
      expect(THEME_PREVIEWS[corrupt.currentTheme.value]).toBeDefined()
    })

    it('migrates a legacy theme id rather than handing it to the DOM', () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({ theme: 'graphite' }))
      setActivePinia(createPinia())
      expect(useTheme().currentTheme.value).toBe('amethyst')
    })
  })

  // connectThemeStore() makes the DOM a pure function of the store: any store
  // change (from any code path) is applied. The old one-shot ref bridge dropped
  // these, so cross-tab / Supabase updates silently diverged from the DOM.
  describe('connectThemeStore drives the DOM from the store', () => {
    it('applies later store mutations to the DOM', async () => {
      const prefs = usePreferencesStore()
      connectThemeStore()
      // Simulate a cross-tab _reloadFromStorage / Supabase override arriving
      // after the initial paint.
      prefs.setTheme('luck')
      prefs.setColorMode('light')
      await nextTick()
      expect(document.documentElement.getAttribute('data-theme')).toBe('luck')
      expect(document.documentElement.getAttribute('data-mode')).toBe('light')
    })
  })

  describe('glass (always on as of 2026 refresh)', () => {
    it('forces data-glass="on" on initTheme() and does not expose a toggle', () => {
      // Assert the durable, order-independent contract rather than a mock
      // call count: initTheme() drops the legacy `app-glass` key and forces
      // glass on. (The removeItem call fires once per module because initTheme
      // is double-init-guarded, so asserting the call count leaked across
      // tests — the isolation-safe check is the resulting DOM + storage state.)
      expect(document.documentElement.getAttribute('data-glass')).toBe('on')
      expect(localStorageMock.getItem('app-glass')).toBeNull()
      // The composable should no longer expose glassEnabled.
      expect((theme as unknown as Record<string, unknown>).glassEnabled).toBeUndefined()
    })
  })

  // Weight-unit conversion and rest-timer persistence are no longer reachable
  // through useTheme (LIFT-881 removed the re-exports); they are covered by
  // useWeightUnit.test.ts and useRestTimer.test.ts respectively.
  describe('does not re-export focused composables (LIFT-881)', () => {
    it('no longer exposes weight-unit or rest-timer state', () => {
      const surface = theme as unknown as Record<string, unknown>
      expect(surface.weightUnit).toBeUndefined()
      expect(surface.displayWeight).toBeUndefined()
      expect(surface.toLbs).toBeUndefined()
      expect(surface.restTimerEnabled).toBeUndefined()
      expect(surface.restTimerAutoStart).toBeUndefined()
      expect(surface.setRestTimerEnabled).toBeUndefined()
    })
  })
})
