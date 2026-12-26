<template>
  <div>
    <!-- Its own group, not a child of the XP switch: how often you train is a goal
         in its own right. It is stored with progression, so it shows while that is on. -->
    <div v-if="progressionActive" class="settingsGroup">
      <div class="settingsHeader">Training days</div>
      <div class="settingsRow">
        <div class="settingsLabelGroup">
          <span class="settingsLabel">Weekly goal</span>
          <span class="settingsHint">{{ weeklyGoalBonusLabel }}</span>
        </div>
        <div class="iosStepper">
          <button class="iosStepperBtn" @click="adjustWeeklyTarget(-1)" :disabled="effectiveWeeklyTarget <= MIN_WEEKLY_TARGET" aria-label="Decrease weekly goal">−</button>
          <span class="iosStepperValue">{{ effectiveWeeklyTarget }} day{{ effectiveWeeklyTarget !== 1 ? 's' : '' }}</span>
          <button class="iosStepperBtn" @click="adjustWeeklyTarget(1)" :disabled="effectiveWeeklyTarget >= MAX_WEEKLY_TARGET" aria-label="Increase weekly goal">+</button>
        </div>
      </div>
      <div v-show="progressionStore.pendingTargetChange !== null" class="settingsRow">
        <span class="settingsHint">Currently {{ progressionStore.weeklyTarget }} day{{ progressionStore.weeklyTarget !== 1 ? 's' : '' }} · changes next Monday</span>
      </div>
      <div v-show="progressionStore.pendingTargetChange !== null && progressionStore.pendingTargetChange < progressionStore.weeklyTarget && progressionStore.streakWeeks > 0" class="settingsRow">
        <span class="settingsHint settingsWarning">Your {{ progressionStore.streakWeeks }}-week streak will reset when this change takes effect</span>
      </div>
      <div v-show="effectiveWeeklyTarget >= 7" class="settingsRow">
        <span class="settingsHint">Rest days are critical for recovery. 6 and 7 days earn the same bonus.</span>
      </div>
    </div>

    <div class="settingsGroup">
      <div class="settingsHeader">Weight Goal</div>
      <div class="settingsRow">
        <div class="settingsSegment">
          <button
            v-for="goal in WEIGHT_GOALS"
            :key="goal.id"
            :class="['settingsSegmentBtn', { active: prefs.weightGoal.direction === goal.id }]"
            @click="setGoalDirection(goal.id)"
            :aria-pressed="prefs.weightGoal.direction === goal.id"
          >{{ goal.label }}</button>
        </div>
      </div>
      <div v-if="!showGoalInput && !prefs.hasAnyGoalValue" class="settingsRow">
        <button
          class="settingsRevealBtn"
          @click="showGoalInput = true"
        >+ Set target weight</button>
      </div>
      <template v-else>
        <div v-show="prefs.weightGoal.direction !== 'maintain'" class="settingsRow">
          <span class="settingsLabel settingsLabelSecondary">Target</span>
          <div class="settingsInputWrap">
            <input
              type="number"
              inputmode="decimal"
              autocomplete="off"
              class="settingsInput"
              placeholder=" "
              :value="prefs.currentTarget != null ? displayWeight(prefs.currentTarget) : ''"
              @change="onTargetWeightInput(($event.target as HTMLInputElement).value)"
              :aria-label="`Target weight in ${weightUnit}`"
            />
            <span class="settingsInputUnit">{{ weightUnit }}</span>
            <button class="settingsInputClear" @click="clearGoalValues" aria-label="Clear target">×</button>
          </div>
        </div>
        <div v-show="prefs.weightGoal.direction === 'maintain'" class="settingsRow">
          <span class="settingsLabel settingsLabelSecondary">Range</span>
          <div class="settingsRangeWrap">
            <div class="settingsInputWrap">
              <input
                type="number"
                inputmode="decimal"
                autocomplete="off"
                class="settingsInput"
                placeholder="Min"
                :value="prefs.weightGoal.maintainMin != null ? displayWeight(prefs.weightGoal.maintainMin) : ''"
                @change="onMaintainMinInput(($event.target as HTMLInputElement).value)"
                :aria-label="`Minimum weight in ${weightUnit}`"
              />
            </div>
            <span class="settingsRangeSep">–</span>
            <div class="settingsInputWrap">
              <input
                type="number"
                inputmode="decimal"
                autocomplete="off"
                class="settingsInput"
                placeholder="Max"
                :value="prefs.weightGoal.maintainMax != null ? displayWeight(prefs.weightGoal.maintainMax) : ''"
                @change="onMaintainMaxInput(($event.target as HTMLInputElement).value)"
                :aria-label="`Maximum weight in ${weightUnit}`"
              />
            </div>
            <span class="settingsInputUnit">{{ weightUnit }}</span>
            <button class="settingsInputClear" @click="clearGoalValues" aria-label="Clear range">×</button>
          </div>
        </div>
      </template>
    </div>

    <div class="settingsGroup">
      <div class="settingsHeader">XP &amp; Themes</div>
      <div ref="progressionToggleEl" class="settingsRow">
        <span id="settings-progression-label" class="settingsLabel">Progression</span>
        <button
          :class="['glassToggle', { on: progressionActive }]"
          @click="toggleProgression"
          role="switch"
          :aria-checked="progressionActive"
          aria-labelledby="settings-progression-label"
        >
          <span class="glassToggleThumb"></span>
        </button>
      </div>
      <div v-show="progressionActive" class="settingsRow">
        <span id="settings-show-progression-label" class="settingsLabel settingsLabelIndented">Show XP &amp; streaks</span>
        <button
          :class="['glassToggle', { on: progressionStore.showProgression }]"
          @click="progressionStore.setShowProgression(!progressionStore.showProgression)"
          role="switch"
          :aria-checked="progressionStore.showProgression"
          aria-labelledby="settings-show-progression-label"
        >
          <span class="glassToggleThumb"></span>
        </button>
      </div>
      <div v-show="progressionActive" class="settingsRow">
        <button class="settingsResetBtn" @click="confirmResetProgress">Reset Progress</button>
      </div>
    </div>

    <!-- Progression explainer + starter picker modal -->
    <Teleport to="body">
      <transition name="unlockFade">
        <div v-if="starterPickerVisible" class="unlockOverlay">
          <div class="unlockModal">
            <StarterPickerFlow
              ref="starterPickerRef"
              :resolved-mode="resolvedMode"
              @confirm="handleStarterConfirm"
              @skip="handleStarterSkip"
              @preview="handleStarterPreview"
              @revert-preview="handleStarterRevertPreview"
            />
          </div>
        </div>
      </transition>
    </Teleport>

    <!-- Disable progression disclosure -->
    <Teleport to="body">
      <transition name="unlockFade">
        <div v-if="disableProgressionVisible" class="unlockOverlay" @click.self="disableProgressionVisible = false">
          <div class="unlockModal">
            <div class="unlockTitle" style="color: var(--text-primary)">Disable Progression?</div>
            <div class="progressionDisclosure">
              <div class="disclosureRow disclosureOk">Your workouts and exercises will still be tracked normally.</div>
              <div class="disclosureRow disclosureWarn">You will not earn XP for sets logged while progression is off.</div>
              <div class="disclosureRow disclosureOk">Your streak is based on training days — it continues as long as you keep hitting your weekly goal, even with progression off.</div>
              <div class="disclosureRow disclosureOk">Your existing XP and unlocked themes are preserved — unlocked themes stay usable.</div>
              <div class="disclosureRow disclosureHint">To hide XP info without losing progress, use "Show XP &amp; streaks" instead.</div>
            </div>
            <button class="unlockDismiss resetConfirmDanger" @click="confirmDisableProgression">Disable Progression</button>
            <button class="resetConfirmCancel" @click="disableProgressionVisible = false">Cancel</button>
          </div>
        </div>
      </transition>
    </Teleport>

    <!-- Reset progress confirmation -->
    <Teleport to="body">
      <transition name="unlockFade">
        <div v-if="resetConfirmVisible" class="unlockOverlay" @click.self="resetConfirmVisible = false">
          <div class="unlockModal">
            <div class="unlockTitle" style="color: var(--text-primary)">Reset Progress?</div>
            <div class="resetConfirmText">This will reset your XP to 0, lock all themes, and let you pick a new starter. Your workout data is not affected.</div>
            <button class="unlockDismiss resetConfirmDanger" @click="executeResetProgress">Reset &amp; Re-pick Starter</button>
            <button class="resetConfirmCancel" @click="resetConfirmVisible = false">Cancel</button>
          </div>
        </div>
      </transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useTheme } from '../../composables/useTheme'
