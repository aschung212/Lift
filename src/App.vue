<template>
  <ErrorBoundary>
  <div id="appShell">
    <!-- Nothing renders while loading — splash screen covers this -->
    <template v-if="!loading">

    <!-- Auth screen -->
    <AuthScreen v-if="!user" />

    <!-- Onboarding -->
    <OnboardingScreen v-else-if="showOnboarding" @complete="completeOnboarding" @started="onboardingInProgress = true" />

    <!-- Authenticated app -->
    <template v-else>
      <a href="#main-content" class="srOnly srOnlyFocusable">Skip to content</a>
      <main class="appContainer">
        <div v-if="isPreviewDeploy" class="previewBanner" role="status">
          <template v-if="isPreviewMode">
            Preview mode — changes stay local
            <button class="previewToggle" @click="isPreviewMode = false">Enable writes</button>
          </template>
          <template v-else>
            ⚠ Live writes enabled — changes sync to Supabase
            <button class="previewToggle" @click="isPreviewMode = true">Go read-only</button>
          </template>
        </div>
        <div v-if="authNeedsReauth && !isGuest" class="previewBanner" role="status">
          Session expired — sign in again to resume syncing
          <button class="previewToggle" @click="signInAgain">Sign in</button>
        </div>
        <div v-if="isStorageFull" class="previewBanner storageFullBanner" role="status">
          Storage is full on this device. Export your data to keep a copy.
          <button class="previewToggle" @click="openExport">Export</button>
        </div>
        <button v-if="hasSampleData" class="sampleBanner" @click="clearSampleData">
          Viewing sample data — Tap to clear and start fresh
        </button>

        <div v-if="showGuestBackupPrompt" class="appBanner guestBackupBanner" role="status">
          <span class="appBannerText">Your workouts are saved on this device only.</span>
          <button class="appBannerCta" @click="createAccountFromGuest">Create account</button>
          <button class="appBannerDismiss" @click="dismissGuestBackupPrompt" aria-label="Dismiss">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        <div v-if="showWelcomeBack" class="appBanner" role="status">
          <div class="appBannerText">
            <strong class="appBannerTitle">Welcome back 👋</strong>
            <span>{{ welcomeBackMessage }}</span>
          </div>
          <button class="appBannerCta" @click="logFromWelcomeBack">Log today</button>
          <button class="appBannerDismiss" @click="dismissWelcomeBack" aria-label="Dismiss">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        <!-- PWA install banner -->
        <Transition name="installBanner">
          <div v-if="installBannerVisible" class="installBanner" role="banner">
            <div class="installBannerContent">
              <div class="installBannerText">
                <strong class="installBannerTitle">Install Logbook</strong>
                <span v-if="isIOSPrompt" class="installBannerDesc">
                  Tap
                  <svg class="installBannerShareIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="Share icon"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
                  then "Add to Home Screen"
                </span>
                <span v-else class="installBannerDesc">Add to your home screen for the full experience</span>
              </div>
              <div class="installBannerActions">
                <button v-if="!isIOSPrompt" class="installBannerBtn installBannerInstall" @click="triggerInstall">Install</button>
                <button class="installBannerBtn installBannerDismiss" @click="dismissInstallBanner" aria-label="Dismiss install banner">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
              </div>
            </div>
          </div>
        </Transition>

        <div class="appTopBar">
          <div class="appTopBarLeft">
            <button
              class="settingsGearBtn"
              @click="settingsOpen ? closeSettings() : openSettings()"
              title="Settings"
              aria-label="Settings"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            </button>
            <!--
              A real button, not the icon-only span it used to be (LIFT-1323):
              the explanation lived in a :title tooltip, which does not exist on
              touch, so the app's most consequential failure state was
              unreachable on the platform it ships to.
            -->
            <button
              v-if="displaySyncStatus !== 'synced'"
              class="syncIndicator"
              :class="'syncIndicator--' + displaySyncStatus"
              :title="syncStatusLabel"
              :aria-label="syncStatusLabel"
              aria-haspopup="dialog"
              :aria-expanded="syncSheetOpen"
              @click="syncSheetOpen = true"
            >
              <svg v-if="displaySyncStatus === 'error'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
              <svg v-else-if="displaySyncStatus === 'offline'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="1" y1="1" x2="23" y2="23"/><path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/><path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/><path d="M10.71 5.05A16 16 0 0 1 22.56 9"/><path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>
              <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2"/></svg>
            </button>
          </div>
          <div class="appTopBarRight">
            <button
              v-if="activeTab === 'workouts'"
              class="topBarPlusBtn"
              @click="triggerAddExercise"
              title="Add exercise"
              aria-label="Add exercise"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            </button>
            <button
              v-if="activeTab === 'calendar' && showCoachBtn"
              class="topBarCoachBtn"
              @click="coachOpen = true"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v2M12 19v2M5 12H3M21 12h-2M6.3 6.3 4.9 4.9M19.1 19.1l-1.4-1.4M17.7 6.3l1.4-1.4M4.9 19.1l1.4-1.4"/><circle cx="12" cy="12" r="4"/></svg>
              AI Review
            </button>
          </div>
        </div>
        <div
          id="main-content"
          ref="tabContentEl"
          :class="['tabContent', tabEnterClass]"
          tabindex="-1"
          role="tabpanel"
          :aria-labelledby="`tab-${activeTab}`"
        >
          <KeepAlive>
            <WorkoutTracker v-if="activeTab === 'workouts'" ref="workoutTrackerRef" />
            <CalendarView v-else-if="activeTab === 'calendar'" @create-exercise="addExerciseFromCalendar" />
            <BodyweightTracker v-else-if="activeTab === 'weight'" />
          </KeepAlive>
        </div>
      </main>

      <!-- Polite SPA view-change announcement for screen readers (WCAG 4.1.3).
           switchTab swaps panel content via v-if with no native focus/route
           change, so assistive tech would otherwise stay silent. -->
      <div class="srOnly" role="status" aria-live="polite" aria-atomic="true">{{ viewAnnouncement }}</div>

      <!-- Polite sync/connectivity announcement for screen readers (LIFT-1149,
           WCAG 4.1.3). The visual syncIndicator is icon-only, so assistive tech
           would otherwise never hear the app drop offline or a sync fail. -->
      <div class="srOnly" role="status" aria-live="polite" aria-atomic="true">{{ syncAnnouncement }}</div>

      <!-- Tab bar -->
      <nav class="tabBar" aria-label="Main navigation">
        <div class="tabBarTabs" role="tablist" aria-label="Main navigation">
          <div
            ref="tabIndicatorEl"
            class="tabIndicator"
            :style="tabIndicatorStyle"
            aria-hidden="true"
          ></div>
          <button
            v-for="tab in visibleTabs"
            :key="tab.id"
            :id="`tab-${tab.id}`"
            role="tab"
            :aria-selected="activeTab === tab.id"
            aria-controls="main-content"
            :tabindex="activeTab === tab.id ? 0 : -1"
            :class="['tabBtn', { active: activeTab === tab.id }]"
            @click="switchTab(tab.id)"
            @keydown="onTablistKeydown"
          >
            <!-- eslint-disable-next-line vue/no-v-html, vue/html-self-closing -- icons are hardcoded SVG paths, not user input -->
            <svg class="tabIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="tab.icon"></svg>
            <span class="tabLabel">{{ tab.label }}</span>
          </button>
        </div>
      </nav>

      <!-- Password reset landing (#1430): raised by PASSWORD_RECOVERY when an
           emailed reset link opens the PWA. The native app resets by code instead. -->
      <PasswordResetSheet v-if="passwordRecoveryPending" @close="clearPasswordRecovery" />

      <!-- Settings bottom sheet (extracted to SettingsSheet.vue) -->
      <SettingsSheet v-if="settingsOpen" ref="settingsSheetRef" v-model="settingsOpen" :initial-page="settingsPage" @sign-out="handleSignOut" />

      <!-- AI Review sheet (entry: Calendar-tab top-bar button) -->
      <CoachSheet v-if="coachOpen" @close="coachOpen = false" />

      <!-- Sync status + manual retry (entry: the top-bar sync indicator) -->
      <SyncStatusSheet v-if="syncSheetOpen" @close="syncSheetOpen = false" />
    </template>

    <!-- Undo toast -->
    <Teleport to="body">
      <Transition name="undoToast">
        <div v-if="undoToast" class="undoToastBar" role="status" aria-live="polite">
          <span class="undoToastMsg">{{ undoToast.message }}</span>
          <button class="undoToastBtn" @click="performUndo">Undo</button>
        </div>
      </Transition>
    </Teleport>

    </template>
  </div>
  </ErrorBoundary>

  <!-- The three celebration surfaces a saved set can earn. Exactly one is ever
       presented per save, and it is `runSetCeremony` (LIFT-1448) that picks
       which: a PR takeover, a brand-new lifter's first-ever-set card (#762), or
       the weekly-goal banner. Each reads its own singleton visibility state. -->
  <Teleport to="body">
    <PRBurst />
  </Teleport>

  <Teleport to="body">
    <FirstSetCelebration />
  </Teleport>

  <Teleport to="body">
    <GoalCelebration />
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted, defineAsyncComponent } from 'vue'
import { isPreviewDeploy, isPreviewMode, initSupabase } from './lib/supabase'
import { isNative } from './lib/platform'
import { COLD_START_EVENT, buildColdStartEvent, isStandaloneDisplay, recordSplashDown } from './lib/coldStart'
import ErrorBoundary from './components/ErrorBoundary.vue'
import AuthScreen from './views/AuthScreen.vue'
import OnboardingScreen from './views/OnboardingScreen.vue'
import PRBurst from './components/PRBurst.vue'
import FirstSetCelebration from './components/FirstSetCelebration.vue'
import GoalCelebration from './components/GoalCelebration.vue'

