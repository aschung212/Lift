import { computed } from 'vue'
import { useWorkoutStore } from '../stores/workout'
import { allowsZeroWeight, formatSetLoad, isLoggableWeight, setLoadParts, type SetLoadFormat } from '../lib/bodyweightLoad'
import { useWeightUnit } from './useWeightUnit'
import type { SetDraft } from './useSetDraft'

/**
 * What the log sheet's weight field means: the load it puts on the lifter once
 * bodyweight is folded in, and the words for a suggested load.
 */
export function useAddedLoad({ editingSet, selectedExerciseId, selectedExercise, weight }: SetDraft) {
  const store = useWorkoutStore()
  const { weightUnit, displayWeight, toLbs } = useWeightUnit()

  /**
   * The bodyweight (lbs) the store will fold into this exercise's next set — the
   * offset between the two weight spaces this sheet straddles (#1328), and 0 for
   * every normal exercise.
   *
   * The weight field, the routine ladder, and the last-session chips are all ADDED
   * weight (`set.weight`). Everything derived from `estimated1RM` — the live
   * estimate, the PR badge, the to-beat card, the intensity anchor — is EFFECTIVE
   * load, because `logSet` folds bodyweight in before storing it (LIFT-834). A
   * suggestion inverted out of a PR therefore has to come back across this offset
   * before it reaches the field, or it folds a second time on save: a 160 lb
   * lifter with a +25 x 5 pull-up PR was shown ~186 as an ADDED weight, which
   * saves as a ~404 e1RM and wins the PR it was only meant to match.
   *
   * In edit mode the set's OWN captured bodyweight is the offset — `updateSet`
   * preserves it — so the estimate stays the one the save will store even after
   * the lifter's weight has drifted.
   */
  const bodyweightFoldLbs = computed(() => {
    const id = selectedExerciseId.value
    if (!id || id === '__new__') return 0
    return store.bodyweightFoldFor(id, editingSet.value?.setId)
  })

  /* ── Words for a SUGGESTED load (LIFT-1486) ──────────────────────────────────
   *
   * The quick-fill surfaces in this sheet — the routine ladder's rungs, the
   * last-session chips, the ghost-arm Save label and the overload nudge — each
   * offer a weight, and on a bodyweight-loaded exercise that weight is the ADDED
   * portion, exactly like the `set.weight` LIFT-1373 stopped printing bare. Left
   * as numbers they read "0 × 12" for the ordinary pull-up: a row of chips, a
   * Save button and a nudge ("Up from 0 lbs × 12") all saying the lifter moved
   * nothing — directly above the to-beat card that already says "Bodyweight × 8".
   *
   * So they route through the same formatter, and a suggestion is worded exactly
   * like the row it becomes. Two things differ from a stored set, deliberately:
   *
   * (1) The fold is the one in effect NOW, not one captured on a past set. A
   *     suggestion describes the set it will BECOME — the tap fills the field and
   *     `logSet` folds today's bodyweight in — so a last-session chip from before
   *     the flag was enabled still reads "Bodyweight", because that is what
   *     saving it would store. Reading a LOGGED set back is the opposite rule,
   *     and `formatSetLoad` gets that right on its own: the set carries its own
   *     capture, and the label always describes what the number came from.
   *
   * (2) The input is a DISPLAY-unit number, because that is the space these call
   *     sites have already converted into (`displayWeight(rung.weightLbs)`, and
   *     the nudge's pre-rounded `displayWeight` field). The formatter's own
   *     conversion is therefore the identity — running it again would convert
   *     twice (LIFT-1315) — and the fold is converted to match, so the pair in
   *     one set-shaped value never mixes the two spaces.
   *
   * (3) The to-beat cards and the intensity rows are the same kind of surface —
   *     each sizes the set about to be logged — and LIFT-1566 brought them in,
   *     including the "Your best …" line inside each card. That line reads
   *     history, but as a statistic in ADDED space (the heaviest weight added at
   *     N reps, matched across sets whatever bodyweight each captured) set
   *     directly against the card's target, so it takes the target's fold.
   *     Worded with its own set's capture, one card could read "+30 lbs" over
   *     "25 lbs", since a set logged before any weigh-in captured nothing. A
   *     read-back that stands alone — the session plan's top set — keeps its
   *     set's own capture (`planTopSetLoad`).
   */
  const suggestionLoadFormat = computed<SetLoadFormat>(() => ({
    displayWeight: (v: number) => v,
    unit: weightUnit.value,
  }))

  function suggestionLoadSet(displayValue: number): { weight: number; bodyweight: number } {
    return { weight: displayValue, bodyweight: displayWeight(bodyweightFoldLbs.value) }
  }

  /** "Bodyweight" / "+25" / "135" — the chips and Save, which print no unit. */
  function addedLoadValue(displayValue: number): string {
    return setLoadParts(
      suggestionLoadSet(displayValue), selectedExercise.value, suggestionLoadFormat.value,
    ).value
  }

  /**
   * "Bodyweight" / "+25 lbs" / "135 lbs" — the surfaces that print a unit: the
   * overload card, the to-beat cards and the intensity rows.
   */
  function addedLoadLabel(displayValue: number): string {
    return formatSetLoad(
      suggestionLoadSet(displayValue), selectedExercise.value, suggestionLoadFormat.value,
    )
  }

  /**
   * True when the weight field means ADDED weight, so 0 is a real value and the
   * copy should say so (LIFT-1330). Keyed on the exercise's flag rather than on
   * `bodyweightFoldLbs`, which is also 0 for a lifter who has never weighed in —
   * the field still means "added" for them, and Save must not silently depend on
   * a number entered in another tab.
   */
  const isAddedWeightField = computed(() => allowsZeroWeight(selectedExercise.value))

  /**
   * The weight floor, in one place (LIFT-1330). LIFT-834 built bodyweight-loaded
   * exercises so "a pure-bodyweight rep at added = 0 still scores", and the store
   * scored it correctly from day one — but every gate in this sheet hand-rolled
   * `weight > 0`, so the single most common set the feature exists to record (a
   * plain pull-up) could never be entered. The lifter's choices were to skip it or
   * to log a fake 1 lb, which then poisons the ladder clustering, `bestWeightAtReps`
   * and the overload nudge with a rung nobody actually loaded.
   *
   * Empty stays distinct from an explicit 0: `weight` is null for an untouched
   * field, which is what keeps the "what should I add?" to-beat card alive.
   */
  const weightIsLoggable = computed(() => isLoggableWeight(weight.value, selectedExercise.value))

  /**
   * The load (lbs) a set typed into the fields right now would put on the lifter —
   * the ADDED weight plus the fold. Zero only when nothing is entered or a
   * bodyweight-loaded exercise has no bodyweight on record; the surfaces that need
   * a real load to say anything (the 1RM estimate, the reps-to-beat card) gate on
   * THIS rather than on the field, so an added-0 set is describable while a
   * genuinely zero load stays silent instead of dividing by it.
   */
  const typedLoadLbs = computed(() =>
    weightIsLoggable.value ? toLbs(weight.value!) + bodyweightFoldLbs.value : 0,
  )

  /**
   * The typed weight in the words the reps-to-beat cards print it — "+25 lbs",
   * or "Bodyweight" for an added 0 (LIFT-1566). Those cards size the set about to
   * be logged, so it is worded like any other suggestion: with the fold in effect
   * now. It used to print `displayWeight(toLbs(weight))` beside a bare unit, so a
   * plain pull-up read "0 lbs × 13" in the same card chain as "Bodyweight × 12".
   * Through the same canonical-lbs round trip the save takes, so a kg value reads
   * back as the number `logSet` will store.
   */
  const typedLoadLabel = computed(() =>
    weightIsLoggable.value ? addedLoadLabel(displayWeight(toLbs(weight.value!))) : '',
  )

  return {
    bodyweightFoldLbs, isAddedWeightField, weightIsLoggable, typedLoadLbs, typedLoadLabel,
    suggestionLoadSet, addedLoadValue, addedLoadLabel,
  }
}

export type AddedLoad = ReturnType<typeof useAddedLoad>
