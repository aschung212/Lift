import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref, reactive, computed, defineComponent, nextTick } from 'vue'
import { mount, flushPromises, VueWrapper, enableAutoUnmount } from '@vue/test-utils'
import { useModal } from '../../composables/useModal'
import { resolveStrengthBaseline } from '../../lib/strengthBaseline'
import { mockIntersectionObservers } from '../../__tests__/setup'
import { runComponentAxe } from '../../__tests__/axeHelper'

// The Support-group visibility observer (LIFT-906) is the most-recently armed
// IntersectionObserver; grab it to fire an intersection deliberately.
function lastIntersectionObserver() {
  const observer = mockIntersectionObservers.at(-1)
  if (!observer) throw new Error('no IntersectionObserver was armed')
  return observer
}

// Unmount every wrapper after each test. The sheet now holds a background-
// scroll lock while open, and useModal's reference count is module state
// shared across this file — a wrapper left mounted keeps `html.modal-open`
// applied forever and makes the lock assertions below vacuous.
enableAutoUnmount(afterEach)

// SettingsSheet is one of the two "god components" in the repo (the other,
// WorkoutTracker, is already covered). It owns theme switching, the weight-unit
// toggle, every experience/feature toggle, weekly-goal config, PR baseline,
// intensity presets, data export/report/import, gym management, and the
// support/legal/danger-zone rows — all high-churn state that regresses
// silently. This suite mounts it with the stores/composables mocked (mirroring
// WorkoutTracker.test.ts) and asserts toggle→store wiring plus modal open/close.

// ── Analytics (stable spy so we can assert logged events) ──────────
const mockLogEvent = vi.fn()
const mockSupportFunnel = vi.fn()
vi.mock('../../composables/useAnalytics', () => ({
  useAnalytics: () => ({
    logEvent: mockLogEvent,
    // The supporter-funnel impression (LIFT-906) fires when the Support group
    // actually scrolls into view (via IntersectionObserver), not on open — so
    // tap/impression stays a meaningful conversion rate rather than counting
    // every Settings open, most of which never reach it.
    supportFunnel: mockSupportFunnel,
    tabSwitch: vi.fn(),
    flushEngagement: vi.fn(),
  }),
}))

// ── Theme (drives the Appearance section) ──────────────────────────
const mockCurrentTheme = ref('eternal')
const mockColorMode = ref<'light' | 'dark' | 'auto'>('dark')
const mockSelectTheme = vi.fn(() => true)
const mockPreviewTheme = vi.fn()
const mockRevertPreview = vi.fn()
/** Theme ids the mock reports as locked — empty (everything unlocked) unless a
 *  test needs the locked-theme preview overlay. */
const mockLockedThemes = ref<string[]>([])
const THEMES = [
  { id: 'eternal', label: 'Eternal', icon: 'eternal' },
  { id: 'pearl', label: 'Origin', icon: 'pearl' },
  { id: 'midnight', label: 'Fortitude', icon: 'midnight' },
  { id: 'fire', label: 'Intensity', icon: 'fire' },
  { id: 'water', label: 'Flow', icon: 'water' },
  { id: 'earth', label: 'Stability', icon: 'earth' },
  { id: 'luck', label: 'Luck', icon: 'luck' },
  { id: 'amethyst', label: 'Focus', icon: 'amethyst' },
  { id: 'air', label: 'Energy', icon: 'air' },
  { id: 'love', label: 'Love', icon: 'love' },
]
vi.mock('../../composables/useTheme', () => ({
  useTheme: () => ({
    currentTheme: mockCurrentTheme,
    THEMES,
    THEME_PREVIEWS: {},
    colorMode: mockColorMode,
    resolvedMode: ref('dark'),
    selectTheme: mockSelectTheme,
    previewTheme: mockPreviewTheme,
    revertPreview: mockRevertPreview,
    isThemeUnlocked: (id: string) => !mockLockedThemes.value.includes(id),
  }),
}))

// ── Weight unit (the Units segmented control) ──────────────────────
const mockWeightUnit = ref<'lbs' | 'kg'>('lbs')
vi.mock('../../composables/useWeightUnit', () => ({
  useWeightUnit: () => ({
    weightUnit: mockWeightUnit,
    displayWeight: (w: number) => Math.round(w),
    toLbs: (w: number) => w,
  }),
}))

// ── Rest timer (Experience toggles) ────────────────────────────────
const mockRestTimerEnabled = ref(false)
const mockRestTimerAutoStart = ref(false)
vi.mock('../../composables/useRestTimer', () => ({
  useRestTimer: () => ({
    restTimerEnabled: mockRestTimerEnabled,
    restTimerAutoStart: mockRestTimerAutoStart,
  }),
}))

// ── PR baseline + strength baseline mode (#1272) ───────────────────
// The mock has to stay faithful to the real composable's split: `prBaselineDate`
// is the mode-RESOLVED baseline and `prBaselineAnchor` is the raw stored date
// the Settings input binds to. Writing the setters through to the refs (rather
// than leaving bare spies) is what lets the mode-dependent rows below actually
// render — a spy-only mock would leave the sheet permanently in lifetime mode
// and the recent-window assertions would pass vacuously.
const mockPrBaselineAnchor = ref<string | null>(null)
const mockStrengthBaselineMode = ref<'lifetime' | 'recent'>('lifetime')
const mockRecentBaselineWeeks = ref(8)
// A fixed "today" rather than the real clock: the sheet's hint copy branches on
// whether the anchor or the window won, so the mock has to resolve them the way
// production does. Hardcoding a resolved date instead would make the
// anchor-wins branch unreachable and its assertion vacuous.
const MOCK_TODAY = '2026-08-30'
const mockPrBaselineDate = computed(() => resolveStrengthBaseline({
  mode: mockStrengthBaselineMode.value,
  anchor: mockPrBaselineAnchor.value,
  weeks: mockRecentBaselineWeeks.value,
  todayKey: MOCK_TODAY,
}))
const mockSetPRBaseline = vi.fn((date: string | null) => { mockPrBaselineAnchor.value = date })
const mockStartNewTrainingBlock = vi.fn()
const mockClearPRBaseline = vi.fn(() => { mockPrBaselineAnchor.value = null })
const mockSetStrengthBaselineMode = vi.fn((mode: 'lifetime' | 'recent') => { mockStrengthBaselineMode.value = mode })
const mockSetRecentBaselineWeeks = vi.fn((weeks: number) => { mockRecentBaselineWeeks.value = weeks })
vi.mock('../../composables/usePRBaseline', () => ({
  usePRBaseline: () => ({
    prBaselineDate: mockPrBaselineDate,
    prBaselineAnchor: mockPrBaselineAnchor,
    strengthBaselineMode: mockStrengthBaselineMode,
    recentBaselineWeeks: mockRecentBaselineWeeks,
    setPRBaseline: mockSetPRBaseline,
    startNewTrainingBlock: mockStartNewTrainingBlock,
    clearPRBaseline: mockClearPRBaseline,
    setStrengthBaselineMode: mockSetStrengthBaselineMode,
    setRecentBaselineWeeks: mockSetRecentBaselineWeeks,
  }),
}))

// ── Progression store (kept disabled so the streak/starter machinery
//    stays out of the way — the exposed surface still has to be present). ─
const mockProgression = reactive({
  progressionEnabled: false,
  showProgression: false,
  streakWeeks: 0,
  currentMultiplier: 1,
  totalXP: 0,
  nextUnlockThreshold: 5000,
  progressPercent: 0,
  xpToNextUnlock: 5000,
  weeklyTarget: 3,
  pendingTargetChange: null as number | null,
  starterConfirmed: true,
  starterTheme: 'fire',
  unlockedThemes: [{ id: 'pearl', unlockedAt: '2026-01-01T00:00:00Z' }],
  xpPerSet: {},
  epoch: 1,
  streakHistory: [] as unknown[],
  bodyweightXPDates: [] as string[],
})
const mockSetShowProgression = vi.fn()
const mockSetWeeklyTarget = vi.fn()
vi.mock('../../stores/progression', () => ({
  useProgressionStore: () => Object.assign(mockProgression, {
    setShowProgression: mockSetShowProgression,
    setWeeklyTarget: mockSetWeeklyTarget,
    setStarterTheme: vi.fn(),
    checkUnlocks: vi.fn().mockReturnValue([]),
    evaluatePendingWeeks: vi.fn(),
    _persist: vi.fn(),
    _syncToSupabase: vi.fn(),
  }),
  // Inlined (not a top-level const) so the hoisted factory can reference it.
  UNLOCK_TIERS: [
    { level: 0, xpRequired: 0, themeId: 'pearl' },
    { level: 1, xpRequired: 5000, themeId: null },
    { level: 2, xpRequired: 15000, themeId: 'air' },
    { level: 8, xpRequired: 1000000, themeId: 'eternal' },
  ],
}))

