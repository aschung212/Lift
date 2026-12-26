<template>
  <div>
    <div class="settingsGroup">
      <div class="settingsHeader">Themes</div>
      <!-- Badge case: verbose mode header (only when progression is active) -->
      <div v-if="progressionActive && progressionStore.showProgression" class="badgeCaseHeader">
        <template v-if="progressionStore.nextUnlockThreshold !== null">
          <span class="badgeCaseXP">{{ progressionStore.totalXP.toLocaleString() }} / {{ progressionStore.nextUnlockThreshold.toLocaleString() }} XP</span>
          <span v-if="progressionStore.streakWeeks > 0" class="badgeCaseStreak">{{ progressionStore.streakWeeks }}w streak · {{ progressionStore.currentMultiplier }}x</span>
        </template>
        <span v-else class="badgeCaseXP">Lifetime: {{ progressionStore.totalXP.toLocaleString() }} XP</span>
      </div>
      <div class="settingsThemeGrid">
        <button
          v-for="t in sortedThemes"
          :key="t.id"
          :class="['themePreview', { active: currentTheme === t.id, locked: !isThemeUnlocked(t.id), mystery: isEternalLocked(t.id) }]"
          @click="currentTheme === t.id ? openThemeStats(t.id) : isThemeUnlocked(t.id) ? selectTheme(t.id) : isEternalLocked(t.id) ? showEternalHint() : handleThemePreview(t.id)"
          :aria-label="isEternalLocked(t.id) ? 'Mystery theme — 1,000,000 XP' : isThemeUnlocked(t.id) ? 'Select ' + t.label + ' theme' : t.label + ' theme — locked'"
          :aria-pressed="currentTheme === t.id"
        >
          <span
            :class="['themePreviewDot', { mysteryDot: isEternalLocked(t.id), trialDot: progressionActive && !progressionStore.starterConfirmed && isStarterTheme(t.id) && isThemeUnlocked(t.id) }]"
            :style="isEternalLocked(t.id) ? {} : {
              background: 'linear-gradient(135deg, ' + THEME_PREVIEWS[t.id]?.[resolvedMode]?.accent + ', ' + THEME_PREVIEWS[t.id]?.[resolvedMode]?.bg + ')',
            }"
          >
            <svg v-if="t.icon === 'fire'" viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="M12 23c-4.97 0-8-3.03-8-7 0-2.5 1.5-5 3-6.5.5-.5 1.37-.18 1.37.54 0 1.3.6 2.46 1.63 3.2.2.14.46-.05.38-.28-.5-1.46-.63-3.1-.08-4.96C11.5 4.5 14 2 16 1c.4-.2.82.18.68.6C15.5 5.5 17 7 18 8.5c2 3 2 5 2 6.5 0 3.97-3.03 8-8 8z"/></svg>
            <svg v-else-if="t.icon === 'water'" viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="M2 15c0 0 2-3 4-3s4 3 6 3 4-3 6-3 4 3 4 3M2 19c0 0 2-3 4-3s4 3 6 3 4-3 6-3 4 3 4 3M2 11c0 0 2-3 4-3s4 3 6 3 4-3 6-3 4 3 4 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
            <svg v-else-if="t.icon === 'luck'" viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="M12 3C12 3 9 6 9 8.5c0 1.4.7 2.6 1.8 3.2L12 12l1.2-.3C14.3 11.1 15 9.9 15 8.5 15 6 12 3 12 3z"/><path d="M21 12c0 0-3-3-5.5-3-1.4 0-2.6.7-3.2 1.8L12 12l.3 1.2c.6 1.1 1.8 1.8 3.2 1.8C18 15 21 12 21 12z"/><path d="M12 21c0 0 3-3 3-5.5 0-1.4-.7-2.6-1.8-3.2L12 12l-1.2.3C9.7 12.9 9 14.1 9 15.5 9 18 12 21 12 21z"/><path d="M3 12c0 0 3 3 5.5 3 1.4 0 2.6-.7 3.2-1.8L12 12l-.3-1.2C11.1 9.7 9.9 9 8.5 9 6 9 3 12 3 12z"/></svg>
            <svg v-else-if="t.icon === 'air'" viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
            <span v-else-if="t.icon === 'eternal' && isEternalLocked(t.id)" class="mysteryIcon">?</span>
            <svg v-else-if="t.icon === 'eternal'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="20" height="20"><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"/></svg>
            <svg v-else-if="t.icon === 'amethyst'" viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="M12 2L4 9l8 13 8-13-8-7zm0 3.5L7.5 9.5 12 17l4.5-7.5L12 5.5z"/></svg>
            <svg v-else-if="t.icon === 'sun'" viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="12" y1="21" x2="12" y2="23" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="1" y1="12" x2="3" y2="12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="21" y1="12" x2="23" y2="12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
            <svg v-else-if="t.icon === 'midnight'" viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
            <svg v-else-if="t.icon === 'love'" viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
            <svg v-else-if="t.icon === 'pearl'" viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><circle cx="12" cy="12" r="8" opacity="0.3"/><circle cx="12" cy="12" r="6"/><circle cx="9.5" cy="9.5" r="2" opacity="0.4" fill="white"/></svg>
            <svg v-else-if="t.icon === 'earth'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="20" height="20"><path d="M2 20L8 8l4 6 3-4 5 10" fill="currentColor" opacity="0.25"/><path d="M2 20L8 8l4 6 3-4 5 10"/></svg>
            <!-- Lock icon for locked themes -->
            <svg v-if="!isThemeUnlocked(t.id)" class="themePreviewLock" viewBox="0 0 24 24" fill="currentColor" width="16" height="16"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
            <!-- Checkmark for active unlocked theme -->
            <svg v-else-if="currentTheme === t.id" class="themePreviewCheck" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          </span>
          <span class="themePreviewLabel">{{ isEternalLocked(t.id) ? '???' : t.label }}</span>
        </button>
      </div>
      <!-- Trial period banner -->
      <div v-if="progressionActive && !progressionStore.starterConfirmed" class="trialBanner">
        Trying starters — log a set to lock in your choice
      </div>
      <!-- XP to unlock overlay for previewed locked theme -->
      <div v-if="previewingThemeId && !isThemeUnlocked(previewingThemeId) && progressionActive" class="badgePreviewOverlay">
        {{ xpToUnlockPreview.toLocaleString() }} XP to unlock
      </div>
      <!-- Both prompts jump to the Progression toggle, so both are controls:
           role + tabindex + BOTH activation keys, the same shape the tag/gym
           manager labels use (LIFT-1305). The name comes from the visible
           text, which the button role permits. -->
      <div
        v-else-if="previewingThemeId && !isThemeUnlocked(previewingThemeId) && !progressionActive"
        class="badgePreviewOverlay badgePreviewOverlayAction"
        role="button"
        tabindex="0"
        @click="emit('open-progression')"
        @keydown.enter="emit('open-progression')"
        @keydown.space.prevent="emit('open-progression')"
      >
        Enable Progression to unlock
      </div>
      <!-- Prompt to enable progression when off and locked themes visible -->
      <p
        v-if="!progressionActive && !previewingThemeId"
        class="badgeEnableHint"
        role="button"
        tabindex="0"
        @click="emit('open-progression')"
        @keydown.enter="emit('open-progression')"
        @keydown.space.prevent="emit('open-progression')"
      >
        Unlock more themes by enabling <span class="badgeEnableLink">Progression</span>.
      </p>
      <!-- Progress bar toward next unlock (verbose mode only, active progression, not when all unlocked) -->
      <div
        v-if="progressionActive && progressionStore.showProgression && progressionStore.nextUnlockThreshold !== null"
        class="badgeProgressBar"
        role="progressbar"
        aria-label="Progress to next theme unlock"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="progressionStore.progressPercent"
        :aria-valuetext="`${progressionStore.xpToNextUnlock.toLocaleString()} XP to next theme`"
      >
        <div class="badgeProgressFill" :style="{ width: progressionStore.progressPercent + '%' }"></div>
      </div>
    </div>

    <!-- App icon picker (native iOS only — alternate icons can't be set on web) -->
    <div v-if="showAppIconPicker" class="settingsGroup">
      <div class="appIconHeader">
        <span class="settingsHeader settingsHeaderInline">App Icon</span>
        <span class="settingsHint">Unlocks with matching themes</span>
      </div>
      <div class="settingsThemeGrid">
        <button
          v-for="icon in appIconOptions"
          :key="icon.id"
          :class="['themePreview', { active: icon.active, locked: !icon.unlocked }]"
          @click="icon.unlocked ? selectAppIcon(icon.id) : undefined"
          :aria-label="icon.unlocked ? 'Use ' + icon.label + ' app icon' : icon.label + ' app icon — locked'"
          :aria-pressed="icon.active"
        >
          <span
            class="themePreviewDot"
            :style="{ background: 'linear-gradient(135deg, ' + THEME_PREVIEWS[icon.previewTheme]?.[resolvedMode]?.accent + ', ' + THEME_PREVIEWS[icon.previewTheme]?.[resolvedMode]?.bg + ')' }"
          >
            <svg v-if="!icon.unlocked" class="themePreviewLock" viewBox="0 0 24 24" fill="currentColor" width="16" height="16"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
            <svg v-else-if="icon.active" class="themePreviewCheck" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          </span>
          <span class="themePreviewLabel">{{ icon.label }}</span>
        </button>
      </div>
    </div>

    <!-- Theme stats bottom sheet (extracted to ThemeStatsSheet.vue) -->
    <ThemeStatsSheet
      :visible="themeStatsVisible"
      :label="themeStatsLabel"
      :stats="themeStatsData"
      @close="themeStatsVisible = false"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onUnmounted } from 'vue'