// Lazy-load tab content — split into separate chunks for faster initial load
import SkeletonLoader from './components/SkeletonLoader.vue'
const WorkoutTracker = defineAsyncComponent({
  loader: () => import('./views/WorkoutTracker.vue'),
  loadingComponent: SkeletonLoader,
  delay: 100,
})
const CalendarView = defineAsyncComponent({
  loader: () => import('./views/CalendarView.vue'),
  loadingComponent: SkeletonLoader,
  delay: 100,
})
const BodyweightTracker = defineAsyncComponent({
  loader: () => import('./views/BodyweightTracker.vue'),
  loadingComponent: SkeletonLoader,
  delay: 100,
})
// Settings is reachable only behind a tap and pulls in the import and
// export code many users never need — split it (and its transitive deps) into an on-demand
// chunk, gated by v-if="settingsOpen" so the chunk isn't fetched until first open.
const SettingsSheet = defineAsyncComponent(() => import('./views/SettingsSheet.vue'))
const PasswordResetSheet = defineAsyncComponent(() => import('./views/PasswordResetSheet.vue'))
// AI Review sheet — reached only from the Calendar-tab top-bar button, so its
// chunk (and the export/profile UI it pulls in) loads on first open.
const CoachSheet = defineAsyncComponent(() => import('./views/CoachSheet.vue'))
// Reached only from the sync indicator, which itself only renders when
// something is wrong — so this chunk is never fetched on a healthy session.
const SyncStatusSheet = defineAsyncComponent(() => import('./components/SyncStatusSheet.vue'))
import { coachReviewEligibility } from './lib/coachDigest'
import { connectThemeStore } from './composables/useTheme'
import { useProgressionStore } from './stores/progression'
import { useProgressionCatchUp } from './composables/useProgressionCatchUp'
import { requestPersistentStorage } from './lib/durableStorage'
import { isStorageFull, recoverStoreData } from './lib/storePersistence'
import { guardedReload } from './lib/reloadGuard'
import { useAuth } from './composables/useAuth'
import { useAnalytics } from './composables/useAnalytics'
import { captureAcquisitionSource } from './composables/useAcquisitionSource'
import { usePreferencesStore } from './stores/preferences'
import { useWorkoutStore } from './stores/workout'
import { syncQueue, syncStatus } from './lib/syncQueue'
import { useSyncStatus } from './composables/useSyncStatus'
import { authNeedsReauth } from './lib/sessionHealth'
import { useBodyweightStore } from './stores/bodyweight'
import { useUndoToast } from './composables/useUndoToast'
import { useInstallPrompt } from './composables/useInstallPrompt'
import { usePRBurst } from './composables/usePRBurst'
import { useServiceWorker } from './composables/useServiceWorker'
import { setupSyncRecovery } from './composables/useSyncRecovery'
import { setupSoftKeyboard } from './lib/softKeyboard'
import { setupHealthSync } from './composables/useHealthSync'
import { useAppBadge } from './composables/useAppBadge'
import { todayISO } from './lib/dates'
import { setupDayRollover, useToday } from './lib/today'
import { useOnboarding } from './composables/useOnboarding'
import { useTabRouting } from './composables/useTabRouting'
import { useTabSwipe } from './composables/useTabSwipe'
import { useRestTimer } from './composables/useRestTimer'
import { takeRestTimerLaunchAction, useRestTimerIntent, REST_AGAIN_ACTION } from './composables/useRestTimerIntent'
import { listenForRestAlertActions } from './lib/restTimerAlert'
import { onCrossTabMessage, type StoreKey } from './lib/crossTabSync'
import { GUEST_BACKUP_PROMPT_DISMISSED_KEY } from './composables/useAuth'
import { decideWelcomeBack, isStillAway, readWelcomeBackState, markWelcomedBack, type WelcomeBackDecision } from './lib/welcomeBack'