import { useWeightUnit } from '../../composables/useWeightUnit'
import type { ThemeId } from '../../lib/themes'
import { useProgressionStore } from '../../stores/progression'
import { MIN_WEEKLY_TARGET, MAX_WEEKLY_TARGET, sanitizeWeeklyTarget } from '../../lib/xp'
import { useProgressionCatchUp } from '../../composables/useProgressionCatchUp'
import { markMigrated } from '../../lib/xpMigration'
import { usePreferencesStore } from '../../stores/preferences'
import type { WeightGoalDirection } from '../../stores/preferences'
import { useBodyweightStore } from '../../stores/bodyweight'
import StarterPickerFlow from '../../components/StarterPickerFlow.vue'

const props = defineProps<{
  /** Arrived from a locked theme's "enable Progression" prompt: pulse the toggle. */
  highlightProgression?: boolean
}>()

const { currentTheme, resolvedMode, previewTheme, revertPreview } = useTheme()
const { weightUnit, displayWeight, toLbs } = useWeightUnit()
const progressionStore = useProgressionStore()
// Turning progression on, or settling a starter, owes the catch-up a launch
// runs: XP for the sets logged while it was off, and the weeks that ended
// unevaluated. Turning it off only re-checks the theme lock.
const { runMigrationIfNeeded, enforceThemeLock, catchUpStreaks } = useProgressionCatchUp()
const prefs = usePreferencesStore()
const bodyweightStore = useBodyweightStore()

