/**
 * useProgressionCatchUp — brings the weekly-goal streak up to date with the
 * training history already on the device (LIFT-1450). A week that ends is not
 * evaluated until something asks, and every launch asks (App.vue).
 */
import { useProgressionStore } from '../stores/progression'
import { useWorkoutStore } from '../stores/workout'

/** Device-local marker for the one-time target correction; holds when it ran. */
const STREAK_TARGET_CORRECTION_KEY = 'streak-target-correction-v1'

export interface UseProgressionCatchUpReturn {
  /** App.vue's launch sequence. Its doc comment covers the ordering it relies on. */
  catchUpOnLaunch: () => void
}

export function useProgressionCatchUp(): UseProgressionCatchUpReturn {
  const progressionStore = useProgressionStore()
  const workoutStore = useWorkoutStore()

  /**
   * One-time repair (#285): a localStorage eviction let Supabase restore the
   * default weekly target, so the backfilled weeks were evaluated against the
   * wrong one. A target change still staged at launch is taken as the real
   * target: it is applied, and the whole history re-evaluated against it.
   */
  function correctStreakTargetOnce(): void {
    if (localStorage.getItem(STREAK_TARGET_CORRECTION_KEY)) return
    localStorage.setItem(STREAK_TARGET_CORRECTION_KEY, new Date().toISOString())
    if (progressionStore.pendingTargetChange === null) return
    progressionStore.weeklyTarget = progressionStore.pendingTargetChange
    progressionStore.pendingTargetChange = null
    progressionStore.reEvaluateStreaks(workoutStore.workoutDates, new Date())
  }

  /**
   * The target correction, then every week that ended unevaluated.
   *
   * This runs synchronously against LOCAL state and does not wait for the
   * network: App.vue calls it from onMounted after starting auth
   * (`initAuth(initSupabase())`, deliberately not awaited), so a launch on a
   * dead uplink still evaluates its weeks. The progression read that auth
   * starts waits on the SDK, the session and the network, so it normally lands
   * after this has advanced `streakHistory`. That is why `_fetchFromSupabase`
   * merges the history (`mergeStreakHistory`) instead of adopting the server's
   * copy. Adopting it reverted the weeks evaluated here, and the fetch's own
   * sync wrote the stale streak back to the server (#1269).
   */
  function catchUpOnLaunch(): void {
    correctStreakTargetOnce()
    progressionStore.evaluatePendingWeeks(workoutStore.workoutDates, new Date())
  }

  return { catchUpOnLaunch }
}