// The preferences store is the single source of truth for theme/colorMode
// (LIFT-1177); drive DOM application from it so cross-tab and Supabase updates
// are always reflected. Idempotent — the connect is guarded against re-runs.
connectThemeStore()

const progressionStore = useProgressionStore()

const { user, loading, startupPath, isGuest, init: initAuth, signOut, signInAgain, exitGuestMode, passwordRecoveryPending, clearPasswordRecovery } = useAuth()
const { logEvent, tabSwitch, flushEngagement } = useAnalytics()
const prefs = usePreferencesStore()
const { toast: undoToast, performUndo } = useUndoToast()

// Acquire each store once and pass references to the lifecycle composables and
// handlers below — Pinia returns the same instance per call, so re-calling the
// hooks in scattered handlers was redundant noise.
const workoutStore = useWorkoutStore()
const bodyweightStore = useBodyweightStore()

// The missed-week streak catch-up, run once the app mounts (LIFT-1450).
const { catchUpOnLaunch } = useProgressionCatchUp()

// ── PWA install prompt ──────────────────────────────────────────
const installWorkoutDays = computed(() => workoutStore.workoutDates.length)
const { showBanner: installBannerVisible, isIOSPrompt, dismiss: dismissInstallBanner, install: triggerInstall, surfaceAtPeakMoment: surfaceInstallAtPeak } = useInstallPrompt(installWorkoutDays, logEvent)

