import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { usePreferencesStore, _migrateWeightGoal } from '../preferences'
import { useWorkoutStore } from '../workout'
import { platesToWeight } from '../../lib/plateCalculator'
import { getLocalStorageMock } from '../../__tests__/helpers'

vi.mock('../../lib/durableStorage', () => ({
  backupToIDB: vi.fn(),
}))

const localStorageMock = getLocalStorageMock()

describe('usePreferencesStore', () => {
  let store: ReturnType<typeof usePreferencesStore>

  beforeEach(() => {
    localStorageMock.clear()
    setActivePinia(createPinia())
    store = usePreferencesStore()
  })

  describe('default values', () => {
    it('has all features enabled by default', () => {
      expect(store.features.workouts).toBe(true)
      expect(store.features.calendar).toBe(true)
      expect(store.features.weight).toBe(true)
    })

    it('reports correct enabledCount', () => {
      expect(store.enabledCount).toBe(3)
    })
  })

  // LIFT-1177: appearance/behavior settings are hydrated in the STATE FACTORY
  // (like bodyweight/workout) so the store holds the user's real values the
  // instant it is first touched — before init() resolves and even for a
  // local-only guest who never calls init(). This is what lets useTheme /
  // useWeightUnit / useRestTimer read the store as the single source of truth.
  describe('instantiation-time hydration (LIFT-1177)', () => {
    it('hydrates synced settings from the blob without calling init()', () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        theme: 'water', colorMode: 'light', weightUnit: 'kg',
        restTimerEnabled: false, restTimerAutoStart: false,
      }))
      setActivePinia(createPinia())
      const guestStore = usePreferencesStore()
      // No init() — the guest path never runs it.
      expect(guestStore.theme).toBe('water')
      expect(guestStore.colorMode).toBe('light')
      expect(guestStore.weightUnit).toBe('kg')
      expect(guestStore.restTimerEnabled).toBe(false)
      expect(guestStore.restTimerAutoStart).toBe(false)
    })

    it('falls back to legacy standalone keys when the blob lacks them', () => {
      localStorageMock.setItem('app-theme', 'fire')
      localStorageMock.setItem('weight-unit', 'kg')
      localStorageMock.setItem('rest-timer', 'off')
      setActivePinia(createPinia())
      const guestStore = usePreferencesStore()
      expect(guestStore.theme).toBe('fire')
      expect(guestStore.weightUnit).toBe('kg')
      expect(guestStore.restTimerEnabled).toBe(false)
    })

    it('degrades to defaults on a corrupt blob without throwing', () => {
      localStorageMock.setItem('user-preferences', 'not-valid-json')
      setActivePinia(createPinia())
      const guestStore = usePreferencesStore()
      expect(guestStore.theme).toBe('eternal')
      expect(guestStore.weightUnit).toBe('lbs')
    })
  })

  /**
   * LIFT-1493 — `features`, `experience` and `filters` used to be spread onto
   * state raw, so a blob whose TYPES were wrong hydrated unchecked. The blob is
   * valid JSON in every case below; only its field types are corrupt, which is
   * exactly what the top-level `isPlainObject` guard on the read cannot see.
   *
   * Both hydration paths are covered: they were separate copies of the same
   * field list (`loadLocalSettings` in the state factory, and
   * `_applyPreferences` for the cross-tab reload / init / remote adoption), so
   * fixing one and not the other left the defect on whichever path the test
   * didn't take. LIFT-1495 put both behind `parsePreferencesPayload`;
   * `preferencesPayloadParser.test.ts` holds every field to that.
   */
  describe('corrupt-blob field types (LIFT-1493)', () => {
    const CORRUPT_BLOB = JSON.stringify({
      features: 'abc',
      experience: { prCelebrations: 'false', haptics: 'false' },
      filters: { warmupThreshold: '0.75' },
    })

    it('hydrates defaults, not character-index keys, from a string features field', () => {
      localStorageMock.setItem('user-preferences', CORRUPT_BLOB)
      setActivePinia(createPinia())
      const corrupted = usePreferencesStore()
      expect(corrupted.features).toEqual({ workouts: true, calendar: true, weight: true })
      // The consequence that made this more than a typing nit: enabledCount is
      // Object.values(features).filter(Boolean).length, and toggleFeature uses
      // it as the "you can't disable your last tab" floor. Spread, 'abc' added
      // three truthy keys, so all three real tabs could be switched off and
      // App.vue's visibleTabs would render an empty tab bar.
      expect(corrupted.enabledCount).toBe(3)
      corrupted.toggleFeature('calendar')
      corrupted.toggleFeature('weight')
      corrupted.toggleFeature('workouts')
      expect(corrupted.features.workouts).toBe(true)
      expect(corrupted.enabledCount).toBe(1)
    })

    it('reads a stringified experience opt-out as the default instead of truthy', () => {
      localStorageMock.setItem('user-preferences', CORRUPT_BLOB)
      setActivePinia(createPinia())
      const corrupted = usePreferencesStore()
      expect(corrupted.experience.prCelebrations).toBe(true)
      expect(corrupted.experience.haptics).toBe(true)
      expect(typeof corrupted.experience.prCelebrations).toBe('boolean')
    })

    it('keeps warmupThreshold a finite number so the ratio comparison still fires', () => {
      localStorageMock.setItem('user-preferences', CORRUPT_BLOB)
      setActivePinia(createPinia())
      const corrupted = usePreferencesStore()
      expect(corrupted.filters.warmupThreshold).toBe(0.75)
      expect(Number.isFinite(corrupted.filters.warmupThreshold)).toBe(true)
      // Settings renders Math.round(t * 100) — "NaN%" is what a string produced.
      expect(Math.round(corrupted.filters.warmupThreshold * 100)).toBe(75)
    })

    it('does not launder the corruption back into the persisted blob', () => {
      // The blob is last-write-wins with no reconciliation pass, so anything
      // that reaches state is written straight back out by _persist.
      localStorageMock.setItem('user-preferences', CORRUPT_BLOB)
      setActivePinia(createPinia())
      const corrupted = usePreferencesStore()
      corrupted.setTheme('fire')
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.features).toEqual({ workouts: true, calendar: true, weight: true })
      expect(stored.experience).toEqual({
        prCelebrations: true, haptics: true, sounds: true, screenWakeLock: true, restTimerNotification: true,
      })
      expect(stored.filters).toEqual({ warmupThreshold: 0.75 })
    })

    it('_applyPreferences guards the same three fields as the state factory', () => {
      store.setWarmupThreshold(0.6)
      store.setExperienceFlag('haptics', false)
      store._applyPreferences(JSON.parse(CORRUPT_BLOB))
      expect(store.features).toEqual({ workouts: true, calendar: true, weight: true })
      expect(store.experience).toEqual({
        prCelebrations: true, haptics: true, sounds: true, screenWakeLock: true, restTimerNotification: true,
      })
      expect(store.filters).toEqual({ warmupThreshold: 0.75 })
    })

    it('still accepts a well-formed partial blob through both paths', () => {
      // The guards rebuild from defaults, so prove they don't flatten a real
      // user's settings on the way through.
      const good = JSON.stringify({
        features: { workouts: true, calendar: false, weight: true },
        experience: { prCelebrations: false, haptics: false, sounds: false, screenWakeLock: true, restTimerNotification: false },
        filters: { warmupThreshold: 0.85 },
      })
      localStorageMock.setItem('user-preferences', good)
      setActivePinia(createPinia())
      const hydrated = usePreferencesStore()
      expect(hydrated.features.calendar).toBe(false)
      expect(hydrated.experience.prCelebrations).toBe(false)
      expect(hydrated.experience.restTimerNotification).toBe(false)
      expect(hydrated.filters.warmupThreshold).toBe(0.85)

      hydrated._applyPreferences(JSON.parse(good))
      expect(hydrated.features.calendar).toBe(false)
      expect(hydrated.experience.haptics).toBe(false)
      expect(hydrated.filters.warmupThreshold).toBe(0.85)
    })
  })

  describe('toggleFeature', () => {
    it('disables a feature when toggled off', () => {
      store.toggleFeature('calendar')
      expect(store.features.calendar).toBe(false)
      expect(store.enabledCount).toBe(2)
    })

    it('re-enables a feature when toggled on', () => {
      store.toggleFeature('calendar')
      store.toggleFeature('calendar')
      expect(store.features.calendar).toBe(true)
    })

    it('prevents disabling the last enabled feature', () => {
      store.toggleFeature('calendar')
      store.toggleFeature('weight')
      // Now only workouts is enabled — toggling it should be blocked
      store.toggleFeature('workouts')
      expect(store.features.workouts).toBe(true)
      expect(store.enabledCount).toBe(1)
    })
  })

  describe('toggleFeature edge cases', () => {
    it('toggling multiple features tracks enabledCount correctly', () => {
      expect(store.enabledCount).toBe(3)
      store.toggleFeature('calendar')
      expect(store.enabledCount).toBe(2)
      store.toggleFeature('weight')
      expect(store.enabledCount).toBe(1)
      // Can't disable the last one
      store.toggleFeature('workouts')
      expect(store.enabledCount).toBe(1)
    })
  })

  describe('persistence', () => {
    it('persists feature state to localStorage', () => {
      store.toggleFeature('calendar')
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.features.calendar).toBe(false)
    })

    it('backs up to IndexedDB on persist', async () => {
      const { backupToIDB } = await import('../../lib/durableStorage')
      vi.mocked(backupToIDB).mockClear()

      store.toggleFeature('calendar')

      expect(backupToIDB).toHaveBeenCalledWith(
        'user-preferences',
        expect.stringContaining('"calendar":false'),
      )
    })

    it('loads persisted state from localStorage on init', async () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: false, weight: true }
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.features.calendar).toBe(false)
      expect(freshStore.features.workouts).toBe(true)
    })

    it('handles corrupt localStorage gracefully on init', async () => {
      localStorageMock.setItem('user-preferences', 'not-valid-json')

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      // Should fall back to defaults
      expect(freshStore.features.workouts).toBe(true)
      expect(freshStore.features.calendar).toBe(true)
      expect(freshStore.features.weight).toBe(true)
    })

    it('merges persisted state with defaults for missing keys', async () => {
      // Simulate old localStorage with fewer features
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: false }
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.features.workouts).toBe(false)
      // Missing keys should get defaults
      expect(freshStore.features.calendar).toBe(true)
      expect(freshStore.features.weight).toBe(true)
    })

    it('init sets userId', async () => {
      await store.init('user-123')
      expect(store._userId).toBe('user-123')
    })
  })

  describe('weight goal', () => {
    it('defaults to lose direction with no targets', () => {
      expect(store.weightGoal.direction).toBe('lose')
      expect(store.weightGoal.loseTarget).toBeNull()
      expect(store.weightGoal.gainTarget).toBeNull()
      expect(store.weightGoal.maintainMin).toBeNull()
      expect(store.weightGoal.maintainMax).toBeNull()
    })

    it('each direction remembers its own target', () => {
      store.setTargetForDirection(150) // lose target
      store.setWeightGoalDirection('gain')
      store.setTargetForDirection(200) // gain target

      expect(store.weightGoal.loseTarget).toBe(150)
      expect(store.weightGoal.gainTarget).toBe(200)
    })

    it('currentTarget getter returns active direction target', () => {
      store.setTargetForDirection(150) // lose
      expect(store.currentTarget).toBe(150)

      store.setWeightGoalDirection('gain')
      expect(store.currentTarget).toBeNull()

      store.setTargetForDirection(200) // gain
      expect(store.currentTarget).toBe(200)

      store.setWeightGoalDirection('lose')
      expect(store.currentTarget).toBe(150)

      store.setWeightGoalDirection('maintain')
      expect(store.currentTarget).toBeNull()
    })

    it('preserves all values when switching direction', () => {
      store.setTargetForDirection(150) // lose
      store.setWeightGoalDirection('gain')
      store.setTargetForDirection(200)
      store.setWeightGoalDirection('maintain')
      store.setMaintainRange(160, 180)

      // Switch around and verify nothing is lost
      store.setWeightGoalDirection('lose')
      expect(store.weightGoal.loseTarget).toBe(150)
      expect(store.weightGoal.gainTarget).toBe(200)
      expect(store.weightGoal.maintainMin).toBe(160)
      expect(store.weightGoal.maintainMax).toBe(180)
    })

    it('clearAllGoalValues clears everything', () => {
      store.setTargetForDirection(150)
      store.setWeightGoalDirection('gain')
      store.setTargetForDirection(200)
      store.setWeightGoalDirection('maintain')
      store.setMaintainRange(160, 180)

      store.clearAllGoalValues()
      expect(store.weightGoal.loseTarget).toBeNull()
      expect(store.weightGoal.gainTarget).toBeNull()
      expect(store.weightGoal.maintainMin).toBeNull()
      expect(store.weightGoal.maintainMax).toBeNull()
    })

    it('hasAnyGoalValue detects any set value', () => {
      expect(store.hasAnyGoalValue).toBe(false)
      store.setTargetForDirection(150)
      expect(store.hasAnyGoalValue).toBe(true)
    })

    it('sets maintain range with both bounds', () => {
      store.setWeightGoalDirection('maintain')
      store.setMaintainRange(150, 175)
      expect(store.weightGoal.maintainMin).toBe(150)
      expect(store.weightGoal.maintainMax).toBe(175)
    })

    it('sets maintain range with min only', () => {
      store.setWeightGoalDirection('maintain')
      store.setMaintainRange(150, null)
      expect(store.weightGoal.maintainMin).toBe(150)
      expect(store.weightGoal.maintainMax).toBeNull()
    })

    it('sets maintain range with max only', () => {
      store.setWeightGoalDirection('maintain')
      store.setMaintainRange(null, 175)
      expect(store.weightGoal.maintainMin).toBeNull()
      expect(store.weightGoal.maintainMax).toBe(175)
    })

    it('persists weight goal to localStorage', () => {
      store.setWeightGoalDirection('gain')
      store.setTargetForDirection(200)
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.weightGoal.direction).toBe('gain')
      expect(stored.weightGoal.gainTarget).toBe(200)
    })

    it('migrates old string weightGoal format on init', async () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        weightGoal: 'gain',
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.weightGoal.direction).toBe('gain')
    })

    it('migrates v2 targetWeight to direction-specific field', async () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        weightGoal: { direction: 'lose', targetWeight: 165, maintainMin: null, maintainMax: null },
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.weightGoal.loseTarget).toBe(165)
      expect(freshStore.weightGoal.gainTarget).toBeNull()
    })

    it('loads full weight goal config on init', async () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        weightGoal: { direction: 'maintain', loseTarget: 150, gainTarget: 200, maintainMin: 160, maintainMax: 180 },
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.weightGoal.direction).toBe('maintain')
      expect(freshStore.weightGoal.loseTarget).toBe(150)
      expect(freshStore.weightGoal.gainTarget).toBe(200)
      expect(freshStore.weightGoal.maintainMin).toBe(160)
      expect(freshStore.weightGoal.maintainMax).toBe(180)
    })
  })

  describe('experience flags', () => {
    it('defaults prCelebrations and haptics to enabled', () => {
      expect(store.experience.prCelebrations).toBe(true)
      expect(store.experience.haptics).toBe(true)
    })

    it('setExperienceFlag updates state and persists', () => {
      store.setExperienceFlag('prCelebrations', false)
      expect(store.experience.prCelebrations).toBe(false)

      const stored = JSON.parse(localStorageMock.getItem('user-preferences') as string)
      expect(stored.experience.prCelebrations).toBe(false)
      expect(stored.experience.haptics).toBe(true)
    })

    it('init() rehydrates experience flags from localStorage', async () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        experience: { prCelebrations: false, haptics: false },
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.experience.prCelebrations).toBe(false)
      expect(freshStore.experience.haptics).toBe(false)
    })

    it('init() backfills missing experience keys with defaults', async () => {
      // Older clients may have persisted prefs without experience — make sure
      // init() merges defaults rather than leaving the field undefined.
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.experience.prCelebrations).toBe(true)
      expect(freshStore.experience.haptics).toBe(true)
    })
  })

  describe('_migrateWeightGoal runtime validation', () => {
    it('migrates valid v1 string direction', () => {
      expect(_migrateWeightGoal('gain')).toEqual({
        direction: 'gain',
        loseTarget: null,
        gainTarget: null,
        maintainMin: null,
        maintainMax: null,
      })
    })

    it('returns default for unrecognized v1 string', () => {
      const result = _migrateWeightGoal('bulking')
      expect(result.direction).toBe('lose') // default
    })

    it('returns default for null input', () => {
      const result = _migrateWeightGoal(null)
      expect(result.direction).toBe('lose')
      expect(result.loseTarget).toBeNull()
    })

    it('returns default for undefined input', () => {
      const result = _migrateWeightGoal(undefined)
      expect(result.direction).toBe('lose')
    })

    it('returns default for numeric input', () => {
      const result = _migrateWeightGoal(42)
      expect(result.direction).toBe('lose')
    })

    it('returns default for boolean input', () => {
      const result = _migrateWeightGoal(true)
      expect(result.direction).toBe('lose')
    })

    it('returns default for array input', () => {
      const result = _migrateWeightGoal([1, 2, 3])
      expect(result.direction).toBe('lose')
    })

    it('migrates valid v3 object with all fields', () => {
      const result = _migrateWeightGoal({
        direction: 'maintain',
        loseTarget: 150,
        gainTarget: 200,
        maintainMin: 160,
        maintainMax: 180,
      })
      expect(result).toEqual({
        direction: 'maintain',
        loseTarget: 150,
        gainTarget: 200,
        maintainMin: 160,
        maintainMax: 180,
      })
    })

    it('fills defaults for missing fields in v3 object', () => {
      const result = _migrateWeightGoal({ direction: 'gain' })
      expect(result).toEqual({
        direction: 'gain',
        loseTarget: null,
        gainTarget: null,
        maintainMin: null,
        maintainMax: null,
      })
    })

    it('uses default direction when object has invalid direction', () => {
      const result = _migrateWeightGoal({ direction: 'shred', loseTarget: 150 })
      expect(result.direction).toBe('lose')
      expect(result.loseTarget).toBe(150)
    })

    it('ignores non-number target values', () => {
      const result = _migrateWeightGoal({
        direction: 'lose',
        loseTarget: 'heavy',
        gainTarget: true,
        maintainMin: {},
      })
      expect(result.loseTarget).toBeNull()
      expect(result.gainTarget).toBeNull()
      expect(result.maintainMin).toBeNull()
    })

    it('migrates v2 object with targetWeight to loseTarget', () => {
      const result = _migrateWeightGoal({
        direction: 'lose',
        targetWeight: 165,
      })
      expect(result.loseTarget).toBe(165)
    })

    it('migrates v2 object with targetWeight to gainTarget when direction is gain', () => {
      const result = _migrateWeightGoal({
        direction: 'gain',
        targetWeight: 200,
      })
      expect(result.gainTarget).toBe(200)
    })

    it('ignores non-number targetWeight in v2 migration', () => {
      const result = _migrateWeightGoal({
        direction: 'lose',
        targetWeight: 'heavy',
      })
      expect(result.loseTarget).toBeNull()
    })

    it('handles empty object gracefully', () => {
      const result = _migrateWeightGoal({})
      expect(result.direction).toBe('lose')
      expect(result.loseTarget).toBeNull()
    })
  })

  describe('prBaselineDate', () => {
    it('defaults to null', () => {
      expect(store.prBaselineDate).toBeNull()
    })

    it('setPRBaselineDate sets and persists a valid date', () => {
      store.setPRBaselineDate('2026-01-15')
      expect(store.prBaselineDate).toBe('2026-01-15')
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.prBaselineDate).toBe('2026-01-15')
    })

    it('setPRBaselineDate rejects invalid dates', () => {
      store.setPRBaselineDate('2026-01-15')
      store.setPRBaselineDate('bad-date')
      expect(store.prBaselineDate).toBe('2026-01-15')
    })

    it('setPRBaselineDate accepts null to clear', () => {
      store.setPRBaselineDate('2026-01-15')
      store.setPRBaselineDate(null)
      expect(store.prBaselineDate).toBeNull()
    })

    it('startNewTrainingBlock sets today', () => {
      store.startNewTrainingBlock()
      const d = new Date()
      const expected = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      expect(store.prBaselineDate).toBe(expected)
    })

    it('clearPRBaseline sets to null', () => {
      store.setPRBaselineDate('2026-01-15')
      store.clearPRBaseline()
      expect(store.prBaselineDate).toBeNull()
    })

    it('init loads prBaselineDate from localStorage', async () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        prBaselineDate: '2026-04-01',
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.prBaselineDate).toBe('2026-04-01')
    })

    it('init migrates from old pr-baseline-date localStorage key', async () => {
      localStorageMock.setItem('pr-baseline-date', '2026-03-15')

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.prBaselineDate).toBe('2026-03-15')
      expect(localStorageMock.getItem('pr-baseline-date')).toBeNull()
    })

    it('init does not migrate invalid legacy values', async () => {
      localStorageMock.setItem('pr-baseline-date', 'not-a-date')

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.prBaselineDate).toBeNull()
    })

    it('prBaselineDate is included in persist payload', () => {
      store.setPRBaselineDate('2026-05-01')
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.prBaselineDate).toBe('2026-05-01')
      expect(stored.features).toBeDefined()
      expect(stored.weightGoal).toBeDefined()
      expect(stored.experience).toBeDefined()
    })
  })

  describe('synced settings (theme, colorMode, weightUnit, restTimer)', () => {
    it('defaults to expected values', () => {
      expect(store.theme).toBe('eternal')
      expect(store.colorMode).toBe('dark')
      expect(store.weightUnit).toBe('lbs')
      expect(store.restTimerEnabled).toBe(true)
      expect(store.restTimerAutoStart).toBe(true)
    })

    it('setTheme updates and persists', () => {
      store.setTheme('fire')
      expect(store.theme).toBe('fire')
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.theme).toBe('fire')
    })

    it('setColorMode updates and persists', () => {
      store.setColorMode('light')
      expect(store.colorMode).toBe('light')
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.colorMode).toBe('light')
    })

    it('setWeightUnit updates and persists', () => {
      store.setWeightUnit('kg')
      expect(store.weightUnit).toBe('kg')
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.weightUnit).toBe('kg')
    })

    it('setRestTimer updates and persists', () => {
      store.setRestTimer(false)
      expect(store.restTimerEnabled).toBe(false)
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.restTimerEnabled).toBe(false)
    })

    it('setRestTimerAutoStart updates and persists', () => {
      store.setRestTimerAutoStart(false)
      expect(store.restTimerAutoStart).toBe(false)
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.restTimerAutoStart).toBe(false)
    })

    it('_persist writes individual localStorage keys for FOUC prevention', () => {
      store.setTheme('water')
      store.setColorMode('auto')
      store.setWeightUnit('kg')
      store.setRestTimer(false)
      store.setRestTimerAutoStart(false)

      expect(localStorageMock.getItem('app-theme')).toBe('water')
      expect(localStorageMock.getItem('app-mode')).toBe('auto')
      expect(localStorageMock.getItem('weight-unit')).toBe('kg')
      expect(localStorageMock.getItem('rest-timer')).toBe('off')
      expect(localStorageMock.getItem('rest-timer-autostart')).toBe('off')
    })

    it('init loads synced settings from JSON blob', async () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        theme: 'midnight',
        colorMode: 'light',
        weightUnit: 'kg',
        restTimerEnabled: false,
        restTimerAutoStart: false,
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.theme).toBe('midnight')
      expect(freshStore.colorMode).toBe('light')
      expect(freshStore.weightUnit).toBe('kg')
      expect(freshStore.restTimerEnabled).toBe(false)
      expect(freshStore.restTimerAutoStart).toBe(false)
    })

    it('init migrates from standalone localStorage keys when JSON blob lacks them', async () => {
      // Simulate an old client that stored settings as individual keys
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
      }))
      localStorageMock.setItem('app-theme', 'fire')
      localStorageMock.setItem('app-mode', 'light')
      localStorageMock.setItem('weight-unit', 'kg')
      localStorageMock.setItem('rest-timer', 'off')
      localStorageMock.setItem('rest-timer-autostart', 'off')

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.theme).toBe('fire')
      expect(freshStore.colorMode).toBe('light')
      expect(freshStore.weightUnit).toBe('kg')
      expect(freshStore.restTimerEnabled).toBe(false)
      expect(freshStore.restTimerAutoStart).toBe(false)
    })

    it('_reloadFromStorage picks up synced settings', () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        theme: 'love',
        colorMode: 'auto',
        weightUnit: 'kg',
        restTimerEnabled: false,
        restTimerAutoStart: false,
      }))

      store._reloadFromStorage()

      expect(store.theme).toBe('love')
      expect(store.colorMode).toBe('auto')
      expect(store.weightUnit).toBe('kg')
      expect(store.restTimerEnabled).toBe(false)
      expect(store.restTimerAutoStart).toBe(false)
    })

    it('_reloadFromStorage propagates prBaselineDate across tabs (LIFT-1178 drift fix)', () => {
      // Before the three read paths were unified behind _applyPreferences, the
      // cross-tab reload path silently omitted prBaselineDate, so starting a new
      // training block in one tab never reached the others.
      store.setPRBaselineDate('2026-01-15')
      expect(store.prBaselineDate).toBe('2026-01-15')

      // Another tab clears the baseline and writes the payload; this tab reloads.
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        prBaselineDate: '2026-06-20',
      }))
      store._reloadFromStorage()
      expect(store.prBaselineDate).toBe('2026-06-20')

      // An explicit null in the payload (baseline cleared elsewhere) propagates too.
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        prBaselineDate: null,
      }))
      store._reloadFromStorage()
      expect(store.prBaselineDate).toBeNull()
    })

    it('_reloadFromStorage ignores a corrupt (non-object) payload without throwing', () => {
      store.setTheme('fire')
      localStorageMock.setItem('user-preferences', 'not-json{')
      expect(() => store._reloadFromStorage()).not.toThrow()
      // State is left untouched by the guarded read rather than reset.
      expect(store.theme).toBe('fire')
    })

    it('synced settings are included in persist payload alongside existing fields', () => {
      store.setTheme('earth')
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.theme).toBe('earth')
      expect(stored.features).toBeDefined()
      expect(stored.weightGoal).toBeDefined()
      expect(stored.experience).toBeDefined()
      expect(stored.filters).toBeDefined()
    })

    it('appIcon defaults to "default"', () => {
      expect(store.appIcon).toBe('default')
    })

    it('setAppIcon updates and persists', () => {
      store.setAppIcon('fire')
      expect(store.appIcon).toBe('fire')
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.appIcon).toBe('fire')
    })

    it('init loads appIcon from JSON blob', async () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        appIcon: 'midnight',
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.appIcon).toBe('midnight')
    })

    it('_reloadFromStorage picks up appIcon', () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        appIcon: 'love',
      }))

      store._reloadFromStorage()

      expect(store.appIcon).toBe('love')
    })
  })

  describe('intensity presets (#776)', () => {
    it('defaults to the seeded preset list', () => {
      expect(store.intensityPresets).toEqual([50, 70, 80, 90, 100])
    })

    it('setIntensityPresets sanitizes (dedupe + sort + clamp) and persists', () => {
      store.setIntensityPresets([90, 60, 60, 80, 150, 0])
      expect(store.intensityPresets).toEqual([60, 80, 90])
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.intensityPresets).toEqual([60, 80, 90])
    })

    it('setIntensityPresets accepts an empty list (slider-only)', () => {
      store.setIntensityPresets([])
      expect(store.intensityPresets).toEqual([])
      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.intensityPresets).toEqual([])
    })

    it('init loads + sanitizes presets from the JSON blob', async () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        intensityPresets: [85, 65, 65, 100],
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.intensityPresets).toEqual([65, 85, 100])
    })

    it('init keeps the defaults when the blob has no presets (existing users)', async () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.intensityPresets).toEqual([50, 70, 80, 90, 100])
    })

    it('init preserves an explicitly emptied preset list', async () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        intensityPresets: [],
      }))

      const pinia = createPinia()
      setActivePinia(pinia)
      const freshStore = usePreferencesStore()
      await freshStore.init('test-user')

      expect(freshStore.intensityPresets).toEqual([])
    })

    it('_reloadFromStorage picks up presets', () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        intensityPresets: [40, 60, 80],
      }))

      store._reloadFromStorage()

      expect(store.intensityPresets).toEqual([40, 60, 80])
    })
  })

  describe('coachProfile (#931)', () => {
    it('defaults to an empty deep_audit profile', () => {
      expect(store.coachProfile.reviewMode).toBe('deep_audit')
      expect(store.coachProfile.sex).toBe('')
      expect(store.coachProfile.age).toBeNull()
    })

    it('setCoachProfile merges, sanitizes, and persists to the synced blob', () => {
      store.setCoachProfile({ sex: 'male', age: 31, primaryGoal: 'hypertrophy' })
      expect(store.coachProfile).toMatchObject({ sex: 'male', age: 31, primaryGoal: 'hypertrophy' })
      // A later partial update preserves prior fields.
      store.setCoachProfile({ daysPerWeek: 4 })
      expect(store.coachProfile).toMatchObject({ sex: 'male', daysPerWeek: 4 })

      const stored = JSON.parse(localStorageMock.getItem('user-preferences')!)
      expect(stored.coachProfile).toMatchObject({ sex: 'male', age: 31, daysPerWeek: 4 })
    })

    it('rejects an out-of-range value at the setter boundary', () => {
      store.setCoachProfile({ age: 5, daysPerWeek: 99 })
      expect(store.coachProfile.age).toBeNull()
      expect(store.coachProfile.daysPerWeek).toBeNull()
    })

    it('_reloadFromStorage sanitizes a persisted profile', () => {
      localStorageMock.setItem('user-preferences', JSON.stringify({
        features: { workouts: true, calendar: true, weight: true },
        coachProfile: { sex: 'female', experience: 'advanced', reviewMode: 'quick_checkin', age: 'bad' },
      }))

      store._reloadFromStorage()

      expect(store.coachProfile).toMatchObject({ sex: 'female', experience: 'advanced', reviewMode: 'quick_checkin' })
      expect(store.coachProfile.age).toBeNull()
    })
  })

  // LIFT-1223: Exercise.barWeight is stored in the user's DISPLAY unit, so a real
  // unit toggle must convert the stored numbers or the plate math silently
  // reinterprets them (a 20 kg bar becomes 20 lbs).
  describe('bar-weight conversion on unit toggle (LIFT-1223)', () => {
    it('converts stored bar weights when toggling kg → lbs', () => {
      store.setWeightUnit('kg')
      const workout = useWorkoutStore()
      const id = workout.addExercise('Squat')!
      workout.setExerciseBarWeight(id, 20) // 20 kg bar

      store.setWeightUnit('lbs')

      const bar = workout.exercises.find((e) => e.id === id)!.barWeight
      expect(bar).toBe(45) // 20 kg snaps to the standard 45 lb bar, not a raw 20
      // Plate math now loads against the converted lbs bar.
      expect(platesToWeight([45], bar!)).toBe(135)
    })

    it('converts stored bar weights when toggling lbs → kg', () => {
      store.setWeightUnit('lbs')
      const workout = useWorkoutStore()
      const id = workout.addExercise('Bench')!
      workout.setExerciseBarWeight(id, 45) // standard 45 lb bar

      store.setWeightUnit('kg')

      expect(workout.exercises.find((e) => e.id === id)!.barWeight).toBe(20)
    })

    it('leaves bar weights untouched when the unit does not actually change', () => {
      store.setWeightUnit('lbs')
      const workout = useWorkoutStore()
      const id = workout.addExercise('Deadlift')!
      workout.setExerciseBarWeight(id, 45)

      store.setWeightUnit('lbs')

      expect(workout.exercises.find((e) => e.id === id)!.barWeight).toBe(45)
    })

    it('does not touch exercises that have no explicit bar weight', () => {
      store.setWeightUnit('lbs')
      const workout = useWorkoutStore()
      const id = workout.addExercise('Curl')!

      store.setWeightUnit('kg')

      // Undefined stays undefined — it falls back to the unit-aware default.
      expect(workout.exercises.find((e) => e.id === id)!.barWeight).toBeUndefined()
    })
  })
})