// ── Preferences store (owns most of the toggles under test) ────────
const mockSetExperienceFlag = vi.fn((key: string, val: boolean) => {
  ;(mockPrefs.experience as Record<string, boolean>)[key] = val
})
const mockToggleFeature = vi.fn((id: string) => {
  ;(mockPrefs.features as Record<string, boolean>)[id] = !(mockPrefs.features as Record<string, boolean>)[id]
})
const mockSetWarmupThreshold = vi.fn()
const mockSetIntensityPresets = vi.fn((v: number[]) => { mockPrefs.intensityPresets = v })
const mockSetWeightGoalDirection = vi.fn((dir: string) => { mockPrefs.weightGoal.direction = dir })
const mockPrefs = reactive({
  experience: { haptics: true, prCelebrations: true, screenWakeLock: true, restTimerNotification: true },
  features: { workouts: true, calendar: true, weight: true } as Record<string, boolean>,
  enabledCount: 3,
  filters: { warmupThreshold: 0.75 },
  intensityPresets: [50, 70, 80, 90, 100] as number[],
  gyms: [] as string[],
  weightGoal: { direction: 'maintain', maintainMin: null, maintainMax: null, loseTarget: null, gainTarget: null } as Record<string, unknown>,
  hasAnyGoalValue: false,
  currentTarget: null as number | null,
  prBaselineDate: null as string | null,
  appIcon: 'default',
  setExperienceFlag: mockSetExperienceFlag,
  toggleFeature: mockToggleFeature,
  setWarmupThreshold: mockSetWarmupThreshold,
  setIntensityPresets: mockSetIntensityPresets,
  setWeightGoalDirection: mockSetWeightGoalDirection,
  setTargetForDirection: vi.fn(),
  setMaintainRange: vi.fn(),
  clearAllGoalValues: vi.fn(),
  setAppIcon: vi.fn(),
})
vi.mock('../../stores/preferences', () => ({
  usePreferencesStore: () => mockPrefs,
}))

// ── Workout / bodyweight stores (read-only from this component) ─────
const mockToggleExerciseTag = vi.fn()
const mockWorkoutStore = reactive({
  exercises: [] as unknown[],
  allTags: [] as string[],
  workoutDates: [],
  addExercise: vi.fn(),
  logSet: vi.fn(),
  importHistory: vi.fn(),
  toggleExerciseTag: mockToggleExerciseTag,
  renameGymOnExercises: vi.fn(),
  removeGymFromExercises: vi.fn(() => []),
})
vi.mock('../../stores/workout', () => ({
  useWorkoutStore: () => mockWorkoutStore,
}))
vi.mock('../../stores/bodyweight', () => ({
  useBodyweightStore: () => ({
    entries: [],
    sortedEntries: [],
    latestWeight: null,
  }),
}))

// ── Auth (Sign Out / Delete Account) ───────────────────────────────
// `user` is TRUTHY for a guest — continueAsGuest stores the `guest-local`
// sentinel (LIFT-1083) — so the two refs are driven independently here. A guest
// fixture that left `user` null would make the sync-claim assertion below
// vacuous: it would pass off the falsy `user` rather than off `isGuest`.
const mockDeleteAccount = vi.fn().mockResolvedValue(undefined)
const mockUser = ref<{ id: string; email: string } | null>(null)
const mockIsGuest = ref(false)
vi.mock('../../composables/useAuth', () => ({
  useAuth: () => ({ user: mockUser, isGuest: mockIsGuest, deleteAccount: mockDeleteAccount }),
}))

// ── XP ceremony, app share, gym actions — no-op surfaces ───────────
vi.mock('../../composables/useXPCeremony', () => ({
  useXPCeremony: () => ({ celebrateUnlocks: vi.fn() }),
}))
const mockShareApp = vi.fn().mockResolvedValue({ kind: 'shared' })
vi.mock('../../composables/useAppShare', () => ({
  useAppShare: () => ({ shareApp: mockShareApp, isSharing: ref(false), lastError: ref(null) }),
}))
const mockToggleExerciseGym = vi.fn()
vi.mock('../../composables/useGymActions', () => ({
  useGymActions: () => ({
    createGym: vi.fn(),
    renameGym: vi.fn(),
    deleteGym: vi.fn(),
    toggleExerciseGym: mockToggleExerciseGym,
  }),
}))

// ── Swipe / focus (DOM side-effect composables) ────────────────────
vi.mock('../../composables/useSwipeToDismiss', () => ({
  useSwipeToDismiss: () => ({ attach: vi.fn(), detach: vi.fn(), dragStyle: () => ({}) }),
}))
const mockTrapActivate = vi.fn()
vi.mock('../../composables/useFocusTrap', () => ({
  useFocusTrap: () => ({ activate: mockTrapActivate, deactivate: vi.fn() }),
}))

// ── Native/icon/IDB side-effect libs (import-guarded) ──────────────
// The app-icon picker is gated on the native AppIcon plugin being REGISTERED,
// not on isNative (#1423): the Swift half does not exist yet, so a picker that
// rendered on every native build was a dead control. Tests flip this flag.
const mockAppIconPluginAvailable = { value: false }
const mockSetNativeAppIcon = vi.fn()
const mockPlatform = vi.hoisted(() => ({ native: false }))
vi.mock('../../lib/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/platform')>()),
  get isNative() { return mockPlatform.native },
}))
vi.mock('../../lib/nativeAppIcon', () => ({
  setNativeAppIcon: (...args: unknown[]) => mockSetNativeAppIcon(...args),
  isAppIconPluginAvailable: () => mockAppIconPluginAvailable.value,
}))

// ── Apple Health sync (#1420) — the native-only group ────────────────
// The composable is faked wholesale (its own suite drives the real plugin
// boundary); `isSupported` is read once at setup, so tests set it before mount.
const mockHealthSync = {
  isSupported: false,
  enabled: ref(false),
  status: ref<'idle' | 'syncing' | 'denied' | 'unavailable' | 'error'>('idle'),
  busy: ref(false),
  pendingCount: ref(0),
  lastSyncedAt: ref<string | null>(null),
  lastError: ref<Error | null>(null),
  enable: vi.fn().mockResolvedValue('enabled'),
  disable: vi.fn(),
  syncNow: vi.fn().mockResolvedValue({ kind: 'synced', written: 0, matched: 0, pending: 0 }),
  scheduleSync: vi.fn(),
  cancelScheduled: vi.fn(),
}
vi.mock('../../composables/useHealthSync', () => ({ useHealthSync: () => mockHealthSync }))
vi.mock('../../lib/durableStorage', () => ({ clearIDB: vi.fn() }))
vi.mock('../../composables/xpCeremonyUI', () => ({ showXPToast: vi.fn() }))

import SettingsSheet from '../SettingsSheet.vue'

// Child modal stubs that surface the props under test into the DOM, so open/
// close can be asserted without reaching into `<script setup>` internals (only
// closeSettings is defineExpose'd). Transition is left real — VTU renders its
// slot synchronously, so the confirm/delete dialogs appear on state change.
const LegalSheetStub = { props: ['view'], template: '<div class="legal-stub" :data-view="view ?? \'\'" />' }
const GymManagerModalStub = { props: ['open'], template: '<div class="gym-stub" :data-open="String(open)" />' }
const ExerciseManagerModalStub = { props: ['open', 'exercises', 'gyms', 'allTags'], template: '<div class="exercise-stub" :data-open="String(open)" :data-gyms="gyms.join(\',\')" :data-tags="allTags.join(\',\')" />' }

const PAGES = ['theme', 'goals', 'records', 'logging', 'tabs', 'data', 'support', 'account'] as const

function mountSheet(open = true, options: { attachTo?: HTMLElement } = {}): VueWrapper {
  return mount(SettingsSheet, {
    ...options,
    props: { modelValue: open },
    global: {
      stubs: {
        Teleport: true,
        LegalSheet: LegalSheetStub,
        ThemeStatsSheet: true,
        GymManagerModal: GymManagerModalStub,
        ExerciseManagerModal: ExerciseManagerModalStub,
        StarterPickerFlow: true,
      },
    },
  })
}

/** Mount the sheet and open one of its pages the way a user does. */
async function mountPage(page: (typeof PAGES)[number]): Promise<VueWrapper> {
  const wrapper = mountSheet()
  await wrapper.find(`[data-settings-page="${page}"]`).trigger('click')
  return wrapper
}