// Re-surface the install prompt at a peak moment: once a PR celebration is
// dismissed, the user is at a high point of engagement — a far better time to
// ask than the raw 3-workout-day gate (#1060). Respects install/snooze state.
//
// Deliberately watches the burst's DISMISSAL rather than subscribing to the
// ceremony outcome `useSetLogCeremony` returns (LIFT-1448): the outcome is
// known the instant the burst is presented, and surfacing an install banner
// underneath a full-bleed takeover is the opposite of a peak moment. The
// false→true→false edge is also the only signal that the burst actually
// rendered — `presentPRBurst` no-ops under the celebrations opt-out and on a
// malformed payload, and neither is a moment worth interrupting.
const { visible: prBurstVisible } = usePRBurst()
watch(prBurstVisible, (visible, wasVisible) => {
  if (wasVisible && !visible) surfaceInstallAtPeak()
})

// ── Unfinished-workout app-icon badge ───────────────────────────
// When the user backgrounds the app with sets logged today, badge the
// Home-Screen icon with that count so they're nudged back to finish — and
// clear it the moment they return. No-ops where the Badging API is
// unsupported (see useAppBadge). Mirrors WorkoutTracker's `setsLoggedToday`,
// which drives the in-app "Finish workout" affordance.
const { setBadge: setAppBadge, clearBadge: clearAppBadge } = useAppBadge()
// Plain function (not a computed) so `todayISO()` is re-evaluated every time the
// app is backgrounded — a cached computed would badge yesterday's count after a
// midnight rollover with no new sets to invalidate it.
//
// Delegates to the store's sets-per-day index (LIFT-1237) instead of rescanning
// every set. That also puts the badge on `setDayKey` bucketing: this scan used
// raw `toLocalDateKey`, which shifts a UI-logged set's `…T23:59Z` stamp forward
// a day for every user east of UTC (#746), so the badge counted tomorrow's
// bucket and showed 0 mid-session in those timezones.
function countSetsLoggedToday(): number {
  return workoutStore.setsLoggedOn(todayISO())
}
function onBadgeVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    const count = countSetsLoggedToday()
    if (count > 0) setAppBadge(count)
    else clearAppBadge()
  } else {
    // Back in the foreground — the nudge has served its purpose.
    clearAppBadge()
  }
}

// Cold-start measurement (#1582): once per page load, when the splash comes
// down, report how long that took since navigation start and which path in
// useAuth lifted it. The only signal before this was the lifter's own sense of
// the morning open.
let coldStartReported = false
function reportColdStart(): void {
  if (coldStartReported) return
  coldStartReported = true
  const elapsedMs = recordSplashDown()
  if (elapsedMs === null) return
  logEvent(COLD_START_EVENT, {
    ...buildColdStartEvent({ path: startupPath.value, elapsedMs, standalone: isStandaloneDisplay(), native: isNative }),
  })
}

// Dismiss the splash screen the moment auth lifts `loading` — synchronously
// inside initAuth on a device that holds a stored session and the user's data
// (#1580), otherwise once the session is confirmed and the stores are bound.
watch(loading, (isLoading) => {
  if (!isLoading) {
    reportColdStart()
    const splash = document.getElementById('splash')
    if (splash) {
      splash.classList.add('fade-out')
      splash.addEventListener('transitionend', () => splash.remove())
    }
  }
}, { immediate: true })

// The folded sync status — write queue + the four stores' read errors + writes
// that gave up — now lives in `useSyncStatus` (LIFT-1323) so the indicator here
// and the sheet behind it read one description and cannot disagree.
const { status: displaySyncStatus, label: syncStatusLabel } = useSyncStatus()
const syncSheetOpen = ref(false)

// Detect offline/online
function updateOnlineStatus() {
  if (!navigator.onLine) syncStatus.value = 'offline'
  else if (syncStatus.value === 'offline') syncStatus.value = 'synced'
}
// Registration lives in onMounted/onUnmounted alongside every other listener
// this component owns (LIFT-1240) — registering in the setup body left a
// permanent pair of window listeners holding this instance's reactive scope,
// so an unmounted instance kept mutating the module-level `syncStatus`.
// The initial read stays here so the first paint reflects connectivity — and,
// because `syncStatus` is module state, so a remount can't inherit a stale
// 'offline' from a previous instance.
updateOnlineStatus()

const settingsOpen = ref(false)
const settingsPage = ref<'data'>()
function openSettings(page?: 'data') {
  settingsPage.value = page
  settingsOpen.value = true
}
function openExport() {
  openSettings('data')
}
// SettingsSheet is an async component, so a `typeof`-based InstanceType would
// resolve to the loader wrapper, not the SFC. It only exposes closeSettings(),
// so type the ref by the exposed surface we actually call.
const settingsSheetRef = ref<{ closeSettings: () => void } | null>(null)