const progressionActive = computed(() => progressionStore.progressionEnabled)

// ── Progression toggle ─────────────────────────────────────────
const progressionToggleEl = ref<HTMLElement | null>(null)
let highlightTimer: ReturnType<typeof setTimeout> | null = null

onMounted(async () => {
  if (!props.highlightProgression) return
  await nextTick()
  const el = progressionToggleEl.value
  if (!el) return
  el.scrollIntoView({ block: 'center' })
  el.classList.add('settingsRowHighlight')
  highlightTimer = setTimeout(() => el.classList.remove('settingsRowHighlight'), 2000)
})

const resetConfirmVisible = ref(false)

function confirmResetProgress() {
  resetConfirmVisible.value = true
}

function toggleProgression() {
  if (progressionActive.value) {
    disableProgressionVisible.value = true
    return
  } else {
    const realStarters: ThemeId[] = ['fire', 'water', 'luck']
    const hasRealStarter = progressionStore.starterTheme && realStarters.includes(progressionStore.starterTheme)
    if (hasRealStarter) {
      progressionStore.progressionEnabled = true
      const starter = progressionStore.starterTheme!
      if (!progressionStore.unlockedThemes.some(t => t.id === starter)) {
        progressionStore.unlockedThemes.push({ id: starter, unlockedAt: new Date().toISOString() })
      }
      progressionStore._persist()
      progressionStore._syncToSupabase()
      enforceThemeLock()
      runMigrationIfNeeded()
      catchUpStreaks()
    } else {
      progressionStore.starterTheme = null
      starterPickerRef.value?.reset()
      starterPickerVisible.value = true
    }
  }
}

const disableProgressionVisible = ref(false)

function confirmDisableProgression() {
  disableProgressionVisible.value = false
  progressionStore.progressionEnabled = false
  progressionStore._persist()
  progressionStore._syncToSupabase()
  enforceThemeLock()
}

// ── Starter picker (also re-opened by a progress reset) ────────
const starterPickerVisible = ref(false)
const starterPickerRef = ref<InstanceType<typeof StarterPickerFlow> | null>(null)

watch(starterPickerVisible, (visible) => { if (!visible) revertPreview() })

onUnmounted(() => {
  if (highlightTimer) clearTimeout(highlightTimer)
  // The picker previews themes live; a sheet torn down under it must not keep one.
  if (starterPickerVisible.value) revertPreview()
})

