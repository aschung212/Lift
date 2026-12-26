/**
 * useSetLogCeremony — everything that happens AFTER a set is written (LIFT-1448).
 *
 * `WorkoutTracker.saveSet` used to inline the whole post-write pipeline: the
 * arbitration between three celebration surfaces, their analytics events, the
 * haptic, and the rest-timer autostart. Every new
 * engagement moment had to be threaded through that one function by hand, and
 * the exclusion rules between the surfaces lived only as prose comments — the
 * shape that had already shipped a double haptic and a save with none at all
 * (see `src/lib/setCeremony.ts` for both).
 *
 * The split is: `decideSetCeremony` (pure, testable, owns the exclusion matrix)
 * decides WHAT happens; this composable performs it, in the one order the
 * pipeline actually requires; `saveSet` keeps validation, the store write and
 * the form reset.
 *
 * ## Before / after
 *
 * `captureSetCeremony` and `runSetCeremony` are a pair, adjacent over one list
 * of facts, because three of them are unrecoverable once the set is in the
 * store: the pre-write baseline PR (the burst's "old" number), whether the
 * lifter had ever logged anything (#762), and whether they had ever hit a PR.
 * Call `captureSetCeremony` before `store.logSet`, `runSetCeremony` after.
 */

import { useWorkoutStore } from '../stores/workout'
import { useProgressionStore } from '../stores/progression'
import { useAnalytics } from './useAnalytics'
import { useHaptics } from './useHaptics'
import { useSound, type SoundName } from './useSound'
import { useWeightUnit } from './useWeightUnit'
import { useRestTimer } from './useRestTimer'
import { usePRBaseline } from './usePRBaseline'
import { useAppReview, canRequestReview } from './useAppReview'
import { usePromptArbiter } from './usePromptArbiter'
import { usePRBurst } from './usePRBurst'
import { useFirstSetCelebration } from './useFirstSetCelebration'
import { useGoalCelebration } from './useGoalCelebration'
import { hasEverHitPR } from '../lib/prHistory'
import { isNative } from '../lib/platform'
import { buildSessionSummary } from '../lib/sessionSummary'
import { computeWeeklyGoal } from '../lib/weeklyGoal'
import {
  decideGoalCelebration,
  markGoalWeekCelebrated,
  readGoalCelebrationState,
} from '../lib/goalCelebration'
import {
  decideSetCeremony,
  hasCelebratedFirstSet,
  markFirstSetCelebrated,
  type SetCelebration,
  type SetCeremonyDecision,
  type SetCeremonyGoal,
  type SetCeremonyHaptic,
} from '../lib/setCeremony'

/**
 * The one sound per celebration. Total over the union, so a new lane has to
 * choose. Like the haptic it reflects what the lifter earned, not whether a
 * surface was drawn; Settings → Sounds is its only opt-out.
 */
const CELEBRATION_SOUND: Record<SetCelebration, SoundName> = {
  pr: 'pr',
  'first-set': 'success',
  goal: 'success',
  none: 'save',
}

/** Facts that only exist before the set is written. */
export interface SetCeremonySnapshot {
  /** Baseline-relative best e1RM for the exercise, BEFORE this set landed. */
  oldE1RM: number
  /** The lifter had logged no set anywhere, and the one-time flag is unburnt (#762). */
  isFirstSetEver: boolean
  /** The lifter had never hit a PR before — only the PR lane may read this. */
  isFirstPR: boolean
}

/** What was written, as the caller knows it. */
export interface SetCeremonyInput {
  exerciseId: string
  exerciseName: string
  /** Canonical-lbs load written for this set. */
  weightLbs: number
  reps: number
  /** The set's stored date — the day the share card is keyed to. */
  rawDate: string
  /** The save beat the PR baseline. */
  wasPR: boolean
}

export interface SetLogCeremonyHost {
  /** Start the rest timer. The host owns the controller instance. */
  startRestTimer: () => void
}

export interface UseSetLogCeremonyReturn {
  captureSetCeremony: (exerciseId: string) => SetCeremonySnapshot
  runSetCeremony: (input: SetCeremonyInput, before: SetCeremonySnapshot) => SetCeremonyDecision
}