// ── AI Review entry (#972) ──────────────────────────────────────
// Lives in the top bar on the Calendar tab (mirroring the contextual "+" on
// Workouts) rather than as a card on the Workouts page: it's an infrequent,
// retrospective feature, so it gets a compact nav-bar affordance on the
// retrospective surface. Gate: enough training signal (a couple weeks + the
// set floor) and not a preview deploy. The export is 100% local, so it needs
// no account.
const coachOpen = ref(false)
const today = useToday()
const coachEligible = computed(
  () => coachReviewEligibility(workoutStore.exercises, new Date(today.value + 'T12:00:00')).eligible,
)
const showCoachBtn = computed(() => coachEligible.value && !isPreviewMode.value)

// ── Service worker ──────────────────────────────────
// Registration is skipped entirely on the native Capacitor build (#532);
// see useServiceWorker for the rationale.
useServiceWorker()

// ── Onboarding ──────────────────────────────────────────────────
const {
  showOnboarding,
  onboardingInProgress,
  hasSampleData,
  completeOnboarding,
  clearSampleData,
  resetOnboarding,
} = useOnboarding({ workoutStore, bodyweightStore })

function closeSettings() {
  const sheet = settingsSheetRef.value
  // The sheet runs its own exit animation before emitting the close — but it can
  // only do that if it actually mounted. SettingsSheet is an async component, so
  // the ref is still null while its chunk is in flight and stays null forever if
  // that chunk fails to resolve (offline, or a stale hash after a deploy). The
  // bare `?.` here meant `settingsOpen` stayed true with nothing rendered, and
  // since the gear reads `settingsOpen ? closeSettings() : openSettings()`
  // it could never reach the open branch again — settings was dead until reload.
  if (sheet) sheet.closeSettings()
  else settingsOpen.value = false
}

// ── Sign out handler (from SettingsSheet) ────────────────────────
function handleSignOut() {
  // A guest has no server account — "signing out" just returns them to the
  // auth screen so they can create one. Preserve local data (no resetStores)
  // so signing up migrates their existing workouts (LIFT-1083).
  if (isGuest.value) {
    exitGuestMode()
    return
  }
  resetOnboarding()
  signOut()
}

// ── Guest "create an account to back up" nudge (LIFT-1083) ───────
// Surfaced only once a guest has real (non-sample) workout data — the point at
// which they have something worth losing. Dismissal persists so it doesn't nag.
const guestPromptDismissed = ref(localStorage.getItem(GUEST_BACKUP_PROMPT_DISMISSED_KEY) === 'true')
const showGuestBackupPrompt = computed(() =>
  isGuest.value &&
  !hasSampleData.value &&
  !guestPromptDismissed.value &&
  workoutStore.workoutDates.length > 0,
)
function createAccountFromGuest() {
  logEvent('guest_create_account_tap')
  exitGuestMode()
}
function dismissGuestBackupPrompt() {
  guestPromptDismissed.value = true
  localStorage.setItem(GUEST_BACKUP_PROMPT_DISMISSED_KEY, 'true')
  logEvent('guest_backup_prompt_dismissed')
}

// ── Welcome-back re-entry moment (LIFT-1107) ─────────────────────
// A lapsed user (≥14 days since their last workout) returns to a warm,
// data-safe acknowledgement instead of a cold normal state. Evaluated once on
// mount (workoutDates hydrates synchronously from localStorage); the decision
// is device-local and keyed on the last-workout date so it shows once per
// absence and re-arms only after a fresh workout is logged. Suppressed while
// sample/onboarding data is present so a first-run user is never "welcomed back".
const welcomeBack = ref<WelcomeBackDecision | null>(null)
// Hidden as soon as a newer workout exists, whether logged here or synced in
// from another device: "it's been 3 weeks" is no longer true.
const showWelcomeBack = computed(() =>
  !hasSampleData.value && isStillAway(welcomeBack.value, workoutStore.workoutDates),
)
const welcomeBackMessage = computed(() => {
  const d = welcomeBack.value
  if (!d) return ''
  const weeks = Math.floor(d.daysAway / 7)
  const gap = weeks >= 2 ? `${weeks} weeks` : `${d.daysAway} days`
  return `It's been ${gap} since your last workout — your progress is all still here. Pick up right where you left off.`
})
function evaluateWelcomeBack() {
  const state = readWelcomeBackState()
  const decision = decideWelcomeBack(workoutStore.workoutDates, state.acknowledgedWorkoutDate)
  welcomeBack.value = decision
  if (decision) logEvent('welcome_back_impression', { days_away: decision.daysAway })
}
function acknowledgeWelcomeBack() {
  if (welcomeBack.value) markWelcomedBack(welcomeBack.value.lastWorkoutDate)
  welcomeBack.value = null
}
function dismissWelcomeBack() {
  logEvent('welcome_back_dismissed')
  acknowledgeWelcomeBack()
}
function logFromWelcomeBack() {
  logEvent('welcome_back_log_tap')
  acknowledgeWelcomeBack()
  switchTab('workouts')
}