import { useTheme } from '../../composables/useTheme'
import type { ThemeId } from '../../lib/themes'
import { useProgressionStore, UNLOCK_TIERS } from '../../stores/progression'
import { showXPToast } from '../../composables/xpCeremonyUI'
import { APP_ICONS, getAppIcon, isAppIconUnlocked, type AppIconId } from '../../lib/appIcons'
import { isAppIconPluginAvailable } from '../../lib/nativeAppIcon'
import { computeThemeStats, type ThemeStats } from '../../lib/themeStats'
import { useAnalytics } from '../../composables/useAnalytics'
import { usePreferencesStore } from '../../stores/preferences'
import { useWorkoutStore } from '../../stores/workout'
import ThemeStatsSheet from '../../components/ThemeStatsSheet.vue'

const emit = defineEmits<{
  'open-progression': []
}>()

const { currentTheme, THEMES, THEME_PREVIEWS, resolvedMode, selectTheme: themeSelectFn, previewTheme, revertPreview, isThemeUnlocked } = useTheme()
const progressionStore = useProgressionStore()
const { logEvent } = useAnalytics()
const prefs = usePreferencesStore()
const workoutStore = useWorkoutStore()

const progressionActive = computed(() => progressionStore.progressionEnabled)

// ── App icon picker (native iOS, and only once the AppIcon plugin exists) ──
// The watcher that applies the stored icon to the OS lives in SettingsSheet, so
// a synced choice is applied on opening Settings, not on opening this page.
// Gated on the plugin being registered rather than on `isNative`: the Swift
// half is not shipped yet (#531), and a picker whose taps cannot change the
// icon is a dead control (#1423).
const showAppIconPicker = isAppIconPluginAvailable()
// Mirror the theme-grid unlock rules (incl. the trial period) so a starter's
// matching icon unlocks exactly when its theme does.
const unlockedThemeIds = computed<ThemeId[]>(() =>
  THEMES.filter(t => isThemeUnlocked(t.id)).map(t => t.id)
)
const appIconOptions = computed(() =>
  APP_ICONS.map(icon => ({
    id: icon.id,
    label: icon.label,
    previewTheme: icon.previewTheme,
    unlocked: isAppIconUnlocked(icon, unlockedThemeIds.value),
    active: prefs.appIcon === icon.id,
  }))
)

