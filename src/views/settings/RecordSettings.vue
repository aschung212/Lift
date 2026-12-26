<template>
  <div>
    <div class="settingsGroup">
      <div class="settingsHeader">Your best</div>
      <!-- Strength baseline mode (#1272): what "your best" means. A lifetime
           peak is the right target on a bulk and an unreachable one deep in a
           cut, where it silences PR detection and collapses XP. Recent mode
           measures against a rolling window instead. Both resolve to the same
           baseline day key, so badges, suggestions and XP move together. -->
      <div class="settingsRow">
        <div class="settingsLabelGroup">
          <span class="settingsLabel">Measure against</span>
          <span class="settingsHint">{{ strengthBaselineHint }}</span>
        </div>
      </div>
      <div class="settingsRow">
        <div class="settingsSegment">
          <button
            v-for="mode in STRENGTH_BASELINE_MODES"
            :key="mode"
            :class="['settingsSegmentBtn', { active: strengthBaselineMode === mode }]"
            @click="onStrengthBaselineMode(mode)"
            :aria-pressed="strengthBaselineMode === mode"
          >{{ mode === 'recent' ? 'Recent' : 'Lifetime' }}</button>
        </div>
      </div>
      <div v-if="strengthBaselineMode === 'recent'" class="settingsRow">
        <span class="settingsLabel settingsLabelSecondary">Recent window</span>
        <div class="iosStepper">
          <button
            class="iosStepperBtn"
            @click="adjustRecentBaselineWeeks(-RECENT_BASELINE_WEEKS_STEP)"
            :disabled="recentBaselineWeeks <= MIN_RECENT_BASELINE_WEEKS"
            aria-label="Shorten recent window"
          >−</button>
          <span class="iosStepperValue">{{ recentBaselineWeeks }} weeks</span>
          <button
            class="iosStepperBtn"
            @click="adjustRecentBaselineWeeks(RECENT_BASELINE_WEEKS_STEP)"
            :disabled="recentBaselineWeeks >= MAX_RECENT_BASELINE_WEEKS"
            aria-label="Lengthen recent window"
          >+</button>
        </div>
      </div>
      <div class="settingsRow">
        <div class="settingsLabelGroup">
          <span class="settingsLabel">Evaluate PRs since</span>
          <span class="settingsHint">{{ baselineAnchorLabel }}</span>
        </div>
        <div class="settingsInputWrap">
          <input
            type="date"
            class="settingsInput"
            :value="prBaselineAnchor ?? ''"
            :max="todayISO()"
            @change="onBaselineDateInput(($event.target as HTMLInputElement).value)"
            aria-label="PR baseline date"
          />
          <button
            v-if="prBaselineAnchor"
            class="settingsInputClear"
            @click="clearPRBaseline()"
            aria-label="Clear PR baseline (use all time)"
          >×</button>
        </div>
      </div>
      <div class="settingsRow">
        <button class="settingsRevealBtn" @click="confirmStartNewTrainingBlock">
          Start new training block
        </button>
      </div>
      <div class="settingsRow">
        <span class="settingsHint">
          PRs are evaluated against sets on or after this date. Your XP history and past workouts are never modified.
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { usePRBaseline } from '../../composables/usePRBaseline'
import { todayISO } from '../../lib/dates'
import { useAnalytics } from '../../composables/useAnalytics'
import {
  STRENGTH_BASELINE_MODES,
  MIN_RECENT_BASELINE_WEEKS,
  MAX_RECENT_BASELINE_WEEKS,
  RECENT_BASELINE_WEEKS_STEP,
  type StrengthBaselineMode,
} from '../../lib/strengthBaseline'

const emit = defineEmits<{
  /** SettingsSheet hosts the one confirmation dialog. */
  confirm: [message: string, onConfirm: () => void]
}>()

const {
  prBaselineDate,
  prBaselineAnchor,
  strengthBaselineMode,
  recentBaselineWeeks,
  setPRBaseline,
  startNewTrainingBlock,
  clearPRBaseline,
  setStrengthBaselineMode,
  setRecentBaselineWeeks,
} = usePRBaseline()
const { logEvent } = useAnalytics()

// ── PR baseline ────────────────────────────────────────────────
function formatBaselineLabel(iso: string | null): string {
  if (!iso) return 'All time'
  const d = new Date(iso + 'T12:00:00')
  if (isNaN(d.getTime())) return 'All time'
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function onBaselineDateInput(value: string) {
  if (!value) clearPRBaseline()
  else setPRBaseline(value)
}

/**
 * One-line read-out of the baseline actually in force (#1272).
 *
 * The two controls interact: in recent mode the manual anchor still shadows the
 * rolling window whenever it is the LATER of the two, which shortens the
 * effective window below the number on the stepper. Saying "your best in the
 * last 8 weeks" there would be wrong, so the hint reports whichever floor
 * actually won rather than leaving the user to intersect them mentally.
 */
const strengthBaselineHint = computed(() => {
  const weeks = recentBaselineWeeks.value
  if (strengthBaselineMode.value === 'recent') {
    const anchor = prBaselineAnchor.value
    // The resolver returned the anchor, so the training block is the tighter
    // floor and the stepper's window is not what's in force.
    if (anchor && prBaselineDate.value === anchor) {
      return `Your best since ${formatBaselineLabel(anchor)} — newer than the ${weeks}-week window`
    }
    return `Your best in the last ${weeks} weeks`
  }
  return prBaselineAnchor.value
    ? `Your best since ${formatBaselineLabel(prBaselineAnchor.value)}`
    : 'Your best ever'
})

/**
 * Label for the manual anchor row. "All time" is the right word for an unset
 * anchor in lifetime mode, but reads as a flat contradiction next to a recent
 * window, so it degrades to "Not set" there — the row describes the anchor, and
 * the hint above already states the resolved baseline.
 */
const baselineAnchorLabel = computed(() =>
  !prBaselineAnchor.value && strengthBaselineMode.value === 'recent'
    ? 'Not set'
    : formatBaselineLabel(prBaselineAnchor.value),
)

function adjustRecentBaselineWeeks(delta: number) {
  setRecentBaselineWeeks(recentBaselineWeeks.value + delta)
}

function onStrengthBaselineMode(mode: StrengthBaselineMode) {
  setStrengthBaselineMode(mode)
  logEvent('strength_baseline_mode', { mode })
}

function confirmStartNewTrainingBlock() {
  const nextLabel = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  emit(
    'confirm',
    `Start a new training block from ${nextLabel}? PRs will be evaluated only against sets from today onward. Your XP history stays intact.`,
    () => { startNewTrainingBlock() }
  )
}
</script>