// ── Acquisition attribution ─────────────────────────────────────
// Capture the inbound ?ref= / ?utm_*= source once, before the ?tab= cleanup
// below strips the query string. Logs a single acquisition_source event and
// remembers it so launch channels (Product Hunt, Reddit, link-in-bio) are
// measurable without a backend.
captureAcquisitionSource()

// ── Rest-timer notification action (LIFT-1355) ──────────────────
// A "Rest Again" tap that had to cold-start the app carries its action in the
// launch URL, because the service worker has no booted client to postMessage.
// Read (and clear) it HERE, before the ?tab= cleanup below wipes the whole query
// string — the intent is acted on from onMounted, once switchTab exists.
const launchRestAction = takeRestTimerLaunchAction()

// ── Tab routing (supports PWA manifest shortcuts via ?tab= param) ─────
// The scrollable tab-content element, used to preserve per-tab scroll offset.
const tabContentEl = ref<HTMLElement | null>(null)
// Which way the incoming tab slides (index.css "Tab switch"). Empty until the
// first switch, so a cold start paints without waiting on an animation.
const tabEnterClass = ref('')
const { activeTab, switchTab } = useTabRouting({
  scrollContainer: tabContentEl,
  isEnabled: (tabId) => prefs.features[tabId],
  // Runs on every tap (including the active tab) — dismiss the settings sheet.
  onBeforeSwitch: () => {
    const wasOpen = settingsOpen.value
    closeSettings()
    return wasOpen
  },
  onSwitch: (from, to) => {
    // Announce the newly shown view to assistive tech (LIFT-854, WCAG 4.1.3) —
    // the panel content swaps via v-if with no native focus move, so screen
    // readers would otherwise hear nothing.
    const label = TAB_DEFS.find(t => t.id === to)?.label ?? to
    const position = (id: string) => TAB_DEFS.findIndex(t => t.id === id)
    tabEnterClass.value = position(to) > position(from) ? 'tabEnterNext' : 'tabEnterPrev'
    viewAnnouncement.value = `${label} view`
    tabSwitch(from, to)
  },
})

// ── Tab definitions with inline SVG paths ────────────────────────
const TAB_DEFS = [
  {
    id: 'workouts',
    label: 'Workouts',
    icon: '<rect x="2" y="10" width="4" height="4" rx="1"/><rect x="18" y="10" width="4" height="4" rx="1"/><rect x="5" y="8" width="3" height="8" rx="1"/><rect x="16" y="8" width="3" height="8" rx="1"/><line x1="8" y1="12" x2="16" y2="12"/>',
  },
  {
    id: 'calendar',
    label: 'Calendar',
    icon: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="16" y1="2" x2="16" y2="6"/><circle cx="8" cy="14" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="14" r="1" fill="currentColor" stroke="none"/><circle cx="16" cy="14" r="1" fill="currentColor" stroke="none"/>',
  },
  {
    id: 'weight',
    label: 'Weight',
    icon: '<path d="M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/><path d="M5 21h14"/><path d="M6 21l1.5-8h9L18 21"/><line x1="12" y1="9" x2="12" y2="13"/>',
  },
]

const visibleTabs = computed(() =>
  TAB_DEFS.filter(t => prefs.features[t.id])
)

const tabIndicatorStyle = computed(() => {
  const idx = visibleTabs.value.findIndex(t => t.id === activeTab.value)
  const count = visibleTabs.value.length
  if (idx < 0 || count === 0) return { opacity: 0 }
  const widthPct = 100 / count
  return {
    width: `calc(${widthPct}% - 8px)`,
    left: '4px',
    // The pill is one tab minus 8px wide, so a tab's stride is 100% + 8px.
    // Transform rather than `left`: the pill carries a backdrop-filter, and
    // moving it by layout repaints the blur every frame.
    transform: `translateX(calc(${100 * idx}% + ${8 * idx}px))`,
  }
})

// Swiping the content sideways moves to the neighbouring tab. The new tab comes
// in from further out than on a tap, to carry on the movement of the finger.
const tabIndicatorEl = ref<HTMLElement | null>(null)
useTabSwipe({
  container: tabContentEl,
  indicator: tabIndicatorEl,
  tabs: computed(() => visibleTabs.value.map(t => t.id)),
  activeTab,
  onSwipe: (tabId) => {
    switchTab(tabId)
    tabEnterClass.value += ' tabEnterSwiped'
  },
})

// Fall back if active tab gets disabled
watch(() => prefs.features, () => {
  if (!prefs.features[activeTab.value]) {
    switchTab(visibleTabs.value[0]?.id || 'workouts')
  }
}, { deep: true })

// Polite live-region text announcing the active view after a tab switch.
const viewAnnouncement = ref('')