function selectAppIcon(id: AppIconId) {
  const icon = getAppIcon(id)
  if (!isAppIconUnlocked(icon, unlockedThemeIds.value)) return
  if (prefs.appIcon === id) return
  // Local-first: persist the choice; the reconcile watcher applies it to the OS.
  prefs.setAppIcon(id)
  logEvent('app_icon_change', { icon: id })
}

// Keep the native OS icon in sync with the stored preference. Runs on mount

// ── Theme selection & preview ──────────────────────────────────
function selectTheme(id: string) {
  if (previewTimer) { clearTimeout(previewTimer); previewTimer = null }
  previewingThemeId.value = null
  revertPreview()
  if (themeSelectFn(id as ThemeId)) {
    logEvent('theme_change', { theme: id })
  }
}

const previewingThemeId = ref<ThemeId | null>(null)
let previewTimer: ReturnType<typeof setTimeout> | null = null

function handleThemePreview(id: ThemeId) {
  if (previewTimer) clearTimeout(previewTimer)
  document.documentElement.classList.remove('theme-fading')
  previewingThemeId.value = id
  previewTheme(id)
  previewTimer = setTimeout(() => {
    document.documentElement.classList.add('theme-fading')
    previewingThemeId.value = null
    revertPreview()
    setTimeout(() => document.documentElement.classList.remove('theme-fading'), 900)
  }, 3000)
}

