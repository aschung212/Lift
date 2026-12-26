<template>
  <Teleport to="body">
    <!-- Escape is stopped here so App.vue's global Escape shortcut (which closes
         the whole sheet) can't also run: inside a page it means "back". -->
    <div v-if="modelValue" class="settingsOverlay" @click.self="closeSettings" @keydown.escape.stop="onEscape">
      <div class="settingsSheet" :ref="onSettingsSheetMounted" :style="settingsSwipe.dragStyle()" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div class="sheetDragHandle" ref="settingsHandleEl" aria-hidden="true"><span class="sheetDragPill"></span></div>
        <div class="settingsNavBar">
          <button v-if="page" class="settingsNavBtn settingsNavBack" @click="goBack">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="20" height="20" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
            Settings
          </button>
          <h2 id="settings-title" ref="titleEl" class="settingsNavTitle" tabindex="-1">{{ pageTitle }}</h2>
          <button class="settingsNavBtn settingsNavDone" @click="closeSettings">Done</button>
        </div>
        <div ref="scrollBodyEl" class="settingsScrollBody">

          <!-- Root: the settings people change often are switches right here;
               everything else is one tap away behind a row that shows its value. -->
          <div v-if="!page" :class="['settingsPage', 'settingsPageRoot', { settingsPageFirst: !hasNavigated }]">
            <div class="settingsGroup">
              <SettingsNavRow
                label="Theme"
                :value="currentThemeLabel"
                data-settings-page="theme"
                @click="openPage('theme')"
              />
              <div class="settingsRow">
                <span class="settingsLabel">Mode</span>
                <div class="modeSegmented">
                  <button
                    v-for="m in (['light', 'auto', 'dark'] as const)"
                    :key="m"
                    :class="['modeSegBtn', { active: colorMode === m }]"
                    @click="setMode(m)"
                    :aria-label="m[0].toUpperCase() + m.slice(1) + ' mode'"
                    :aria-pressed="colorMode === m"
                  >{{ m[0].toUpperCase() + m.slice(1) }}</button>
                </div>
              </div>
              <div class="settingsRow">
                <span class="settingsLabel">Units</span>
                <div class="modeSegmented">
                  <button :class="['modeSegBtn', { active: weightUnit === 'lbs' }]" @click="weightUnit = 'lbs'" aria-label="Use pounds" :aria-pressed="weightUnit === 'lbs'">lbs</button>
                  <button :class="['modeSegBtn', { active: weightUnit === 'kg' }]" @click="weightUnit = 'kg'" aria-label="Use kilograms" :aria-pressed="weightUnit === 'kg'">kg</button>
                </div>
              </div>
              <div class="settingsRow">
                <div class="settingsLabelGroup">
                  <span id="settings-rest-timer-label" class="settingsLabel">Rest Timer</span>
                </div>
                <button
                  :class="['glassToggle', { on: restTimerEnabled }]"
                  @click="restTimerEnabled = !restTimerEnabled"
                  role="switch"
                  :aria-checked="restTimerEnabled"
                  aria-labelledby="settings-rest-timer-label"
                >
                  <span class="glassToggleThumb"></span>
                </button>
              </div>
              <div v-show="restTimerEnabled" class="settingsRow">
                <span id="settings-rest-autostart-label" class="settingsLabel settingsLabelIndented">Auto-start after logging</span>
                <button
                  :class="['glassToggle', { on: restTimerAutoStart }]"
                  @click="restTimerAutoStart = !restTimerAutoStart"
                  role="switch"
                  :aria-checked="restTimerAutoStart"
                  aria-labelledby="settings-rest-autostart-label"
                >
                  <span class="glassToggleThumb"></span>
                </button>
              </div>
              <div v-show="restTimerEnabled" class="settingsRow">
                <div class="settingsLabelGroup settingsLabelIndented">
                  <span id="settings-rest-notification-label" class="settingsLabel settingsLabelSecondary">Notify when done</span>
                  <span class="settingsHint">When app is in background</span>
                </div>
                <button
                  :class="['glassToggle', { on: prefs.experience.restTimerNotification }]"
                  @click="toggleExperience('restTimerNotification')"
                  role="switch"
                  :aria-checked="prefs.experience.restTimerNotification"
                  aria-labelledby="settings-rest-notification-label"
                >
                  <span class="glassToggleThumb"></span>
                </button>
              </div>
            </div>

            <div class="settingsGroup">
              <div class="settingsHeader">Training</div>
              <SettingsNavRow
                label="Exercises"
                :value="workoutStore.exercises.length || ''"
                opens-dialog
                @click="exerciseManagerOpen = true"
              ><path d="M6.5 6.5h11"/><path d="M6.5 17.5h11"/><rect x="2" y="9" width="4" height="6" rx="1"/><rect x="18" y="9" width="4" height="6" rx="1"/></SettingsNavRow>
              <SettingsNavRow
                label="Gyms"
                :value="prefs.gyms.length || ''"
                opens-dialog
                @click="gymManagerOpen = true"
              ><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></SettingsNavRow>
              <SettingsNavRow
                label="Goals"
                :value="goalsValue"
                data-settings-page="goals"
                @click="openPage('goals')"
              ><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></SettingsNavRow>
              <SettingsNavRow
                label="Personal Records"
                :value="recordsValue"
                data-settings-page="records"
                @click="openPage('records')"
              ><path d="M6 9H4a2 2 0 0 1-2-2V5h4M18 9h2a2 2 0 0 0 2-2V5h-4"/><path d="M6 3h12v7a6 6 0 0 1-12 0z"/><path d="M12 16v5M8 21h8"/></SettingsNavRow>
              <SettingsNavRow
                label="Logging"
                value="Warmups, presets"
                data-settings-page="logging"
                @click="openPage('logging')"
              ><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></SettingsNavRow>
            </div>

            <div class="settingsGroup">
              <div class="settingsHeader">App</div>
              <SettingsNavRow
                label="Tabs &amp; Feedback"
                value="Haptics, celebrations"
                data-settings-page="tabs"
                @click="openPage('tabs')"
              ><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 15h18M9 15v6M15 15v6"/></SettingsNavRow>
              <SettingsNavRow
                label="Data &amp; Privacy"
                value="Export, import, reports"
                data-settings-page="data"
                @click="openPage('data')"
              ><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.7-4 3-9 3s-9-1.3-9-3"/><path d="M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5"/></SettingsNavRow>
              <SettingsNavRow
                label="Share &amp; Support"
                data-settings-page="support"
                @click="openPage('support')"
              ><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.2l7.8-7.7 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></SettingsNavRow>
              <SettingsNavRow
                :label="accountLabel"
                :value="accountValue"
                data-settings-page="account"
                @click="openPage('account')"
              ><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></SettingsNavRow>
            </div>

            <!-- Dev tools — a separately-chunked component that only a dev-server
                 or e2e build ever imports (#1425); see DevToolsGroup in the script. -->
            <component :is="DevToolsGroup" v-if="DevToolsGroup" />
          </div>

          <div v-else :key="page ?? undefined" class="settingsPage">
            <ThemeSettings v-if="page === 'theme'" @open-progression="openProgression" />
            <GoalSettings v-else-if="page === 'goals'" :highlight-progression="highlightProgression" />
            <RecordSettings v-else-if="page === 'records'" @confirm="showConfirm" />
            <LoggingSettings v-else-if="page === 'logging'" />
            <TabsFeedbackSettings v-else-if="page === 'tabs'" />
            <DataSettings v-else-if="page === 'data'" />
            <SupportSettings v-else-if="page === 'support'" />
            <AccountSettings
              v-else-if="page === 'account'"
              @confirm="showConfirm"
              @close="emit('update:modelValue', false)"
              @sign-out="emit('sign-out')"
            />
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Exercise Manager (#1252) — the inverse view: one row per exercise -->
  <ExerciseManagerModal
    :open="exerciseManagerOpen"
    :exercises="liveExercises"
    :gyms="prefs.gyms"
    :all-tags="workoutStore.allTags"
    @close="exerciseManagerOpen = false"
    @toggle-exercise-gym="gymActions.toggleExerciseGym"
    @toggle-exercise-tag="workoutStore.toggleExerciseTag"
  />

  <!-- Gym Manager (#961) — same modal the workout tab's gym row opens -->
  <GymManagerModal
    :open="gymManagerOpen"
    :gyms="prefs.gyms"
    :exercises="liveExercises"
    @close="gymManagerOpen = false"
    @create-gym="gymActions.createGym"
    @rename-gym="gymActions.renameGym"
    @delete-gym="gymActions.deleteGym"
    @toggle-exercise-gym="gymActions.toggleExerciseGym"
  />

  <!-- Custom confirmation dialog (Capacitor-safe, no window.confirm) -->
  <Teleport to="body">
    <Transition name="undoToast">
      <div v-if="confirmDialog" class="confirmOverlay" @click.self="dismissConfirm" @keydown.escape.stop="dismissConfirm">
        <div class="confirmSheet" role="alertdialog" aria-modal="true" aria-labelledby="confirm-msg">
          <p id="confirm-msg" class="confirmMessage">{{ confirmDialog.message }}</p>
          <div class="confirmActions">
            <button class="confirmBtn confirmBtnCancel" @click="dismissConfirm">Cancel</button>
            <button class="confirmBtn confirmBtnConfirm" @click="acceptConfirm">Confirm</button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onUnmounted, defineAsyncComponent, type ComponentPublicInstance } from 'vue'
import { useTheme } from '../composables/useTheme'
import { useWeightUnit } from '../composables/useWeightUnit'
import { useRestTimer } from '../composables/useRestTimer'
import type { ThemeId } from '../lib/themes'
import { usePRBaseline } from '../composables/usePRBaseline'
import { useProgressionStore } from '../stores/progression'
import { getAppIcon, resolveAppIconId } from '../lib/appIcons'
import { setNativeAppIcon, isAppIconPluginAvailable } from '../lib/nativeAppIcon'
import { useAuth } from '../composables/useAuth'
import { useAnalytics } from '../composables/useAnalytics'
import { useExperienceToggle } from '../composables/useExperienceToggle'
import { usePreferencesStore } from '../stores/preferences'
import { useWorkoutStore } from '../stores/workout'
import { useSwipeToDismiss } from '../composables/useSwipeToDismiss'
import { useFocusTrap } from '../composables/useFocusTrap'
import { useModal } from '../composables/useModal'
import GymManagerModal from './GymManagerModal.vue'
import ExerciseManagerModal from './ExerciseManagerModal.vue'
import SettingsNavRow from './SettingsNavRow.vue'
import ThemeSettings from '../views/settings/ThemeSettings.vue'
import GoalSettings from '../views/settings/GoalSettings.vue'
import RecordSettings from '../views/settings/RecordSettings.vue'
import LoggingSettings from '../views/settings/LoggingSettings.vue'
import TabsFeedbackSettings from '../views/settings/TabsFeedbackSettings.vue'
import DataSettings from '../views/settings/DataSettings.vue'
import SupportSettings from '../views/settings/SupportSettings.vue'
import AccountSettings from '../views/settings/AccountSettings.vue'
import { useGymActions } from '../composables/useGymActions'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  'sign-out': []
}>()

const { currentTheme, THEMES, colorMode, isThemeUnlocked } = useTheme()
const { restTimerEnabled, restTimerAutoStart } = useRestTimer()
const { weightUnit } = useWeightUnit()
const { prBaselineDate, prBaselineAnchor, strengthBaselineMode, recentBaselineWeeks } = usePRBaseline()
const progressionStore = useProgressionStore()
const { user, isGuest } = useAuth()
const { logEvent } = useAnalytics()
const { toggleExperience } = useExperienceToggle()
const prefs = usePreferencesStore()
const workoutStore = useWorkoutStore()

// ── Gym manager (#961) ──────────────────────────────────────────
const gymManagerOpen = ref(false)
const gymActions = useGymActions()
// Fresh-identity exercises for the manager checklist (#963): the workout
// store mutates in place behind a shallowRef, so binding the raw array would
// freeze the modal's checkmarks/counts while open (see WorkoutTracker's
// liveExercises for the full story).
const liveExercises = computed(() => [...workoutStore.exercises])

// ── Exercise manager (#1252) ────────────────────────────────────
// Shares gymActions + liveExercises with the gym manager above; tag toggles go
// straight to the store, which owns that primitive (see toggleExerciseTag).
const exerciseManagerOpen = ref(false)

// ── Pages ──────────────────────────────────────────────────────
//
// Settings is a root list plus one level of pages inside the SAME sheet. Each
// setting lives in exactly one place; the root row shows its current value so a
// lifter can read most settings without opening anything.
type SettingsPage = 'theme' | 'goals' | 'records' | 'logging' | 'tabs' | 'data' | 'support' | 'account'

const page = ref<SettingsPage | null>(null)
const titleEl = ref<HTMLElement | null>(null)
const scrollBodyEl = ref<HTMLElement | null>(null)
const highlightProgression = ref(false)
const hasNavigated = ref(false)
let rootScrollTop = 0

// "Account" names something a guest doesn't have (LIFT-1310). `user` is truthy
// for a guest, so the fork is on `isGuest`.
const accountLabel = computed(() => (isGuest.value ? 'Guest Mode' : 'Account'))
const accountValue = computed(() => (isGuest.value ? 'On this device only' : user.value?.email ?? ''))

const pageTitle = computed(() => {
  switch (page.value) {
    case null: return 'Settings'
    case 'theme': return 'Theme'
    case 'goals': return 'Goals'
    case 'records': return 'Personal Records'
    case 'logging': return 'Logging'
    case 'tabs': return 'Tabs & Feedback'
    case 'data': return 'Data & Privacy'
    case 'support': return 'Share & Support'
    case 'account': return accountLabel.value
  }
  return 'Settings'
})

const currentThemeLabel = computed(() => THEMES.find(t => t.id === currentTheme.value)?.label ?? '')

const goalsValue = computed(() => {
  if (!progressionStore.progressionEnabled) return ''
  const days = progressionStore.pendingTargetChange ?? progressionStore.weeklyTarget
  return `${days} day${days === 1 ? '' : 's'} a week`
})

// Names the baseline actually in force, like the page's own hint: a training
// block newer than the recent window is the tighter floor and wins.
const recordsValue = computed(() => {
  const anchor = prBaselineAnchor.value
  if (anchor && prBaselineDate.value === anchor) {
    return `Since ${new Date(anchor + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
  }
  return strengthBaselineMode.value === 'recent' ? `Last ${recentBaselineWeeks.value} weeks` : 'Lifetime'
})

async function openPage(next: SettingsPage) {
  if (!page.value) rootScrollTop = scrollBodyEl.value?.scrollTop ?? 0
  page.value = next
  hasNavigated.value = true
  logEvent('settings_page_open', { page: next })
  await nextTick()
  if (scrollBodyEl.value) scrollBodyEl.value.scrollTop = 0
  // The control that was tapped is gone, so focus would fall to <body>: outside
  // the trap, and silent to a screen reader. The title announces the new page.
  titleEl.value?.focus({ preventScroll: true })
}

async function goBack() {
  const from = page.value
  page.value = null
  highlightProgression.value = false
  await nextTick()
  if (scrollBodyEl.value) scrollBodyEl.value.scrollTop = rootScrollTop
  scrollBodyEl.value
    ?.querySelector<HTMLElement>(`[data-settings-page="${from}"]`)
    ?.focus({ preventScroll: true })
}

/** A locked theme's prompt leads to the switch that unlocks it. */
function openProgression() {
  highlightProgression.value = true
  void openPage('goals')
}

function onEscape() {
  if (page.value) void goBack()
  else closeSettings()
}

// ── Native app icon ────────────────────────────────────────────
const unlockedThemeIds = computed<ThemeId[]>(() =>
  THEMES.filter(t => isThemeUnlocked(t.id)).map(t => t.id)
)

// Keep the native OS icon in sync with the stored preference. Runs on mount
// (immediate) so a preference synced from another device is applied, and on any
// change — including reverting to the default icon if its theme was re-locked by
// a progression/prestige reset (resolveAppIconId handles the fallback).
if (isAppIconPluginAvailable()) {
  watch(
    () => [prefs.appIcon, unlockedThemeIds.value.join(',')] as const,
    () => {
      const resolved = resolveAppIconId(prefs.appIcon, unlockedThemeIds.value)
      if (resolved !== prefs.appIcon) {
        prefs.setAppIcon(resolved) // reverts a now-locked icon; re-triggers this watcher
        return
      }
      void setNativeAppIcon(getAppIcon(resolved).nativeName)
    },
    { immediate: true }
  )
}
// ── Swipe-to-dismiss for settings sheet ────────────────────────
const settingsEl = ref<HTMLElement | null>(null)
const settingsHandleEl = ref<HTMLElement | null>(null)

const settingsSwipe = useSwipeToDismiss({
  threshold: 80,
  onDismiss: () => { emit('update:modelValue', false) },
})

// ── Modal lifecycle: useModal owns the lock + focus trap ───────
//
// The settings sheet is a full-screen bottom sheet, so the background must
// not stay scrollable underneath it — but this component never took the
// lock at all. It is taken here through useModal so it goes through the
// SAME reference count every other modal uses: a boolean `modal-open`
// toggle would strip the class out from under whichever other surface
// still had a modal open, and a scrollable background under a
// `position: fixed` modal desyncs paint from hit-testing the moment the
// iOS keyboard opens (taps land a row low, #830).
//
// The trap element comes from the `onSettingsSheetMounted` function ref
// below — the sheet already needs that ref for the swipe gesture and the
// close animation, so useModal reads it via `trapRef` rather than a
// selector. Escape stays on the overlay's `@keydown.escape` handler,
// which routes through closeSettings()'s animation/idempotency guards.
const settingsModal = useModal()
const confirmFocus = useFocusTrap()

// `immediate` is REQUIRED, not incidental: App.vue mounts this component with
// `v-if="settingsOpen"` (#955), so the sheet arrives already-open and the
// false→true transition never happens here. Without it the lock would never
// be acquired on the only path that actually opens the sheet.
watch(() => props.modelValue, (open) => {
  if (open) {
    settingsModal.open()
  } else {
    settingsModal.close()
    settingsSwipe.detach()
    page.value = null
    hasNavigated.value = false
  }
}, { immediate: true })

function onSettingsSheetMounted(el: Element | ComponentPublicInstance | null) {
  if (el && el instanceof HTMLElement && el !== settingsEl.value) {
    settingsEl.value = el
    settingsModal.trapRef.value = el
    nextTick(() => {
      const handle = settingsHandleEl.value
      if (handle) settingsSwipe.attach(el, handle)
    })
  }
}

/**
 * Duration of `sheetSlideDown` in index.css. The fallback below waits a little
 * longer than the animation so the event wins the race under normal conditions.
 */
const CLOSE_ANIM_MS = 150

let closing = false
let closeFallbackTimer: ReturnType<typeof setTimeout> | null = null

/** Commit the close exactly once, whatever settled it. */
function settleClose() {
  if (closeFallbackTimer) { clearTimeout(closeFallbackTimer); closeFallbackTimer = null }
  closing = false
  emit('update:modelValue', false)
}

/**
 * Close the sheet. The slide-down animation is decoration — it must never be
 * the thing that owns `modelValue`.
 *
 * This previously emitted the close from a bare one-shot `animationend`
 * listener, so the app's `settingsOpen` flag only cleared if that event
 * actually arrived. When it didn't — background the PWA mid-close and iOS
 * freezes animations on a hidden page, so `sheetSlideDown` never completes —
 * the emit never fired and `settingsOpen` stayed `true` forever with the sheet
 * parked off-screen by `animation-fill-mode: forwards`. Nothing could recover
 * it: the gear button reads `settingsOpen ? closeSettings() : (settingsOpen =
 * true)`, so it could only ever re-enter this function, and `classList.add` of
 * an already-present class does NOT restart a CSS animation — no further
 * `animationend` was ever coming. Settings then refused to open until a full
 * app reload, which is exactly how the bug was reported.
 *
 * Three guarantees now:
 *  1. `closing` makes the close idempotent — one animation, one settle.
 *  2. `animationend` bubbles, so the handler matches on this element and this
 *     animation; a descendant's animation ending can no longer close the sheet
 *     out from under the user.
 *  3. A fallback timer settles the close even if the event never lands. CSS
 *     still drives the motion — the timer only guarantees the state change,
 *     the same safety net Vue's own <Transition> keeps.
 */
function closeSettings() {
  if (!props.modelValue || closing) return
  const el = settingsEl.value
  if (!el) { settleClose(); return }
  closing = true
  el.classList.add('settingsSheetClosing')
  const onAnimationEnd = (e: AnimationEvent) => {
    if (e.target !== el || e.animationName !== 'sheetSlideDown') return
    el.removeEventListener('animationend', onAnimationEnd)
    settleClose()
  }
  el.addEventListener('animationend', onAnimationEnd)
  closeFallbackTimer = setTimeout(() => {
    el.removeEventListener('animationend', onAnimationEnd)
    settleClose()
  }, CLOSE_ANIM_MS + 100)
}

onUnmounted(() => {
  if (closeFallbackTimer) { clearTimeout(closeFallbackTimer); closeFallbackTimer = null }
})

defineExpose({ closeSettings })

// ── Confirm dialog ─────────────────────────────────────────────
const confirmDialog = ref<{ message: string; onConfirm: () => void } | null>(null)

function showConfirm(message: string, onConfirm: () => void) {
  confirmDialog.value = { message, onConfirm }
}

function dismissConfirm() {
  confirmDialog.value = null
}

function acceptConfirm() {
  confirmDialog.value?.onConfirm()
  confirmDialog.value = null
}

watch(confirmDialog, async (dialog) => {
  if (dialog) {
    await nextTick()
    const el = document.querySelector<HTMLElement>('.confirmSheet')
    if (el) confirmFocus.activate(el)
  } else {
    confirmFocus.deactivate()
  }
})
// ── Mode & experience toggles ──────────────────────────────────
function setMode(mode: 'light' | 'dark' | 'auto') {
  colorMode.value = mode
  logEvent('mode_toggle', { mode })
}
// ── Dev tools (dev server + e2e builds only) ──────────────────────
// Gated on BUILD MODE, never on hostname (#1425): the bundled Capacitor app is
// served from capacitor://localhost, so the old localhost/LAN hostname test
// rendered the XP-seeding / Clear-All-Data group on every native install,
// App Store build included. `import.meta.env.DEV` folds to false in every `vite build`,
// the ternary drops the dynamic import, and the group's chunk is never emitted
// — the LIFT-1123 shape AuthScreen uses for its dev sign-in button, pinned by
// prodBundleGuard.test.ts and scripts/check-no-dev-surface.js. VITE_E2E keeps
// the e2e build's dev surface, mirroring that gate.
const DevToolsGroup =
  import.meta.env.DEV || import.meta.env.VITE_E2E === 'true'
    ? defineAsyncComponent(() => import('../views/DevToolsGroup.vue'))
    : null
</script>