// Polite live-region text announcing sync/connectivity changes (LIFT-1149).
// The visual syncIndicator is icon-only and its :title is not reliably surfaced
// by VoiceOver, so screen-reader users would otherwise get no notice when the
// app drops offline or a sync fails. Transient 'syncing' is deliberately not
// announced (it fires on every batch and would be noise); recovery to 'synced'
// is announced only when coming back from an offline/error state.
const syncAnnouncement = ref('')
watch(displaySyncStatus, (status, prev) => {
  if (status === 'offline' || status === 'error') {
    syncAnnouncement.value = syncStatusLabel.value
  } else if (status === 'synced' && (prev === 'offline' || prev === 'error')) {
    syncAnnouncement.value = 'Back online — changes synced'
  } else {
    syncAnnouncement.value = ''
  }
})

// Roving-tabindex keyboard navigation for the bottom tablist (ARIA APG Tabs
// pattern, automatic-activation variant). Arrow/Home/End move focus between
// tabs and activate the focused one; the active tab is the only one in the
// tab order (tabindex 0), the rest are -1.
function onTablistKeydown(e: KeyboardEvent) {
  const tabs = visibleTabs.value
  const currentIdx = tabs.findIndex(t => t.id === activeTab.value)
  if (currentIdx < 0 || tabs.length === 0) return
  let nextIdx: number
  switch (e.key) {
    case 'ArrowRight':
    case 'ArrowDown':
      nextIdx = (currentIdx + 1) % tabs.length
      break
    case 'ArrowLeft':
    case 'ArrowUp':
      nextIdx = (currentIdx - 1 + tabs.length) % tabs.length
      break
    case 'Home':
      nextIdx = 0
      break
    case 'End':
      nextIdx = tabs.length - 1
      break
    default:
      return
  }
  e.preventDefault()
  const nextTab = tabs[nextIdx]
  switchTab(nextTab.id)
  nextTick(() => {
    document.getElementById(`tab-${nextTab.id}`)?.focus()
  })
}

// Exposed from WorkoutTracker via defineExpose so the top-bar "+" can open the
// new-exercise modal directly. Logging a set is a per-exercise action (the "+"
// on each exercise row); the top-bar "+" is reserved for adding an exercise.
const workoutTrackerRef = ref<InstanceType<typeof WorkoutTracker> | null>(null)

function triggerAddExercise() {
  const wt = workoutTrackerRef.value
  if (wt && typeof wt.openNewExerciseModal === 'function') {
    wt.openNewExerciseModal()
    return true
  }
  return false
}

/**
 * "+ New exercise" from the Calendar tab's backfill picker (LIFT-1375). The
 * calendar deliberately owns no creation form of its own, so the intent is
 * carried to the one that exists.
 *
 * The intent is PARKED rather than fired straight at the ref: the top-bar "+"
 * can assume WorkoutTracker is mounted (it only renders on that tab), but this
 * caller cannot — WorkoutTracker is an async component, so on a cold start
 * straight into `?tab=calendar` its chunk is still loading when the tab flips
 * and `workoutTrackerRef` is null for more than a tick. The template ref is
 * reactive, so the watcher below flushes the intent whenever it does land.
 *
 * The switch is unconditional even when the Workouts tab is disabled in
 * preferences: that user has no exercise-creation surface at all (the top-bar
 * "+" only renders on that tab), so honouring the tap is the only thing that
 * helps, and the tab bar still holds their escape route — the same thing the
 * "Go to Workouts" keyboard shortcut already does.
 */
const pendingAddExercise = ref(false)

function addExerciseFromCalendar() {
  pendingAddExercise.value = true
  switchTab('workouts')
  flushPendingAddExercise()
}

function flushPendingAddExercise() {
  if (!pendingAddExercise.value) return
  if (triggerAddExercise()) pendingAddExercise.value = false
}

/**
 * "Rest Again" from the rest-complete notification (LIFT-1355).
 *
 * Same parked-intent shape as the calendar handoff above, and for a sharper
 * version of the same reason: the request arrives from the service worker, which
 * has no way to know whether a listener exists yet. It used to be consumed inside
 * `useRestTimerController` — i.e. only once WorkoutTracker's async chunk had
 * loaded and mounted — so on a cold start (the case iOS makes the common one) it
 * landed on nothing at all. `start()` reports whether the controller was there to
 * take it; the watcher below retries when the chunk lands.
 */
const { restTimerEnabled } = useRestTimer()
const restTimerIntent = useRestTimerIntent({
  isEnabled: () => restTimerEnabled.value,
  reveal: () => switchTab('workouts'),
  start: () => {
    const ctrl = workoutTrackerRef.value?.timerCtrl
    if (typeof ctrl?.startRestTimer !== 'function') return false
    ctrl.startRestTimer()
    return true
  },
})

watch(workoutTrackerRef, () => {
  flushPendingAddExercise()
  restTimerIntent.flush()
})

// Flush engagement timing on page unload
function onBeforeUnload() {
  flushEngagement()
}