describe('SettingsSheet', () => {
  beforeEach(() => {
    mockCurrentTheme.value = 'eternal'
    mockColorMode.value = 'dark'
    mockWeightUnit.value = 'lbs'
    mockRestTimerEnabled.value = false
    mockRestTimerAutoStart.value = false
    mockPrefs.experience = { haptics: true, prCelebrations: true, screenWakeLock: true, restTimerNotification: true }
    mockPrefs.features = { workouts: true, calendar: true, weight: true }
    mockPrefs.enabledCount = 3
    mockPrefs.intensityPresets = [50, 70, 80, 90, 100]
    mockPrefs.gyms = []
    mockWorkoutStore.exercises = []
    mockWorkoutStore.allTags = []
    mockPrefs.weightGoal = { direction: 'maintain', maintainMin: null, maintainMax: null, loseTarget: null, gainTarget: null }
    mockProgression.progressionEnabled = false
    mockPrBaselineAnchor.value = null
    mockStrengthBaselineMode.value = 'lifetime'
    mockRecentBaselineWeeks.value = 8
    mockUser.value = null
    mockIsGuest.value = false
    mockLockedThemes.value = []
    vi.clearAllMocks()
  })

  /** Local-only guest (LIFT-1083): a truthy sentinel user AND the guest flag. */
  function continueAsGuest() {
    mockUser.value = { id: 'guest-local', email: '' }
    mockIsGuest.value = true
  }

  /** A real Supabase session — the non-guest side of every fork below. */
  function signIn() {
    mockUser.value = { id: 'a3f1c2d4-0000-4000-8000-000000000001', email: 'a@b.co' }
    mockIsGuest.value = false
  }

  describe('visibility', () => {
    it('renders nothing when modelValue is false', () => {
      const wrapper = mountSheet(false)
      expect(wrapper.find('.settingsOverlay').exists()).toBe(false)
    })

    it('renders the settings dialog when modelValue is true', () => {
      const wrapper = mountSheet()
      const dialog = wrapper.find('.settingsSheet')
      expect(dialog.exists()).toBe(true)
      expect(dialog.attributes('role')).toBe('dialog')
      expect(dialog.attributes('aria-modal')).toBe('true')
    })

    it('keeps the root to quick settings plus one row per page', () => {
      const wrapper = mountSheet()
      expect(wrapper.find('#settings-title').text()).toBe('Settings')
      expect(wrapper.findAll('.settingsNavLabel').map(l => l.text())).toEqual([
        'Theme',
        'Exercises', 'Gyms', 'Goals', 'Personal Records', 'Logging',
        'Tabs & Feedback', 'Data & Privacy', 'Share & Support', 'Account',
      ])
    })

    it('renders every settings group on the page that owns it', async () => {
      const wrapper = mountSheet()
      const headers: Record<string, string[]> = {}
      for (const page of PAGES) {
        await wrapper.find(`[data-settings-page="${page}"]`).trigger('click')
        headers[page] = wrapper.findAll('.settingsHeader').map(h => h.text())
        await wrapper.find('.settingsNavBack').trigger('click')
      }
      expect(headers).toEqual({
        theme: ['Themes'],
        goals: ['Weight Goal', 'XP & Themes'],
        records: ['Your best'],
        logging: ['While training', 'Warmup sets', 'Intensity Presets'],
        tabs: ['Visible tabs', 'Feedback'],
        data: ['Data', 'Training report', 'Privacy'],
        support: ['Support'],
        account: ['Danger Zone'],
      })
    })
  })

  describe('page navigation', () => {
    it('titles the dialog with the open page and leads back to the root', async () => {
      const wrapper = await mountPage('records')
      expect(wrapper.find('.settingsSheet').attributes('aria-labelledby')).toBe('settings-title')
      expect(wrapper.find('#settings-title').text()).toBe('Personal Records')
      expect(wrapper.find('.settingsPageRoot').exists()).toBe(false)
      expect(mockLogEvent).toHaveBeenCalledWith('settings_page_open', { page: 'records' })

      await wrapper.find('.settingsNavBack').trigger('click')
      expect(wrapper.find('#settings-title').text()).toBe('Settings')
      expect(wrapper.find('.settingsPageRoot').exists()).toBe(true)
    })

    // The tapped control unmounts with its page, so focus would drop to <body>:
    // outside the trap and silent to a screen reader.
    it('moves focus to the page title, then back to the row that opened it', async () => {
      const wrapper = mountSheet(true, { attachTo: document.body })
      await wrapper.find('[data-settings-page="data"]').trigger('click')
      await nextTick()
      expect(document.activeElement?.id).toBe('settings-title')

      await wrapper.find('.settingsNavBack').trigger('click')
      await nextTick()
      expect(document.activeElement?.getAttribute('data-settings-page')).toBe('data')
    })

    it('Escape goes back from a page and closes from the root, without reaching the global shortcut', async () => {
      const globalEscape = vi.fn()
      window.addEventListener('keydown', globalEscape)
      const wrapper = mountSheet(true, { attachTo: document.body })
      await wrapper.find('[data-settings-page="goals"]').trigger('click')

      await wrapper.find('.settingsSheet').trigger('keydown', { key: 'Escape' })
      expect(wrapper.find('.settingsPageRoot').exists()).toBe(true)
      expect(wrapper.find('.settingsSheet').classes()).not.toContain('settingsSheetClosing')
      // App.vue binds Escape on window to "close the sheet"; it must not also run.
      expect(globalEscape).not.toHaveBeenCalled()

      await wrapper.find('.settingsSheet').trigger('keydown', { key: 'Escape' })
      expect(wrapper.find('.settingsSheet').element.classList.contains('settingsSheetClosing')).toBe(true)
      window.removeEventListener('keydown', globalEscape)
    })

    it('reopens at the root', async () => {
      const wrapper = await mountPage('data')
      await wrapper.setProps({ modelValue: false })
      await wrapper.setProps({ modelValue: true })
      expect(wrapper.find('.settingsPageRoot').exists()).toBe(true)
    })

    it('shows current values on the root rows', async () => {
      signIn()
      mockProgression.progressionEnabled = true
      const wrapper = mountSheet()
      const value = (page: string) => wrapper.find(`[data-settings-page="${page}"] .settingsNavValue`).text()
      expect(value('theme')).toBe('Eternal')
      expect(value('goals')).toBe('3 days a week')
      expect(value('records')).toBe('Lifetime')
      expect(value('account')).toBe('a@b.co')

      mockStrengthBaselineMode.value = 'recent'
      await nextTick()
      expect(value('records')).toBe('Last 8 weeks')
      // A training block newer than the window is the baseline in force.
      mockPrBaselineAnchor.value = '2026-08-20'
      await nextTick()
      expect(value('records')).toMatch(/^Since .*2026/)
    })

    it('does not call a guest\'s page an account (LIFT-1310)', async () => {
      continueAsGuest()
      const wrapper = await mountPage('account')
      expect(wrapper.find('#settings-title').text()).toBe('Guest Mode')
    })

    it.each(PAGES)('has no axe violations on the %s page', async page => {
      const wrapper = mountSheet(true, { attachTo: document.body })
      await wrapper.find(`[data-settings-page="${page}"]`).trigger('click')
      const results = await runComponentAxe(wrapper.find('.settingsSheet').element)
      expect(results.violations).toEqual([])
    })

    it('has no axe violations on the root', async () => {
      const wrapper = mountSheet(true, { attachTo: document.body })
      const results = await runComponentAxe(wrapper.find('.settingsSheet').element)
      expect(results.violations).toEqual([])
    })
  })

  // #1334: the only revert was a 3s timer that outlived the sheet, so closing
  // mid-preview left the whole app in a locked theme until it fired.
  describe('locked-theme preview ends with the page (#1334)', () => {
    it.each(['back', 'teardown'])('reverts on %s, and the timer never fires late', async exit => {
      vi.useFakeTimers()
      try {
        mockLockedThemes.value = ['fire']
        const wrapper = await mountPage('theme')
        await wrapper.find('button[aria-label="Intensity theme — locked"]').trigger('click')
        expect(mockPreviewTheme).toHaveBeenCalledWith('fire')
        expect(mockRevertPreview).not.toHaveBeenCalled()

        if (exit === 'back') await wrapper.find('.settingsNavBack').trigger('click')
        else wrapper.unmount()
        expect(mockRevertPreview).toHaveBeenCalledTimes(1)
        vi.advanceTimersByTime(5000)
        expect(mockRevertPreview).toHaveBeenCalledTimes(1)
        expect(document.documentElement.classList.contains('theme-fading')).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  // #1302: nothing moved focus into this dialog, so Escape was handled by the
  // sheet behind it and Tab walked the page underneath.
  describe('delete dialog owns focus (#1302)', () => {
    it('traps focus in the dialog, and Escape closes only the dialog', async () => {
      const wrapper = mountSheet(true, { attachTo: document.body })
      await wrapper.find('[data-settings-page="account"]').trigger('click')
      await wrapper.find('.settingsDeleteAccount').trigger('click')
      await flushPromises()
      expect(mockTrapActivate).toHaveBeenLastCalledWith(
        expect.objectContaining({ className: expect.stringContaining('deleteConfirmSheet') }),
        { focusContainer: true },
      )

      await wrapper.find('.deleteConfirmSheet').trigger('keydown', { key: 'Escape' })
      expect(wrapper.find('.deleteConfirmSheet').exists()).toBe(false)
      expect(wrapper.find('#settings-title').text()).toBe('Account')
    })
  })

  describe('appearance — mode & units', () => {
    it('sets the color mode and logs the change when a mode button is tapped', async () => {
      const wrapper = mountSheet()
      const lightBtn = wrapper.find('button[aria-label="Light mode"]')
      await lightBtn.trigger('click')
      expect(mockColorMode.value).toBe('light')
      expect(mockLogEvent).toHaveBeenCalledWith('mode_toggle', { mode: 'light' })
    })

    it('reflects the active mode via aria-pressed', () => {
      const wrapper = mountSheet()
      const darkBtn = wrapper.find('button[aria-label="Dark mode"]')
      expect(darkBtn.attributes('aria-pressed')).toBe('true')
    })

    it('switches the weight unit when kg is tapped', async () => {
      const wrapper = mountSheet()
      await wrapper.find('button[aria-label="Use kilograms"]').trigger('click')
      expect(mockWeightUnit.value).toBe('kg')
    })
  })

  /**
   * LIFT-1305 — both progression prompts on the Theme page are controls:
   * they lead to and highlight the Progression toggle. Both shipped as a bare
   * `@click` on a `<div>`/`<p>` (one with an inline `cursor:pointer`), so they
   * presented as interactive to a sighted mouse user and were unreachable to
   * everyone driving the app from a keyboard or switch control — a Level A
   * failure of WCAG 2.1.1 on the only in-app pointer to the setting that
   * unlocks the themes the user is looking at.
   */
  describe('progression prompts are keyboard-operable (LIFT-1305)', () => {
    const realScrollIntoView = Element.prototype.scrollIntoView
    let scrollSpy: ReturnType<typeof vi.fn>

    beforeEach(() => {
      scrollSpy = vi.fn()
      Element.prototype.scrollIntoView = scrollSpy
    })
    afterEach(() => {
      Element.prototype.scrollIntoView = realScrollIntoView
    })

    /** Both prompts open the page that owns the Progression row and pulse it. */
    async function assertScrolledToToggle(wrapper: VueWrapper) {
      await flushPromises()
      expect(wrapper.find('#settings-title').text()).toBe('Goals')
      expect(scrollSpy).toHaveBeenCalled()
      expect(wrapper.find('.settingsRowHighlight').exists()).toBe(true)
    }

    // Progression off and nothing being previewed → the <p> hint renders.
    it.each(['enter', 'space'] as const)(
      'activates the "enable Progression" hint with %s',
      async key => {
        const wrapper = await mountPage('theme')
        const hint = wrapper.find('.badgeEnableHint')
        expect(hint.exists()).toBe(true)
        expect(hint.attributes('role')).toBe('button')
        expect(hint.attributes('tabindex')).toBe('0')

        await hint.trigger(`keydown.${key}`)
        await assertScrolledToToggle(wrapper)
      },
    )

    it.each(['enter', 'space'] as const)(
      'activates the locked-theme preview overlay with %s',
      async key => {
        mockLockedThemes.value = ['fire']
        const wrapper = await mountPage('theme')
        // Previewing a locked theme with progression off swaps the "XP to
        // unlock" read-out for the tappable "Enable Progression" prompt.
        await wrapper.find('button[aria-label="Intensity theme — locked"]').trigger('click')
        await wrapper.vm.$nextTick()

        const overlay = wrapper.find('.badgePreviewOverlayAction')
        expect(overlay.text()).toContain('Enable Progression')
        expect(overlay.attributes('role')).toBe('button')
        expect(overlay.attributes('tabindex')).toBe('0')
        // The cursor moved out of an inline style and into the class.
        expect(overlay.attributes('style')).toBeUndefined()

        await overlay.trigger(`keydown.${key}`)
        await assertScrolledToToggle(wrapper)
      },
    )

    // The XP read-out shown when progression IS on does nothing, so it must not
    // claim to be a button or take a tab stop.
    it('leaves the non-interactive XP read-out out of the tab order', async () => {
      mockLockedThemes.value = ['fire']
      mockProgression.progressionEnabled = true
      const wrapper = await mountPage('theme')
      await wrapper.find('button[aria-label="Intensity theme — locked"]').trigger('click')
      await wrapper.vm.$nextTick()

      const overlay = wrapper.find('.badgePreviewOverlay')
      expect(overlay.text()).toContain('XP to unlock')
      expect(overlay.classes()).not.toContain('badgePreviewOverlayAction')
      expect(overlay.attributes('role')).toBeUndefined()
      expect(overlay.attributes('tabindex')).toBeUndefined()
    })
  })

  describe('experience toggles', () => {
    it('flips a haptics toggle through the preferences store', async () => {
      const wrapper = await mountPage('tabs')
      const toggle = wrapper.find('button[aria-labelledby="settings-haptics-label"]')
      expect(toggle.attributes('role')).toBe('switch')
      expect(toggle.attributes('aria-checked')).toBe('true')
      await toggle.trigger('click')
      expect(mockSetExperienceFlag).toHaveBeenCalledWith('haptics', false)
      expect(mockLogEvent).toHaveBeenCalledWith('experience_toggle', { key: 'haptics', enabled: false })
    })

    it('flips PR celebrations off through the store', async () => {
      const wrapper = await mountPage('tabs')
      await wrapper.find('button[aria-labelledby="settings-celebrations-label"]').trigger('click')
      expect(mockSetExperienceFlag).toHaveBeenCalledWith('prCelebrations', false)
    })

    it('enables the rest timer via the composable ref', async () => {
      const wrapper = mountSheet()
      await wrapper.find('button[aria-labelledby="settings-rest-timer-label"]').trigger('click')
      expect(mockRestTimerEnabled.value).toBe(true)
    })
  })

  describe('feature toggles', () => {
    it('toggles a feature tab through the preferences store', async () => {
      const wrapper = await mountPage('tabs')
      await wrapper.find('button[aria-labelledby="settings-feature-calendar-label"]').trigger('click')
      expect(mockToggleFeature).toHaveBeenCalledWith('calendar')
    })

    it('disables the last-enabled feature toggle to guarantee one tab stays on', async () => {
      mockPrefs.features = { workouts: true, calendar: false, weight: false }
      mockPrefs.enabledCount = 1
      const wrapper = await mountPage('tabs')
      const workoutsToggle = wrapper.find('button[aria-labelledby="settings-feature-workouts-label"]')
      expect(workoutsToggle.attributes('disabled')).toBeDefined()
    })
  })

  describe('filters', () => {
    it('writes the warmup threshold back to the store on range input', async () => {
      const wrapper = await mountPage('logging')
      const range = wrapper.find('input.settingsRange')
      ;(range.element as HTMLInputElement).value = '60'
      await range.trigger('input')
      expect(mockSetWarmupThreshold).toHaveBeenCalledWith(0.6)
    })
  })

  describe('intensity presets', () => {
    it('renders a stepper row per configured preset', async () => {
      const wrapper = await mountPage('logging')
      expect(wrapper.findAll('.settingsPresetRow')).toHaveLength(5)
    })

    it('adds a preset through the store when + Add preset is tapped', async () => {
      const wrapper = await mountPage('logging')
      await wrapper.find('.settingsPresetAdd').trigger('click')
      expect(mockSetIntensityPresets).toHaveBeenCalled()
    })

    it('deletes a preset through the store', async () => {
      const wrapper = await mountPage('logging')
      await wrapper.find('.settingsPresetDelete').trigger('click')
      expect(mockSetIntensityPresets).toHaveBeenCalled()
    })
  })

  // #1272 — a lifter deep in a cut can't beat a peak-bulk PR, so this group
  // chooses what "your best" is measured against. The two controls interact
  // (the manual anchor still shadows the window when it is the later of the
  // two), so the hint has to state the resolved answer, not just echo the mode.
  describe('strength baseline mode (#1272)', () => {
    function segment(wrapper: VueWrapper, label: string) {
      return wrapper.findAll('.settingsSegmentBtn').find(b => b.text() === label)
    }

    it('defaults to Lifetime and hides the recent-window stepper', async () => {
      const wrapper = await mountPage('records')
      expect(segment(wrapper, 'Lifetime')!.attributes('aria-pressed')).toBe('true')
      expect(segment(wrapper, 'Recent')!.attributes('aria-pressed')).toBe('false')
      expect(wrapper.find('button[aria-label="Lengthen recent window"]').exists()).toBe(false)
    })

    it('switches the mode through the composable and logs the change', async () => {
      const wrapper = await mountPage('records')
      await segment(wrapper, 'Recent')!.trigger('click')
      expect(mockSetStrengthBaselineMode).toHaveBeenCalledWith('recent')
      expect(mockLogEvent).toHaveBeenCalledWith('strength_baseline_mode', { mode: 'recent' })
    })

    it('reveals the window stepper only in recent mode', async () => {
      const wrapper = await mountPage('records')
      await segment(wrapper, 'Recent')!.trigger('click')
      expect(wrapper.find('button[aria-label="Lengthen recent window"]').exists()).toBe(true)
      expect(wrapper.text()).toContain('8 weeks')
    })

    it('steps the window by whole increments through the composable', async () => {
      mockStrengthBaselineMode.value = 'recent'
      const wrapper = await mountPage('records')
      await wrapper.find('button[aria-label="Lengthen recent window"]').trigger('click')
      expect(mockSetRecentBaselineWeeks).toHaveBeenCalledWith(10)
      await wrapper.find('button[aria-label="Shorten recent window"]').trigger('click')
      expect(mockSetRecentBaselineWeeks).toHaveBeenLastCalledWith(8)
    })

    it('disables the stepper at each end of the range', async () => {
      mockStrengthBaselineMode.value = 'recent'
      mockRecentBaselineWeeks.value = 2
      const wrapper = await mountPage('records')
      expect(wrapper.find('button[aria-label="Shorten recent window"]').attributes('disabled')).toBeDefined()
      mockRecentBaselineWeeks.value = 26
      await nextTick()
      expect(wrapper.find('button[aria-label="Lengthen recent window"]').attributes('disabled')).toBeDefined()
    })

    it('states the baseline actually in force, not just the mode', async () => {
      const wrapper = await mountPage('records')
      expect(wrapper.text()).toContain('Your best ever')

      mockPrBaselineAnchor.value = '2025-01-01'
      await nextTick()
      expect(wrapper.text()).toContain('Your best since')

      mockStrengthBaselineMode.value = 'recent'
      await nextTick()
      // The 2025 anchor is far outside the 8-week window, so the window wins.
      expect(wrapper.text()).toContain('Your best in the last 8 weeks')
    })

    it('reports the anchor, not the window, when a fresh block is the tighter floor', async () => {
      mockStrengthBaselineMode.value = 'recent'
      // 10 days before MOCK_TODAY — newer than the 8-week window start, so the
      // effective window is shorter than the stepper says and the copy must not
      // claim "the last 8 weeks".
      mockPrBaselineAnchor.value = '2026-08-20'
      const wrapper = await mountPage('records')
      expect(wrapper.text()).toContain('newer than the 8-week window')
      expect(wrapper.text()).not.toContain('Your best in the last 8 weeks')
    })

    it('does not label an unset anchor "All time" while a recent window is in force', async () => {
      const wrapper = await mountPage('records')
      expect(wrapper.text()).toContain('All time')

      mockStrengthBaselineMode.value = 'recent'
      await nextTick()
      expect(wrapper.text()).not.toContain('All time')
      expect(wrapper.text()).toContain('Not set')
    })

    it('binds the date input to the raw anchor, not the resolved baseline', async () => {
      mockStrengthBaselineMode.value = 'recent'
      const wrapper = await mountPage('records')
      // Recent mode resolves to a rolling window; the input must keep showing
      // the user's own anchor (empty here) so editing it doesn't silently
      // overwrite it with a derived date.
      const input = wrapper.find('input[aria-label="PR baseline date"]')
      expect(input.attributes('value')).toBe('')
      expect(wrapper.find('button[aria-label="Clear PR baseline (use all time)"]').exists()).toBe(false)

      mockPrBaselineAnchor.value = '2026-01-01'
      await nextTick()
      expect(wrapper.find('input[aria-label="PR baseline date"]').attributes('value')).toBe('2026-01-01')
    })
  })

  describe('weight goal', () => {
    it('sets the goal direction through the store', async () => {
      const wrapper = await mountPage('goals')
      const gainBtn = wrapper.findAll('.settingsSegmentBtn').find(b => b.text() === 'Gaining')
      await gainBtn!.trigger('click')
      expect(mockSetWeightGoalDirection).toHaveBeenCalledWith('gain')
    })
  })

  describe('data section', () => {
    it('renders export, import, and report controls', async () => {
      const wrapper = await mountPage('data')
      expect(wrapper.find('button[aria-label="Export data as CSV"]').exists()).toBe(true)
      expect(wrapper.find('button[aria-label="Export data as JSON"]').exists()).toBe(true)
      expect(wrapper.find('button[aria-label="Import workout data from CSV"]').exists()).toBe(true)
      expect(wrapper.find('.exportBtnPrimary').text()).toBe('Generate training report')
    })

    it('switches the active report period on tap', async () => {
      const wrapper = await mountPage('data')
      await wrapper.find('button[aria-label="year training report"]').trigger('click')
      // Re-query after the re-render — the held wrapper node goes stale.
      expect(wrapper.find('button[aria-label="year training report"]').attributes('aria-pressed')).toBe('true')
    })

    // LIFT-1526: the handler used to build the import itself with
    // `addExercise(…, { sync: false })`, which stamps onboarding `sample` on
    // every exercise it creates, so no imported history ever reached the
    // server. It must hand the whole file to the store's import action instead.
    it('hands an imported CSV to the store as synced history, not sample data (LIFT-1526)', async () => {
      const csv = [
        'Date,Workout Name,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE',
        '2026-03-02,Push,Bench Press (Barbell),1,185,5,,,,,8',
        '2026-03-02,Push,Bench Press (Barbell),2,185,5,,,,,',
        '2026-03-04,Legs,Squat (Barbell),1,225,5,,,,,',
      ].join('\n')
      const wrapper = await mountPage('data')
      const input = wrapper.find('input[type="file"]')
      Object.defineProperty(input.element, 'files', {
        value: [new File([csv], 'strong.csv', { type: 'text/csv' })],
        configurable: true,
      })
      await input.trigger('change')
      await vi.waitFor(() => expect(mockWorkoutStore.importHistory).toHaveBeenCalledTimes(1))

      const [imported] = mockWorkoutStore.importHistory.mock.calls[0] as [{ name: string; sets: unknown[] }[]]
      expect(imported.map(e => [e.name, e.sets.length])).toEqual([['Bench Press (Barbell)', 2], ['Squat (Barbell)', 1]])
      expect(mockWorkoutStore.addExercise).not.toHaveBeenCalled()
      expect(mockWorkoutStore.logSet).not.toHaveBeenCalled()
      await nextTick()
      expect(wrapper.find('.settingsImportSuccess').text()).toBe('Imported 2 exercises with 3 sets (strong)')
    })
  })

  describe('gym manager modal', () => {
    it('opens the gym manager when Gyms is tapped', async () => {
      const wrapper = mountSheet()
      expect(wrapper.find('.gym-stub').attributes('data-open')).toBe('false')
      const manageBtn = wrapper.findAll('.settingsRowBtn').find(b => b.text().startsWith('Gyms'))
      expect(manageBtn).toBeTruthy()
      await manageBtn!.trigger('click')
      expect(wrapper.find('.gym-stub').attributes('data-open')).toBe('true')
    })
  })

  describe('exercise manager modal (#1252)', () => {
    it('opens the exercise manager when Exercises is tapped', async () => {
      const wrapper = mountSheet()
      expect(wrapper.find('.exercise-stub').attributes('data-open')).toBe('false')
      const manageBtn = wrapper.findAll('.settingsRowBtn').find(b => b.text().startsWith('Exercises'))
      expect(manageBtn).toBeTruthy()
      await manageBtn!.trigger('click')
      expect(wrapper.find('.exercise-stub').attributes('data-open')).toBe('true')
    })

    it('feeds it the synced gym list and every known tag', () => {
      mockPrefs.gyms = ['Gym A', 'Gym B']
      mockWorkoutStore.allTags = ['Chest', 'Triceps']
      const wrapper = mountSheet()
      const stub = wrapper.find('.exercise-stub')
      expect(stub.attributes('data-gyms')).toBe('Gym A,Gym B')
      expect(stub.attributes('data-tags')).toBe('Chest,Triceps')
    })

    it('routes tag toggles to the store and gym toggles to useGymActions', async () => {
      const wrapper = mountSheet()
      const stub = wrapper.findComponent(ExerciseManagerModalStub)
      stub.vm.$emit('toggle-exercise-tag', 'e1', 'Chest')
      stub.vm.$emit('toggle-exercise-gym', 'e1', 'Gym A')
      await wrapper.vm.$nextTick()
      expect(mockToggleExerciseTag).toHaveBeenCalledWith('e1', 'Chest')
      expect(mockToggleExerciseGym).toHaveBeenCalledWith('e1', 'Gym A')
    })
  })

  describe('legal + danger surfaces', () => {
    it('opens the privacy policy view', async () => {
      const wrapper = await mountPage('data')
      const privacyBtn = wrapper.findAll('.settingsRowBtn').find(b => b.text() === 'Privacy Policy')
      await privacyBtn!.trigger('click')
      expect(wrapper.find('.legal-stub').attributes('data-view')).toBe('privacy')
    })

    it('opens the terms of service view', async () => {
      const wrapper = await mountPage('data')
      const termsBtn = wrapper.findAll('.settingsRowBtn').find(b => b.text() === 'Terms of Service')
      await termsBtn!.trigger('click')
      expect(wrapper.find('.legal-stub').attributes('data-view')).toBe('terms')
    })

    it('confirms sign out and emits sign-out + close', async () => {
      const wrapper = await mountPage('account')
      await wrapper.find('.settingsSignOut').trigger('click')
      const confirmBtn = wrapper.find('.confirmBtnConfirm')
      expect(confirmBtn.exists()).toBe(true)
      await confirmBtn.trigger('click')
      expect(wrapper.emitted('sign-out')).toBeTruthy()
      expect(wrapper.emitted('update:modelValue')?.some(e => e[0] === false)).toBe(true)
    })

    it('opens the delete-account confirmation dialog', async () => {
      const wrapper = await mountPage('account')
      await wrapper.find('.settingsDeleteAccount').trigger('click')
      expect(wrapper.find('.deleteConfirmSheet').exists()).toBe(true)
      expect(mockLogEvent).toHaveBeenCalledWith('delete_account_opened')
    })
  })

  // ── Guest copy (LIFT-1310) ───────────────────────────────────────
  // The BEHAVIOUR already forked for a guest — App.vue routes their sign-out to
  // exitGuestMode() (data intact) and LIFT-1301 skips the server stages of
  // deleteAccount() — but this sheet had no `isGuest` conditional anywhere, so
  // every account-shaped string named something a guest does not have. Two of
  // them were affirmatively false: "You will not be able to sign back in" (a
  // guest lands on the auth gate and can tap "Continue as guest" again), and
  // "Synced over encrypted HTTPS" (nothing a guest logs ever leaves the device
  // — the app's own guest banner says the opposite on the tab behind this one).
  //
  // Nothing caught it because this file had never mounted the sheet as a guest,
  // the same blind spot that let LIFT-1301 ship: useAuth.test.ts's deleteAccount
  // block only ever called devSignIn(). Each assertion below is paired with its
  // signed-in twin, since a fork is only pinned from both sides.
  describe('guest mode copy (LIFT-1310)', () => {
    it('offers to exit guest mode rather than sign out of a session', async () => {
      continueAsGuest()
      expect((await mountPage('account')).find('.settingsSignOut').text()).toBe('Exit Guest Mode')
    })

    it('still says Sign Out for a real session', async () => {
      signIn()
      expect((await mountPage('account')).find('.settingsSignOut').text()).toBe('Sign Out')
    })

    it('promises the guest their workouts survive leaving', async () => {
      continueAsGuest()
      const wrapper = await mountPage('account')
      await wrapper.find('.settingsSignOut').trigger('click')
      expect(wrapper.find('#confirm-msg').text())
        .toBe('Exit guest mode? Your workouts stay on this device.')
    })

    it('keeps the bare Sign out? confirm for a real session', async () => {
      signIn()
      const wrapper = await mountPage('account')
      await wrapper.find('.settingsSignOut').trigger('click')
      expect(wrapper.find('#confirm-msg').text()).toBe('Sign out?')
    })

    it('leaves the sign-out emit untouched — App.vue owns the guest fork', async () => {
      continueAsGuest()
      const wrapper = await mountPage('account')
      await wrapper.find('.settingsSignOut').trigger('click')
      await wrapper.find('.confirmBtnConfirm').trigger('click')
      expect(wrapper.emitted('sign-out')).toBeTruthy()
      expect(wrapper.emitted('update:modelValue')?.some(e => e[0] === false)).toBe(true)
    })

    it('names the danger-zone row for what it deletes, not an account', async () => {
      continueAsGuest()
      expect((await mountPage('account')).find('.settingsDeleteAccount .settingsLabel').text())
        .toBe('Delete All Data')
    })

    it('still names it Delete Account for a real session', async () => {
      signIn()
      expect((await mountPage('account')).find('.settingsDeleteAccount .settingsLabel').text())
        .toBe('Delete Account')
    })

    it('drops the account and sign-back-in clauses from the delete dialog', async () => {
      continueAsGuest()
      const wrapper = await mountPage('account')
      await wrapper.find('.settingsDeleteAccount').trigger('click')
      expect(wrapper.find('.deleteConfirmTitle').text()).toBe('Delete All Data')
      const desc = wrapper.find('.deleteConfirmDesc').text()
      expect(desc).not.toMatch(/account/i)
      expect(desc).not.toMatch(/sign back in/i)
      // The irreversibility is the part that IS true for a guest — keep it.
      expect(desc).toMatch(/cannot be undone/i)
      expect(desc).toMatch(/from this device/i)
    })

    // The title is the alertdialog's accessible name (aria-labelledby), so a
    // drift from the row would announce a different action than the one just
    // tapped. Both now read from one computed — this pins that they agree.
    it('announces the dialog with the same label as the row that opened it', async () => {
      continueAsGuest()
      const guest = await mountPage('account')
      await guest.find('.settingsDeleteAccount').trigger('click')
      expect(guest.find('.deleteConfirmTitle').text())
        .toBe(guest.find('.settingsDeleteAccount .settingsLabel').text())
      guest.unmount()

      signIn()
      const member = await mountPage('account')
      await member.find('.settingsDeleteAccount').trigger('click')
      expect(member.find('.deleteConfirmTitle').text())
        .toBe(member.find('.settingsDeleteAccount .settingsLabel').text())
    })

    it('keeps the account wording in the delete dialog for a real session', async () => {
      signIn()
      const wrapper = await mountPage('account')
      await wrapper.find('.settingsDeleteAccount').trigger('click')
      expect(wrapper.find('.deleteConfirmTitle').text()).toBe('Delete Account')
      expect(wrapper.find('.deleteConfirmDesc').text()).toMatch(/not be able to sign back in/i)
    })

    // The gate stays for a guest deliberately: this is the ONLY path a guest has
    // to erase their device, and it is exactly as irreversible as an account
    // deletion. Softer copy must not become a softer confirmation.
    it('holds a guest to the same DELETE-to-confirm gate', async () => {
      continueAsGuest()
      const wrapper = await mountPage('account')
      await wrapper.find('.settingsDeleteAccount').trigger('click')
      const deleteBtn = wrapper.find('.deleteConfirmBtn')
      expect(deleteBtn.attributes('disabled')).toBeDefined()

      await wrapper.find('.deleteConfirmInput').setValue('delete')
      expect(wrapper.find('.deleteConfirmBtn').attributes('disabled')).toBeDefined()

      await wrapper.find('.deleteConfirmInput').setValue('DELETE')
      expect(wrapper.find('.deleteConfirmBtn').attributes('disabled')).toBeUndefined()
      await wrapper.find('.deleteConfirmBtn').trigger('click')
      expect(mockDeleteAccount).toHaveBeenCalled()
    })

    it('does not claim a guest is synced — the sentinel user is truthy', async () => {
      continueAsGuest()
      const rows = (await mountPage('data')).findAll('.privacyText').map(r => r.text())
      expect(rows).toContain('Sign in to sync across devices')
      expect(rows).not.toContain('Synced over encrypted HTTPS')
    })

    it('does claim sync for a real session', async () => {
      signIn()
      const rows = (await mountPage('data')).findAll('.privacyText').map(r => r.text())
      expect(rows).toContain('Synced over encrypted HTTPS')
    })
  })

  // ── Close path ───────────────────────────────────────────────────
  // Regression: closeSettings() used to emit the close from a bare one-shot
  // `animationend` listener, so `modelValue` only cleared if that event
  // arrived. Background the PWA mid-close (iOS freezes animations on a hidden
  // page) and it never did — App's `settingsOpen` stayed true with the sheet
  // parked off-screen by `animation-fill-mode: forwards`, and the gear button
  // (`settingsOpen ? closeSettings() : (settingsOpen = true)`) could only ever
  // re-enter closeSettings(). Re-adding an already-present class does not
  // restart a CSS animation, so no further event was coming: settings refused
  // to open until a full reload.
  //
  // These were never caught because the only close assertion in this suite went
  // through the sign-out path, which emits synchronously — and jsdom never
  // dispatches `animationend` on its own, so an animation-gated state change is
  // invisible to the suite by construction. Each test below drives that event
  // explicitly (or withholds it) to pin the contract.
  describe('closing', () => {
    /** jsdom's AnimationEvent support is patchy — build the event by hand. */
    function animationEnd(animationName: string): Event {
      const e = new Event('animationend', { bubbles: true })
      Object.defineProperty(e, 'animationName', { value: animationName })
      return e
    }
    const close = (wrapper: VueWrapper) =>
      (wrapper.vm as unknown as { closeSettings: () => void }).closeSettings()
    const closeEmits = (wrapper: VueWrapper) =>
      (wrapper.emitted('update:modelValue') ?? []).filter(e => e[0] === false)

    afterEach(() => {
      vi.useRealTimers()
    })

    it('still closes when animationend never fires', () => {
      vi.useFakeTimers()
      const wrapper = mountSheet()
      close(wrapper)
      // The animation is never allowed to complete — the sheet must not be
      // able to strand the app in a permanently-open state.
      expect(closeEmits(wrapper)).toHaveLength(0)
      vi.advanceTimersByTime(250)
      expect(closeEmits(wrapper)).toHaveLength(1)
    })

    it('closes as soon as the slide-down animation ends, and only once', () => {
      vi.useFakeTimers()
      const wrapper = mountSheet()
      const sheet = wrapper.find('.settingsSheet').element
      close(wrapper)
      expect(sheet.classList.contains('settingsSheetClosing')).toBe(true)

      sheet.dispatchEvent(animationEnd('sheetSlideDown'))
      expect(closeEmits(wrapper)).toHaveLength(1)

      // The fallback timer must not fire a second close behind the event.
      vi.advanceTimersByTime(500)
      expect(closeEmits(wrapper)).toHaveLength(1)
    })

    it('ignores animationend bubbling up from a descendant', () => {
      vi.useFakeTimers()
      const wrapper = mountSheet()
      const sheet = wrapper.find('.settingsSheet').element
      close(wrapper)

      // `animationend` bubbles: any animated descendant inside the sheet would
      // otherwise satisfy the one-shot listener and close it out from under the
      // user, mid slide-down.
      const descendant = sheet.querySelector('.settingsScrollBody')!
      descendant.dispatchEvent(animationEnd('sheetSlideDown'))
      expect(closeEmits(wrapper)).toHaveLength(0)

      // A different animation on the sheet itself is likewise not our cue.
      sheet.dispatchEvent(animationEnd('sheetSlideUp'))
      expect(closeEmits(wrapper)).toHaveLength(0)

      sheet.dispatchEvent(animationEnd('sheetSlideDown'))
      expect(closeEmits(wrapper)).toHaveLength(1)
    })

    it('is idempotent while a close is already in flight', () => {
      vi.useFakeTimers()
      const wrapper = mountSheet()
      const sheet = wrapper.find('.settingsSheet').element
      // Tapping the gear repeatedly during the 150ms animation must not queue
      // extra closes — `classList.add` of a present class does not restart the
      // animation, so re-registering listeners would strand them.
      close(wrapper)
      close(wrapper)
      close(wrapper)
      sheet.dispatchEvent(animationEnd('sheetSlideDown'))
      vi.advanceTimersByTime(500)
      expect(closeEmits(wrapper)).toHaveLength(1)
    })

    it('closes immediately when the sheet element was never captured', () => {
      const wrapper = mountSheet(false)
      // modelValue false → no sheet element, so there is nothing to animate.
      // (Guarded early-return; the close is a no-op rather than a strand.)
      close(wrapper)
      expect(closeEmits(wrapper)).toHaveLength(0)
    })
  })

  describe('supporter funnel (LIFT-906)', () => {
    it('does not log an impression until the Support group scrolls into view', async () => {
      // Opening Settings is not seeing the CTAs, and neither is mounting their
      // page: the impression waits for the group to enter the viewport.
      await mountPage('support')
      await nextTick()
      expect(mockSupportFunnel).not.toHaveBeenCalled()

      // The visibility observer for the Support group is the latest one armed.
      lastIntersectionObserver().trigger(true)
      expect(mockSupportFunnel).toHaveBeenCalledWith('impression')
      expect(mockSupportFunnel).toHaveBeenCalledTimes(1)
    })

    it('logs the impression only once even if the group re-enters view', async () => {
      await mountPage('support')
      await nextTick()
      const observer = lastIntersectionObserver()
      observer.trigger(true)
      observer.trigger(true) // scrolled away and back within the same open
      expect(mockSupportFunnel).toHaveBeenCalledTimes(1)
    })

    it('logs no impression when mounted closed', async () => {
      mountSheet(false)
      await nextTick()
      expect(mockIntersectionObservers).toHaveLength(0)
      expect(mockSupportFunnel).not.toHaveBeenCalled()
    })

    it('taps still report the CTA regardless of the impression gate', async () => {
      const wrapper = await mountPage('support')
      wrapper.find('a[href="https://github.com/sponsors/aschung212"]').trigger('click')
      expect(mockSupportFunnel).toHaveBeenCalledWith('tap', { cta: 'github_sponsors' })
    })
  })

  describe('App Review: payment links and contact', () => {
    afterEach(() => { mockPlatform.native = false })
    const outsideLinks = (w: VueWrapper) =>
      w.findAll('a[href^="http"]').map(a => a.attributes('href'))

    it('native: no link leaves the app for a payment page (3.1.1)', async () => {
      mockPlatform.native = true
      const wrapper = await mountPage('support')
      expect(outsideLinks(wrapper)).toEqual([])
      expect(wrapper.text()).not.toMatch(/Sponsor|Buy Me a Coffee|Your support covers/)
    })

    it('web: both support links stay', async () => {
      expect(outsideLinks(await mountPage('support'))).toHaveLength(2)
    })

    it.each([true, false])('offers Contact Support (native: %s) (1.5)', async (native) => {
      mockPlatform.native = native
      expect((await mountPage('support')).find('a[href^="mailto:"]').text()).toContain('Contact Support')
    })
  })

  describe('support-funding transparency (LIFT-1203)', () => {
    it('states what supporter dollars fund alongside the CTAs', async () => {
      const wrapper = await mountPage('support')
      const note = wrapper.find('.settingsGroupNote')
      expect(note.exists()).toBe(true)
      const text = note.text()
      expect(text).toContain('AI Coach')
      expect(text).toContain('sync server')
      // Reinforces the existing "no ads / no data sales" trust promise.
      expect(text).toMatch(/ad-free/i)
      expect(text).toMatch(/never sells your data/i)
    })
  })

  // ── Background-scroll lock (#830) ────────────────────────────────
  //
  // The settings sheet is a full-screen bottom sheet, but it used raw
  // useFocusTrap and never took the lock at all — the page stayed scrollable
  // behind it. It now goes through useModal, so it participates in the SAME
  // reference count as every other modal instead of owning a boolean.
  describe('app icon picker gating (#1423)', () => {
    afterEach(() => {
      mockAppIconPluginAvailable.value = false
      mockSetNativeAppIcon.mockClear()
    })

    it('does not render the picker, or touch the bridge, while the AppIcon plugin is absent', async () => {
      const w = await mountPage('theme')
      await nextTick()
      expect(w.text()).not.toContain('App Icon')
      expect(mockSetNativeAppIcon).not.toHaveBeenCalled()
    })

    it('renders the picker and applies the stored icon once the plugin is registered', async () => {
      mockAppIconPluginAvailable.value = true
      const w = await mountPage('theme')
      await nextTick()
      expect(w.text()).toContain('App Icon')
      expect(mockSetNativeAppIcon).toHaveBeenCalled()
    })
  })

  describe('Apple Health sync (#1420)', () => {
    beforeEach(() => {
      mockHealthSync.isSupported = true
      mockHealthSync.enabled.value = false
      mockHealthSync.status.value = 'idle'
      mockHealthSync.busy.value = false
      mockHealthSync.pendingCount.value = 0
      mockHealthSync.lastSyncedAt.value = null
      mockHealthSync.enable.mockClear()
      mockHealthSync.disable.mockClear()
      mockHealthSync.syncNow.mockClear()
    })
    afterEach(() => {
      mockHealthSync.isSupported = false
    })

    const group = (w: VueWrapper) =>
      w.findAll('.settingsGroup').find(g => g.find('.settingsHeader').exists() && g.find('.settingsHeader').text() === 'Apple Health')
    const healthSwitch = (w: VueWrapper) => w.find('[role="switch"][aria-labelledby="health-sync-label"]')

    it('is absent off the native iOS shell — the PWA path is the Weight-tab CSV export', async () => {
      mockHealthSync.isSupported = false
      const w = await mountPage('data')
      expect(group(w)).toBeUndefined()
      expect(healthSwitch(w).exists()).toBe(false)
    })

    it('renders a switch whose accessible name is its visible label (LIFT-1308)', async () => {
      const w = await mountPage('data')
      expect(group(w)).toBeDefined()
      const sw = healthSwitch(w)
      expect(sw.exists()).toBe(true)
      expect(sw.attributes('aria-checked')).toBe('false')
      expect(w.find('#health-sync-label').text()).toBe('Sync bodyweight')
      // Honest copy about the write-once contract lives beside the switch.
      expect(group(w)!.text()).toContain('Edits and deletions stay in Logbook')
    })

    it('turning it on asks the composable to enable; turning it off disables', async () => {
      const w = await mountPage('data')
      await healthSwitch(w).trigger('click')
      expect(mockHealthSync.enable).toHaveBeenCalledTimes(1)
      expect(mockHealthSync.disable).not.toHaveBeenCalled()

      mockHealthSync.enabled.value = true
      await nextTick()
      expect(healthSwitch(w).attributes('aria-checked')).toBe('true')
      await healthSwitch(w).trigger('click')
      expect(mockHealthSync.disable).toHaveBeenCalledTimes(1)
      expect(mockHealthSync.enable).toHaveBeenCalledTimes(1)
    })

    it('ignores taps while a sync is running', async () => {
      mockHealthSync.enabled.value = true
      mockHealthSync.busy.value = true
      const w = await mountPage('data')
      await healthSwitch(w).trigger('click')
      expect(mockHealthSync.disable).not.toHaveBeenCalled()
      expect(mockHealthSync.enable).not.toHaveBeenCalled()
    })

    it('a denied prompt says where to turn access on, even with the switch still off', async () => {
      mockHealthSync.status.value = 'denied'
      const w = await mountPage('data')
      expect(group(w)!.find('[role="status"]').text()).toContain('Health app')
    })

    it('shows how many weigh-ins are waiting and offers Sync now, which runs a sync', async () => {
      mockHealthSync.enabled.value = true
      mockHealthSync.pendingCount.value = 3
      const w = await mountPage('data')
      expect(group(w)!.find('[role="status"]').text()).toBe('3 weigh-ins waiting')
      const btn = group(w)!.findAll('button').find(b => b.text() === 'Sync now')
      expect(btn).toBeDefined()
      await btn!.trigger('click')
      expect(mockHealthSync.syncNow).toHaveBeenCalledTimes(1)

      mockHealthSync.pendingCount.value = 1
      await nextTick()
      expect(group(w)!.find('[role="status"]').text()).toBe('1 weigh-in waiting')
    })

    it('reads "Up to date" with no button once everything is written', async () => {
      mockHealthSync.enabled.value = true
      mockHealthSync.lastSyncedAt.value = '2026-09-15T12:00:00.000Z'
      const w = await mountPage('data')
      expect(group(w)!.find('[role="status"]').text()).toMatch(/^Up to date · synced /)
      expect(group(w)!.findAll('button').some(b => b.text() === 'Sync now')).toBe(false)
    })

    it('a failed run offers Sync now to retry', async () => {
      mockHealthSync.enabled.value = true
      mockHealthSync.status.value = 'error'
      const w = await mountPage('data')
      expect(group(w)!.find('[role="status"]').text()).toContain('Sync now')
      expect(group(w)!.findAll('button').some(b => b.text() === 'Sync now')).toBe(true)
    })
  })

  describe('background-scroll lock (#830)', () => {
    const isLocked = () => document.documentElement.classList.contains('modal-open')

    // A stand-in for any other useModal-based surface (WorkoutTracker's log
    // sheet, CalendarView's set editor, …) holding the shared lock too.
    const ForeignModalHost = defineComponent({
      setup: () => ({ modal: useModal() }),
      template: '<div />',
    })
    type ForeignHost = { modal: ReturnType<typeof useModal> }
    const foreign = (w: VueWrapper) => (w.vm as unknown as ForeignHost).modal

    it('locks background scroll while the sheet is open', async () => {
      expect(isLocked()).toBe(false)
      // App.vue mounts this with `v-if="settingsOpen"` (#955), so the sheet
      // arrives already-open — the lock has to be taken on mount, not on a
      // false→true prop transition that never happens.
      const wrapper = mountSheet(true)
      expect(isLocked()).toBe(true)

      await wrapper.setProps({ modelValue: false })
      expect(isLocked()).toBe(false)
    })

    it('does not lock when it is mounted closed', () => {
      mountSheet(false)
      expect(isLocked()).toBe(false)
    })

    it('keeps the lock applied when it closes under another modal', async () => {
      const other = mount(ForeignModalHost)
      foreign(other).open()

      const wrapper = mountSheet(true)
      expect(isLocked()).toBe(true)

      await wrapper.setProps({ modelValue: false })
      // The regression this guards: a boolean `modal-open` toggle here would
      // unlock the background under the still-open foreign modal.
      expect(isLocked()).toBe(true)

      foreign(other).close()
      expect(isLocked()).toBe(false)
    })

    it('releases its lock on unmount — App.vue closes it by tearing it down', () => {
      const other = mount(ForeignModalHost)
      foreign(other).open()

      const wrapper = mountSheet(true)
      // `v-if="settingsOpen"` unmounts the sheet on close, so the prop watcher
      // never sees false — useModal's onUnmounted safety net is the only thing
      // that releases the lock on the real close path.
      wrapper.unmount()
      expect(isLocked()).toBe(true)

      foreign(other).close()
      expect(isLocked()).toBe(false)
    })
  })
  describe('Dev tools gate (#1425)', () => {
    // The dev tools are a lazily-imported chunk (DevToolsGroup.vue) behind the
    // BUILD flag, the LIFT-1123 shape. They used to be an inline group behind a
    // localhost/LAN hostname test, and the bundled Capacitor app is served from
    // capacitor://localhost — so every native install rendered Seed 80k XP /
    // Clear All Data in a production bundle. happy-dom's hostname is localhost
    // too, which is why every test in this file mounted WITH the tools and none
    // could see the defect: a regression test here must flip the BUILD flag.
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    const devTools = (w: VueWrapper) => w.find('.devToolsGrid')
    // The async chunk resolves a tick after mount.
    const settle = async () => { await flushPromises(); await flushPromises() }

    it('renders the dev tools on the Vite dev server (import.meta.env.DEV)', async () => {
      const w = mountSheet()
      await settle()
      expect(devTools(w).exists()).toBe(true)
      expect(w.text()).toContain('Seed 80k XP')
    })

    it('a production build renders NO dev tools even though the hostname is localhost (the native shell)', async () => {
      vi.stubEnv('DEV', false)
      vi.stubEnv('VITE_E2E', undefined)
      // The very hostname the old gate keyed on — and the one every real
      // iPhone has under capacitor://localhost.
      expect(window.location.hostname).toBe('localhost')
      const w = mountSheet()
      await settle()
      expect(devTools(w).exists()).toBe(false)
      expect(w.text()).not.toContain('Seed 80k XP')
      expect(w.text()).not.toContain('Clear All Data')
    })

    it('the e2e build keeps them (VITE_E2E), mirroring the AuthScreen dev sign-in gate', async () => {
      vi.stubEnv('DEV', false)
      vi.stubEnv('VITE_E2E', 'true')
      const w = mountSheet()
      await settle()
      expect(devTools(w).exists()).toBe(true)
    })
  })
})
