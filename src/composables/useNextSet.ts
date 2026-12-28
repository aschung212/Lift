import { computed, onUnmounted, ref, type ComputedRef } from 'vue'
import { useWorkoutStore } from '../stores/workout'
import { setDayKey } from '../lib/dates'
import { followPlan, isSameSet, isSameWeight, offerNext, type EarlierWeights, type Offer, type PlannedSet, type PlannedSetState } from '../lib/nextSet'
import { useToday } from '../lib/today'
import { useHaptics } from './useHaptics'
import { useWeightUnit } from './useWeightUnit'
import type { PlateStack } from './usePlateStack'
import type { SetDraft } from './useSetDraft'
import type { UsualLadderState } from './useUsualLadder'

/**
 * The set the lifter is most likely about to do, offered as a one-tap save.
 *
 * It comes from the routine, else from last session, adjusted to the sets just
 * logged (`offerNext`). `followLastSession` is true while the sheet shows the
 * Last lens, so Save always agrees with the chip that is highlighted.
 */
export function useNextSet(
  { selectedExerciseId, selectedExercise, date, weight, weightStr, repsStr, isLogForExercise }: SetDraft,
  { plateMode, currentPlates, platesForWeight, syncPlateWeight }: PlateStack,
  { usualLadder, ladderActive, rungStates, nextRung, overloadNudge }: UsualLadderState,
  followLastSession: ComputedRef<boolean>,
) {
  const store = useWorkoutStore()
  const today = useToday()
  const { impactLight } = useHaptics()
  const { displayWeight, toLbs } = useWeightUnit()

  const lastSession = computed(() => store.getLastSession(selectedExerciseId.value, today.value))

  const lastSessionPlan = computed<PlannedSet[]>(() =>
    (lastSession.value?.sets ?? []).map(s => ({ weightLbs: s.weight, reps: s.reps })),
  )

  /** Last session is worth its own lens only when it says something the routine doesn't. */
  const lastSessionDiffers = computed(() => {
    const plan = lastSessionPlan.value
    if (plan.length === 0) return false
    const rungs = ladderActive.value ? usualLadder.value!.rungs : []
    return plan.length !== rungs.length || plan.some((s, i) => !isSameSet(s, rungs[i]))
  })

  /** Sets already logged on the sheet's date, in logging order. */
  const daySets = computed<PlannedSet[]>(() =>
    (selectedExercise.value?.sets ?? [])
      .filter(s => setDayKey(s.date) === date.value)
      .map(s => ({ weightLbs: s.weight, reps: s.reps })),
  )

  /** The set just logged, for "again". */
  const previousSet = computed<PlannedSet | null>(() => daySets.value[daySets.value.length - 1] ?? null)

  // Another day's sheet is a correction, not a session being worked through, so
  // only today follows last session.
  const lastSessionProgress = computed(() =>
    followPlan(lastSessionPlan.value, date.value === today.value ? daySets.value : []),
  )

  /** Enough sessions to hold the weights a lifter moves between. */
  const RECENT_SESSIONS = 8

  const earlierWeights = computed<EarlierWeights>(() => {
    const byDay = new Map<string, number[]>()
    for (const s of selectedExercise.value?.sets ?? []) {
      const day = setDayKey(s.date)
      if (day >= today.value) continue
      byDay.set(day, [...(byDay.get(day) ?? []), s.weight])
    }
    const all = [...byDay.values()].flat()
    return {
      heaviestLbs: all.length ? Math.max(...all) : null,
      recentLbs: [...byDay.keys()].sort().slice(-RECENT_SESSIONS).flatMap(day => byDay.get(day)!),
    }
  })

  const offer = computed<Offer>(() => {
    if (!isLogForExercise.value) return { set: null, fromPlan: false }
    if (date.value !== today.value) return { set: previousSet.value, fromPlan: false }
    const followsRoutine = ladderActive.value && !followLastSession.value
    return offerNext(
      followsRoutine ? usualLadder.value!.rungs : lastSessionPlan.value,
      followsRoutine ? nextRung.value : lastSessionProgress.value.next,
      daySets.value,
      earlierWeights.value,
    )
  })
  const nextSet = computed(() => offer.value.set)

  /** Chip states, with none marked next while Save offers a set that isn't in the plan. */
  const markNext = (states: PlannedSetState[]) =>
    offer.value.fromPlan ? states : states.map(s => s === 'next' ? 'upcoming' : s)
  const routineStates = computed(() => markNext(rungStates.value))
  const lastSessionStates = computed(() =>
    date.value === today.value ? markNext(lastSessionProgress.value.states) : [],
  )

  /** The set a chip shows: the next one shows what Save will log, reps included. */
  function chipSet(planned: PlannedSet, state: PlannedSetState | undefined): PlannedSet {
    return state === 'next' && nextSet.value ? nextSet.value : planned
  }

  /** The set just logged, when Save isn't already offering it. */
  const repeatableSet = computed<PlannedSet | null>(() => {
    const previous = previousSet.value
    if (!isLogForExercise.value || !previous) return null
    return nextSet.value && isSameSet(nextSet.value, previous) ? null : previous
  })

  // ── One-tap save ("ghost") ─────────────────────────────────────
  // With the fields empty, the next set shows as placeholders and Save commits
  // it directly. The fields stay genuinely empty, so the settled "fields cleared
  // after save" pattern holds.
  //
  // Two things disarm it besides typing:
  // - ghostJustSaved: a brief cooldown after EVERY save, so an iOS double-tap
  //   can't log a second set. Clearing the fields used to be that guard for a
  //   typed set, but now an empty sheet can be saved.
  // - overloadNudge: it offers a heavier set than the armed one, and two
  //   near-identical numbers with opposite tap meanings would sit side by side.
  const ghostJustSaved = ref(false)
  let rearmTimer: ReturnType<typeof setTimeout> | null = null
  const GHOST_REARM_MS = 500

  const ghostArmed = computed(() => {
    if (!nextSet.value || repsStr.value !== '' || ghostJustSaved.value || overloadNudge.value) return false
    // The plate card always shows a weight, so there Save can only offer the
    // reps, and only while the bar is loaded for the set it names.
    if (plateMode.value) return weight.value !== null && isSameWeight(toLbs(weight.value), nextSet.value.weightLbs)
    return weightStr.value === ''
  })

  function clearRearmTimer() {
    if (rearmTimer) { clearTimeout(rearmTimer); rearmTimer = null }
  }

  function pauseGhost() {
    clearRearmTimer()
    ghostJustSaved.value = true
    rearmTimer = setTimeout(() => { ghostJustSaved.value = false }, GHOST_REARM_MS)
  }

  function resetGhost() {
    clearRearmTimer()
    ghostJustSaved.value = false
    adoptedWeight.value = null
  }

  onUnmounted(clearRearmTimer)

  // ── Same weight, different reps ────────────────────────────────
  /** The weight `adoptWeight` put in the field, so a tap there can replace it whole. */
  const adoptedWeight = ref<string | null>(null)

  /**
   * Entering reps while a set is offered accepts its weight: "185, but only 7"
   * should not need the 185 typed. Call before the reps change, which disarms.
   */
  function adoptWeight() {
    if (!ghostArmed.value || weightStr.value !== '') return
    adoptedWeight.value = weightStr.value = String(displayWeight(nextSet.value!.weightLbs))
  }

  const weightIsAdopted = computed(() => adoptedWeight.value !== null && weightStr.value === adoptedWeight.value)

  /** Put a suggested set in the fields. It never saves. */
  function fillSet(set: PlannedSet) {
    const display = displayWeight(set.weightLbs)
    // The plate layer works in display units.
    const plates = plateMode.value ? platesForWeight(display) : null
    if (plates) {
      currentPlates.value = plates
      syncPlateWeight()
    } else {
      weightStr.value = String(display)
    }
    repsStr.value = String(set.reps)
    impactLight()
  }

  return {
    lastSession, lastSessionPlan, lastSessionDiffers, lastSessionStates, routineStates, chipSet,
    nextSet, repeatableSet, ghostArmed, pauseGhost, resetGhost,
    adoptWeight, weightIsAdopted, fillSet,
  }
}