function executeResetProgress() {
  resetConfirmVisible.value = false
  progressionStore.epoch += 1
  progressionStore.totalXP = 0
  progressionStore.streakWeeks = 0
  progressionStore.streakHistory = []
  progressionStore.xpPerSet = {}
  progressionStore.bodyweightXPDates = []
  progressionStore.unlockedThemes = [{ id: 'pearl', unlockedAt: new Date().toISOString() }]
  progressionStore.starterTheme = null
  progressionStore.starterConfirmed = false
  progressionStore.progressionEnabled = false
  progressionStore._persist()
  progressionStore._syncToSupabase()
  markMigrated()
  starterPickerRef.value?.reset()
  starterPickerVisible.value = true
}

function handleStarterPreview(themeId: ThemeId) {
  previewTheme(themeId)
}

function handleStarterRevertPreview() {
  revertPreview()
}

function handleStarterConfirm(themeId: ThemeId, weeklyGoal: number) {
  revertPreview()
  starterPickerVisible.value = false
  progressionStore.setStarterTheme(themeId, weeklyGoal)
  currentTheme.value = themeId
  runMigrationIfNeeded()
  enforceThemeLock()
  catchUpStreaks()
}

function handleStarterSkip() {
  revertPreview()
  starterPickerVisible.value = false
  progressionStore.progressionEnabled = true
  if (!progressionStore.starterTheme) {
    progressionStore.starterTheme = 'pearl'
  }
  progressionStore._persist()
  progressionStore._syncToSupabase()
  runMigrationIfNeeded()
  catchUpStreaks()
}

// ── Weekly target ──────────────────────────────────────────────
const effectiveWeeklyTarget = computed(() =>
  progressionStore.pendingTargetChange ?? progressionStore.weeklyTarget
)

function adjustWeeklyTarget(delta: number) {
  // Clamped through the field's own guard rather than a local copy of the
  // range, so the stepper's bounds and the store's can't drift (LIFT-1505).
  progressionStore.setWeeklyTarget(sanitizeWeeklyTarget(effectiveWeeklyTarget.value + delta))
}

const weeklyGoalBonusLabel = computed(() => {
  const target = effectiveWeeklyTarget.value
  if (target >= 6) return 'Initial streak bonus: 1.5× (max)'
  if (target >= 5) return 'Initial streak bonus: 1.3×'
  if (target >= 4) return 'Initial streak bonus: 1.2×'
  if (target >= 3) return 'Initial streak bonus: 1.1×'
  return 'No streak bonus'
})

// ── Weight Goal helpers ─────────────────────────────────────────
const WEIGHT_GOALS: { id: WeightGoalDirection; label: string }[] = [
  { id: 'lose', label: 'Losing' },
  { id: 'maintain', label: 'Maintaining' },
  { id: 'gain', label: 'Gaining' },
]

const showGoalInput = ref(false)

function setGoalDirection(dir: WeightGoalDirection) {
  prefs.setWeightGoalDirection(dir)
}

function onTargetWeightInput(val: string) {
  if (prefs.weightGoal.direction === 'maintain') return
  if (!val || val.trim() === '') return
  const num = parseFloat(val)
  if (isNaN(num) || num <= 0) return
  const lbs = toLbs(num)
  prefs.setTargetForDirection(lbs)
  const current = bodyweightStore.latestWeight
  if (current != null) {
    if (lbs < current && prefs.weightGoal.direction === 'gain') {
      prefs.setWeightGoalDirection('lose')
      prefs.weightGoal.loseTarget = lbs
      prefs.weightGoal.gainTarget = null
    } else if (lbs > current && prefs.weightGoal.direction === 'lose') {
      prefs.setWeightGoalDirection('gain')
      prefs.weightGoal.gainTarget = lbs
      prefs.weightGoal.loseTarget = null
    }
  }
}

function onMaintainMinInput(val: string) {
  if (prefs.weightGoal.direction !== 'maintain') return
  const num = val.trim() === '' ? null : parseFloat(val)
  const lbs = num != null && !isNaN(num) && num > 0 ? toLbs(num) : null
  prefs.setMaintainRange(lbs, prefs.weightGoal.maintainMax)
}

function onMaintainMaxInput(val: string) {
  if (prefs.weightGoal.direction !== 'maintain') return
  const num = val.trim() === '' ? null : parseFloat(val)
  const lbs = num != null && !isNaN(num) && num > 0 ? toLbs(num) : null
  prefs.setMaintainRange(prefs.weightGoal.maintainMin, lbs)
}

function clearGoalValues() {
  prefs.clearAllGoalValues()
  showGoalInput.value = false
}
</script>
