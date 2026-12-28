/**
 * What an exercise's history says about personal records: whether it has enough
 * history to have one at all, and whether the lifter has ever set one.
 */
import type { Exercise, WorkoutSet } from '../stores/workout'
import { setDayKey } from './dates'

/**
 * Check if an exercise is "established" — has sets from a day other than the
 * given one. Until then PR detection is suppressed, so working up through the
 * warmups of a brand-new exercise is not a string of records.
 */
export function isExerciseEstablished(sets: WorkoutSet[], currentDate: string): boolean {
  const today = currentDate.slice(0, 10)
  return sets.some(s => setDayKey(s.date) !== today)
}

/**
 * Has the lifter ever beaten an earlier day's best on any exercise?
 *
 * Answers "is this their FIRST PR?" when asked before the set lands. Onboarding
 * sample rows don't count: they are nobody's record. Stops at the first PR it
 * finds, so an established lifter's history is barely read.
 */
export function hasEverHitPR(exercises: readonly Exercise[]): boolean {
  return exercises.some((exercise) => {
    if (exercise.sample) return false
    const bestByDay = new Map<string, number>()
    for (const set of exercise.sets) {
      if (set.sample) continue
      const day = setDayKey(set.date)
      bestByDay.set(day, Math.max(bestByDay.get(day) ?? 0, set.estimated1RM))
    }
    let best = 0
    for (const day of [...bestByDay.keys()].sort()) {
      const dayBest = bestByDay.get(day)!
      if (best > 0 && dayBest > best) return true
      best = Math.max(best, dayBest)
    }
    return false
  })
}