const STORE_STORAGE_KEYS: Record<StoreKey, string> = {
  workout: 'workout-exercises',
  bodyweight: 'bodyweight-entries',
  progression: 'user-progression',
  preferences: 'user-preferences',
}

onMounted(async () => {
  window.addEventListener('beforeunload', onBeforeUnload)
  window.addEventListener('online', updateOnlineStatus)
  window.addEventListener('offline', updateOnlineStatus)
  document.addEventListener('visibilitychange', onBadgeVisibilityChange)
  // Re-fetch every store when the connection, the foreground, or the session
  // comes back (LIFT-1226). Without this a failed read stayed stale — and the
  // reconciliation pushes inside each store's fetch stayed parked — until the
  // user fully relaunched the app.
  teardownSyncRecovery = setupSyncRecovery()
  teardownSoftKeyboard = setupSoftKeyboard()
  teardownDayRollover = setupDayRollover()
  // Apple Health bodyweight write-sync (#1420): a no-op everywhere but the
  // native iOS shell, where it subscribes to the bodyweight store so a weigh-in
  // reaches Health as it is logged.
  teardownHealthSync = setupHealthSync()
  // "Rest Again" on the rest-complete notification (LIFT-1355). The warm path is
  // a service-worker message, or a plugin event in the iPhone app; the cold path
  // is the launch param read in setup, which is parked here and satisfied once WorkoutTracker mounts.
  teardownRestTimerIntent = restTimerIntent.listen()
  teardownRestAlertActions = listenForRestAlertActions(restTimerIntent.request)
  if (launchRestAction === REST_AGAIN_ACTION) restTimerIntent.request()
  // Clear any badge left over from a prior session: visibilitychange does not
  // fire on cold start (the document begins visible), so a badge set before a
  // force-close would otherwise linger on the icon while the user is active.
  clearAppBadge()
  logEvent('session_start')

  // Start auth now and hand it the SDK load (#1580). A device holding a
  // stored session and the user's data renders from them synchronously inside
  // initAuth, before the Supabase chunk has even been fetched; getSession()
  // and the store binding start once the SDK is up. If the SDK fails to load
  // (offline first visit, network error), auth falls back to local-only mode
  // so the app still renders from localStorage.
  initAuth(initSupabase())

  // Request persistent storage to prevent browser eviction
  requestPersistentStorage()

  const storeMap: Record<StoreKey, { _reloadFromStorage(): void }> = {
    workout: workoutStore,
    bodyweight: bodyweightStore,
    preferences: usePreferencesStore(),
    progression: progressionStore,
  }

  // Restore from IndexedDB if localStorage was cleared, or was too full to take
  // the latest changes (#1656)
  const recovered = await Promise.all(
    (Object.entries(STORE_STORAGE_KEYS) as [StoreKey, string][])
      .map(async ([store, key]) => ({ store, outcome: await recoverStoreData(key) })),
  )
  // Bounded (#1155): if the restore never sticks and this branch re-triggers
  // every boot, the second reload in a session is suppressed and reported
  // instead of looping the app into iOS's "A problem repeatedly occurred" kill
  // screen.
  if (recovered.some(r => r.outcome === 'restored') && guardedReload('idb-restore')) return
  // No page reload to rely on: a held payload lives only in memory. Hydrate in
  // place, before anything below writes from the older copy.
  for (const { store, outcome } of recovered) {
    if (outcome !== 'unchanged') storeMap[store]._reloadFromStorage()
  }

  // Welcome-back re-entry moment (LIFT-1107) — evaluated after the restore guard
  // so the banner never flashes ahead of a reload, and after stores hydrate.
  evaluateWelcomeBack()

  // Against LOCAL state, without waiting for the store reads initAuth started;
  // useProgressionCatchUp documents what that ordering asks of them (#1269).
  catchUpOnLaunch()

  // Cross-tab sync: reload stores when another tab persists data
  unsubCrossTab = onCrossTabMessage((msg) => {
    if (msg.type === 'store-update') {
      storeMap[msg.store]?._reloadFromStorage()
    } else if (msg.type === 'sync-status') {
      syncStatus.value = msg.status
    } else {
      syncQueue.yieldTo(msg.writes)
    }
  })
})
let unsubCrossTab: (() => void) | null = null
let teardownSyncRecovery: (() => void) | null = null
let teardownSoftKeyboard: (() => void) | null = null
let teardownDayRollover: (() => void) | null = null
let teardownHealthSync: (() => void) | null = null
let teardownRestTimerIntent: (() => void) | null = null
let teardownRestAlertActions: (() => void) | null = null
onUnmounted(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  window.removeEventListener('online', updateOnlineStatus)
  window.removeEventListener('offline', updateOnlineStatus)
  document.removeEventListener('visibilitychange', onBadgeVisibilityChange)
  clearAppBadge()
  unsubCrossTab?.()
  teardownSyncRecovery?.()
  teardownSoftKeyboard?.()
  teardownDayRollover?.()
  teardownHealthSync?.()
  teardownRestTimerIntent?.()
  teardownRestAlertActions?.()
})
</script>