export function useSetLogCeremony(host: SetLogCeremonyHost): UseSetLogCeremonyReturn {
  const store = useWorkoutStore()
  const progressionStore = useProgressionStore()
  const { logEvent } = useAnalytics()
  const { impactLight, impactHeavy, notifySuccess } = useHaptics()
  const { playSound } = useSound()
  const { weightUnit, displayWeight } = useWeightUnit()
  const { restTimerEnabled, restTimerAutoStart } = useRestTimer()
  const { prBaselineDate } = usePRBaseline()
  const { requestReviewAtMoment } = useAppReview()
  const { arbitrate } = usePromptArbiter()
  const { presentPRBurst } = usePRBurst()
  const { presentFirstSetCelebration } = useFirstSetCelebration()
  const { presentGoalCelebration } = useGoalCelebration()

  function captureSetCeremony(exerciseId: string): SetCeremonySnapshot {
    return {
      oldE1RM: store.getExercisePR(exerciseId, prBaselineDate.value),
      isFirstSetEver:
        !hasCelebratedFirstSet() && store.exercises.every(e => e.sets.length === 0),
      isFirstPR: !hasEverHitPR(store.exercises),
    }
  }

  /**
   * A PR is a peak moment to ask for an App Store rating. Routed through the
   * arbiter so two prompts never stack (LIFT-1202); the review policy itself
   * enforces Apple's per-year caps, and there is nothing to ask on the web.
   */
  function _requestReviewAtPR(): void {
    const now = Date.now()
    arbitrate(
      [
        {
          kind: 'review',
          eligible: isNative && canRequestReview(now),
          fire: () => { requestReviewAtMoment('pr', now) },
        },
      ],
      now,
    )
  }

  /**
   * The weekly-goal celebration that is due right now, or null.
   * Consulted lazily by `decideSetCeremony`: resolving it is what leads to
   * burning the week, so a PR or first-set save must never ask.
   */
  function _resolveDueGoal(): SetCeremonyGoal | null {
    const info = computeWeeklyGoal(store.exercises, progressionStore.weeklyTarget)
    const due = decideGoalCelebration(
      info.met,
      progressionStore.streakWeeks,
      readGoalCelebrationState().lastCelebratedWeek,
    )
    return due ? { ...due, target: info.target } : null
  }

  /** Present the one celebration the decision picked, with its analytics. */
  function _present(
    decision: SetCeremonyDecision,
    input: SetCeremonyInput,
    before: SetCeremonySnapshot,
  ): void {
    if (decision.celebration === 'pr') {
      // The burst reads old → new against the PR baseline, so `newE1RM` has to
      // be re-read after the write. `presentPRBurst` owns the celebrations
      // opt-out and the new <= old guard.
      presentPRBurst({
        exerciseName: input.exerciseName,
        oldE1RM: before.oldE1RM,
        newE1RM: store.getExercisePR(input.exerciseId, prBaselineDate.value),
        setWeight: input.weightLbs,
        setReps: input.reps,
        isFirstPR: before.isFirstPR,
        // Built here rather than inside PRBurst: the presentational component
        // never reaches into stores (LIFT-916).
        shareSummary: buildSessionSummary({
          rawDate: input.rawDate,
          exercises: store.exercises,
          baseline: prBaselineDate.value,
          toDisplayUnits: displayWeight,
          unitLabel: weightUnit.value,
        }),
      })
      if (before.isFirstPR) logEvent('first_pr', { exercise: input.exerciseName })
      _requestReviewAtPR()
      return
    }

    if (decision.celebration === 'first-set') {
      markFirstSetCelebrated()
      logEvent('first_set', { exercise: input.exerciseName })
      presentFirstSetCelebration()
      return
    }

    if (decision.celebration === 'goal' && decision.goal) {
      const { weekKey, streak, milestone, target } = decision.goal
      markGoalWeekCelebrated(weekKey)
      presentGoalCelebration({ streak, milestone, target })
      logEvent('weekly_goal_celebrated', { streak, milestone })
      // A streak milestone (2/4/8/12 weeks) is a distinct signal from simply
      // hitting the goal (#796).
      if (milestone) logEvent('streak_milestone', { streak, target })
    }
  }

  /**
   * Fire the ONE haptic the decision chose. `heavy-success` is a single
   * emphasis pattern, not two competing haptics — the failure this replaced was
   * two independent `notifySuccess()` calls from two owners.
   */
  function _fireHaptic(pattern: SetCeremonyHaptic): void {
    if (pattern === 'heavy-success') {
      impactHeavy()
      notifySuccess()
      return
    }
    if (pattern === 'success') {
      notifySuccess()
      return
    }
    impactLight()
  }

  function runSetCeremony(
    input: SetCeremonyInput,
    before: SetCeremonySnapshot,
  ): SetCeremonyDecision {
    const decision = decideSetCeremony({
      wasPR: input.wasPR,
      isFirstSetEver: before.isFirstSetEver,
      isFirstPR: before.isFirstPR,
      resolveGoal: _resolveDueGoal,
    })

    _present(decision, input, before)
    _fireHaptic(decision.haptic)
    playSound(CELEBRATION_SOUND[decision.celebration])

    if (restTimerEnabled.value && restTimerAutoStart.value) {
      host.startRestTimer()
    }

    return decision
  }

  return { captureSetCeremony, runSetCeremony }
}
