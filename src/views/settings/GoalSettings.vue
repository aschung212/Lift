<template>
  <div>
    <div class="settingsGroup">
      <div class="settingsHeader">Training days</div>
      <div class="settingsRow">
        <div class="settingsLabelGroup">
          <span class="settingsLabel">Weekly goal</span>
          <span class="settingsHint">Meet it each week to build a streak</span>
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
        <span class="settingsHint">Rest days are critical for recovery.</span>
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
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useWeightUnit } from '../../composables/useWeightUnit'
import { useProgressionStore } from '../../stores/progression'
import { MIN_WEEKLY_TARGET, MAX_WEEKLY_TARGET, sanitizeWeeklyTarget } from '../../lib/weeklyTarget'
import { usePreferencesStore } from '../../stores/preferences'
import type { WeightGoalDirection } from '../../stores/preferences'
import { useBodyweightStore } from '../../stores/bodyweight'

const { weightUnit, displayWeight, toLbs } = useWeightUnit()
const progressionStore = useProgressionStore()
const prefs = usePreferencesStore()
const bodyweightStore = useBodyweightStore()

// ── Weekly target ──────────────────────────────────────────────
const effectiveWeeklyTarget = computed(() =>
  progressionStore.pendingTargetChange ?? progressionStore.weeklyTarget
)

function adjustWeeklyTarget(delta: number) {
  // Clamped through the field's own guard rather than a local copy of the
  // range, so the stepper's bounds and the store's can't drift (LIFT-1505).
  progressionStore.setWeeklyTarget(sanitizeWeeklyTarget(effectiveWeeklyTarget.value + delta))
}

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
  const current = bodyweightStore.latestWeight
  // A target on the other side of today's weight means the other direction. All
  // of it goes through the store's actions: a field written directly shows here
  // but is never saved or synced.
  if (current != null) {
    const { direction } = prefs.weightGoal
    const flipped = lbs < current && direction === 'gain' ? 'lose'
      : lbs > current && direction === 'lose' ? 'gain'
        : null
    if (flipped) {
      prefs.setTargetForDirection(null)
      prefs.setWeightGoalDirection(flipped)
    }
  }
  prefs.setTargetForDirection(lbs)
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