// Leaving the page is the one exit every path shares: Back, Done, the overlay,
// a swipe-dismiss, or App.vue tearing the sheet down. Without this the 3s timer
// outlived the page and the whole app wore a locked theme until it fired (#1334).
onUnmounted(() => {
  if (previewTimer) clearTimeout(previewTimer)
  if (previewingThemeId.value) revertPreview()
})

// ── Sorted themes ──────────────────────────────────────────────
const STARTER_IDS: ThemeId[] = ['fire', 'water', 'luck']

const sortedThemes = computed(() => {
  const displayOrder: ThemeId[] = []
  for (const tier of UNLOCK_TIERS) {
    if (tier.themeId) {
      displayOrder.push(tier.themeId)
    } else if (tier.level === 1) {
      const chosen = progressionStore.starterTheme
      if (chosen) {
        displayOrder.push(chosen)
      } else {
        displayOrder.push(...STARTER_IDS)
      }
    }
  }
  for (const sid of STARTER_IDS) {
    if (!displayOrder.includes(sid)) {
      const eternalIdx = displayOrder.indexOf('eternal')
      if (eternalIdx !== -1) {
        displayOrder.splice(eternalIdx, 0, sid)
      } else {
        displayOrder.push(sid)
      }
    }
  }

  const inTrialPeriod = progressionActive.value && !progressionStore.starterConfirmed

  const orderIndex = (id: ThemeId) => {
    if (inTrialPeriod && STARTER_IDS.includes(id)) return 1
    const idx = displayOrder.indexOf(id)
    return idx === -1 ? 999 : idx
  }

  const unlocked = THEMES.filter(t => isThemeUnlocked(t.id))
  const locked = THEMES.filter(t => !isThemeUnlocked(t.id))
  unlocked.sort((a, b) => orderIndex(a.id) - orderIndex(b.id))
  locked.sort((a, b) => orderIndex(a.id) - orderIndex(b.id))
  return [...unlocked, ...locked]
})

// ── Theme XP required ──────────────────────────────────────────
const themeXPRequired = computed(() => {
  const chosen = progressionStore.starterTheme
  const unchosen = STARTER_IDS.filter(id => id !== chosen)
  const map: Partial<Record<ThemeId, number>> = {}

  for (const tier of UNLOCK_TIERS) {
    if (tier.themeId) {
      map[tier.themeId] = tier.xpRequired
    } else if (tier.level === 1 && chosen) {
      map[chosen] = tier.xpRequired
    } else if (tier.level === 7) {
      for (const id of unchosen) {
        map[id] = tier.xpRequired
      }
    }
  }
  return map
})

const xpToUnlockPreview = computed(() => {
  if (!previewingThemeId.value) return 0
  const required = themeXPRequired.value[previewingThemeId.value] ?? 0
  return Math.max(0, required - progressionStore.totalXP)
})

function isStarterTheme(id: ThemeId): boolean {
  return STARTER_IDS.includes(id)
}

function isEternalLocked(id: ThemeId): boolean {
  return id === 'eternal' && !isThemeUnlocked('eternal')
}

function showEternalHint() {
  const remaining = progressionStore.progressionEnabled
    ? Math.max(0, 1_000_000 - progressionStore.totalXP)
    : 1_000_000
  showXPToast(
    `${remaining.toLocaleString()} XP to discover this theme`,
    progressionStore.progressionEnabled ? progressionStore.progressPercent : 0,
    progressionStore.totalXP,
    1_000_000
  )
}

// ── Theme stats sheet ────────────────────────────────────────────
const themeStatsVisible = ref(false)
const themeStatsData = ref<ThemeStats | null>(null)
const themeStatsLabel = ref('')

function openThemeStats(id: ThemeId) {
  const stats = computeThemeStats(id, progressionStore.xpPerSet, workoutStore.exercises)
  const theme = THEMES.find(t => t.id === id)
  themeStatsData.value = stats
  themeStatsLabel.value = theme?.label || id
  themeStatsVisible.value = true
}
</script>
