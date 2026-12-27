import { computed } from 'vue'
import { useWorkoutStore } from '../stores/workout'
import { isLoggableWeight } from '../lib/bodyweightLoad'
import { todayISO } from '../lib/dates'
import { epley } from '../lib/epley'
import { isExerciseEstablished } from '../lib/prHistory'
import { usePRBaseline } from './usePRBaseline'
import { useWeightUnit } from './useWeightUnit'
import type { AddedLoad } from './useAddedLoad'
import type { SetDraft } from './useSetDraft'

/** How the set being typed compares with the lifter's best, and what would beat it. */
export function useSetTargets(
  { selectedExerciseId, date, weight, reps, isEditMode }: SetDraft,
  { bodyweightFoldLbs, weightIsLoggable, typedLoadLbs }: AddedLoad,
) {
  const store = useWorkoutStore()
  const { prBaselineDate } = usePRBaseline()
  const { weightUnit, displayWeight, toLbs } = useWeightUnit()

  // The estimate this sheet shows must be the number `logSet` will store, so it
  // runs the same `epley()` over the same folded load (#1328) rather than an
  // inlined copy of the formula over the bare field value. On a bodyweight-loaded
  // pull-up the two differed by the lifter's entire bodyweight: "+25 x 5" read as
  // a ~29 lb estimated 1RM against a stored PR of ~216, so the badge below could
  // never fire no matter how heavy the set.
  const liveEstimateLbs = computed<number | null>(() => {
    if (!weightIsLoggable.value || !reps.value || reps.value < 1) return null
    // Gated on the folded load, not the field: an added-0 pull-up is a real set
    // (LIFT-1330) and estimates fine, while an added-0 set on an exercise with no
    // bodyweight on record carries no load at all and has nothing to estimate.
    if (typedLoadLbs.value <= 0) return null
    return epley(typedLoadLbs.value, reps.value)
  })

  const liveEstimate = computed(() =>
    liveEstimateLbs.value === null ? null : displayWeight(liveEstimateLbs.value),
  )

  /**
   * The best the set being typed is up against, in canonical lbs. Null while
   * editing and on an exercise with no earlier day to have set a best on.
   */
  const establishedBest = computed<number | null>(() => {
    if (isEditMode.value) return null
    const id = selectedExerciseId.value
    if (!id || id === '__new__') return null
    const exercise = store.exercises.find(e => e.id === id)
    if (!exercise) return null
    if (!isExerciseEstablished(exercise.sets, date.value || todayISO())) return null
    return store.getExercisePR(id, prBaselineDate.value) || null
  })

  const isNewPR = computed(() =>
    liveEstimateLbs.value !== null
    && establishedBest.value !== null
    && liveEstimateLbs.value > establishedBest.value,
  )

  /** `isNewPR` for a set saved straight from a suggestion, with the fields empty. */
  function wouldBePR(weightLbs: number, setReps: number): boolean {
    return establishedBest.value !== null
      && epley(weightLbs + bodyweightFoldLbs.value, setReps) > establishedBest.value
  }

  // ── PR target suggestions (inverse Epley) ──────────────────────
  // When only one field is filled, show what's needed in the other to beat the PR
  //
  // The PR is an EFFECTIVE load, so inverting it yields an effective weight; what
  // the field wants is the ADDED weight, hence the un-fold (#1328). Null covers
  // two distinct cases — nothing to beat, and bodyweight alone already beating it
  // (`bodyweightBeatsPRTarget` below owns that one, since there is no positive
  // weight to suggest).
  const prTargetAddedLbs = computed<number | null>(() => {
    if (isEditMode.value || !reps.value || reps.value < 1) return null
    // Show PR suggestion when the weight axis is still open; show the live
    // estimate once it is filled. An explicit 0 on a bodyweight-loaded exercise
    // counts as filled (LIFT-1330) — the answer to "what should I add?" is the
    // number already in the field.
    if (weightIsLoggable.value) return null
    const id = selectedExerciseId.value
    if (!id || id === '__new__') return null
    const pr = store.getExercisePR(id, prBaselineDate.value)
    if (pr <= 0) return null
    // Account for Epley rounding: round(w * (1 + r/30)) > pr triggers at pr + 0.5
    const target = pr + 0.5
    const effectiveLbs = reps.value === 1 ? target : target / (1 + reps.value / 30)
    return effectiveLbs - bodyweightFoldLbs.value
  })

  const prTargetWeight = computed<number | null>(() => {
    const addedLbs = prTargetAddedLbs.value
    if (addedLbs === null || addedLbs <= 0) return null
    // Round up once, in display units, to the nearest loadable step (2.5 kg or
    // 5 lbs). Rounding to a whole pound first cost a full 2.5 kg step (#1570).
    if (weightUnit.value === 'kg') {
      const kg = Math.ceil((addedLbs * 0.453592) / 2.5) * 2.5
      // The weight is stored to a tenth of a pound, which can land just under.
      return toLbs(kg) < addedLbs ? kg + 2.5 : kg
    }
    return Math.ceil(addedLbs / 5) * 5
  })

  // A bodyweight-loaded lifter whose own bodyweight at this rep count already
  // beats their best needs no added weight — a real state, not an error, and the
  // weight-axis twin of `prTargetReps === 0`. Its card offers exactly that —
  // added 0, which the field has held since LIFT-1330 (#1328 shipped it
  // informational-only, when it could not).
  const bodyweightBeatsPRTarget = computed(
    () => bodyweightFoldLbs.value > 0 && prTargetAddedLbs.value !== null && prTargetAddedLbs.value <= 0,
  )

  const prTargetReps = computed<number | null>(() => {
    if (isEditMode.value || !weightIsLoggable.value) return null
    if (reps.value && reps.value >= 1) return null // both filled
    const id = selectedExerciseId.value
    if (!id || id === '__new__') return null
    const pr = store.getExercisePR(id, prBaselineDate.value)
    if (pr <= 0) return null
    // The PR is an effective load, so the typed ADDED weight has to be folded
    // before it can be compared against it (#1328). An added-0 set with no
    // bodyweight on record carries no load, and "how many reps at nothing beats
    // your PR" divides by zero — there is no answer to offer (LIFT-1330).
    const wLbs = typedLoadLbs.value
    if (wLbs <= 0) return null
    // Account for Epley rounding: round(w * (1 + r/30)) > pr triggers at pr + 0.5
    if (Math.round(wLbs) > pr) return 0 // any rep beats it (1RM at this weight already exceeds PR)
    const needed = Math.ceil(30 * ((pr + 0.5) / wLbs - 1))
    // Epley at reps=1 uses weight directly (1RM = weight), not the formula.
    // If the formula says 1 rep but weight doesn't beat PR, need at least 2 reps.
    if (needed <= 1 && Math.round(wLbs) <= pr) return 2
    return needed
  })

  // ── Personal bests from actual history ──────────────────────────
  // Best reps at the entered weight (exact match in lbs). Added-0 matches the
  // exercise's own pure-bodyweight sets, so "Your best at Bodyweight: 12 reps" is
  // the rep PR to chase on a plain pull-up (LIFT-1330, worded per LIFT-1566).
  const bestRepsAtWeight = computed<number | null>(() => {
    if (!weightIsLoggable.value) return null
    const id = selectedExerciseId.value
    if (!id || id === '__new__') return null
    const exercise = store.exercises.find(e => e.id === id)
    if (!exercise) return null
    const wLbs = Math.round(toLbs(weight.value!))
    let best = 0
    for (const s of exercise.sets) {
      if (Math.round(s.weight) === wLbs && s.reps > best) best = s.reps
    }
    return best > 0 ? best : null
  })

  // Heaviest weight (lbs) at the entered rep count (exact match). The floor is
  // `isLoggableWeight`, the one LIFT-1330 put every weight gate behind: on a
  // bodyweight-loaded lift an added-0 set is a real best ("Your best at 12 reps:
  // Bodyweight" under a "+5 lbs × 12" target, LIFT-1566), which a hand-rolled
  // `> 0` hid. Elsewhere a 0 lb set says nothing, so it still never counts. Null
  // means no best at all, which is why the card tests `!== null`, not truthiness.
  const bestWeightAtReps = computed<number | null>(() => {
    if (!reps.value || reps.value < 1) return null
    const id = selectedExerciseId.value
    if (!id || id === '__new__') return null
    const exercise = store.exercises.find(e => e.id === id)
    if (!exercise) return null
    let best: number | null = null
    for (const s of exercise.sets) {
      if (s.reps !== reps.value || !isLoggableWeight(s.weight, exercise)) continue
      if (best === null || s.weight > best) best = s.weight
    }
    return best
  })

  return {
    liveEstimate, establishedBest, isNewPR, wouldBePR, prTargetWeight, prTargetReps, bodyweightBeatsPRTarget,
    bestRepsAtWeight, bestWeightAtReps,
  }
}
