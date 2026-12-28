/**
 * Works out where a lifter is in a set list they are repeating, and so which
 * set comes next. Pure: weights are canonical lbs, order is logging order.
 */

export interface PlannedSet {
  weightLbs: number
  reps: number
}

export type PlannedSetState = 'done' | 'next' | 'skipped' | 'upcoming'

/** Absorbs kg to lbs float drift. Real plate steps are 2.5 lbs or more. */
export const SAME_WEIGHT_LBS = 1.0

/**
 * A set lighter than this share of the nearest planned one is an extra warm-up,
 * not a lighter version of it, so it does not use the planned set up.
 */
const SUBSTITUTE_FLOOR = 0.8

export function isSameWeight(a: number, b: number): boolean {
  return Math.abs(a - b) <= SAME_WEIGHT_LBS
}

export function isSameSet(a: PlannedSet, b: PlannedSet): boolean {
  return isSameWeight(a.weightLbs, b.weightLbs) && a.reps === b.reps
}

/**
 * The set after the last planned one. A lifter who just went up goes up again by
 * the same step; anyone else repeats the set just logged. With `heaviestBefore`,
 * the heaviest set before today, a climb never goes past it: one tap should not
 * save a weight this lifter has never lifted. Null means there is no such set.
 */
export function continueSets(today: readonly PlannedSet[], heaviestBefore: number | null): PlannedSet | null {
  const last = today[today.length - 1]
  const before = today[today.length - 2]
  if (!last) return null
  if (!before || last.weightLbs <= before.weightLbs || isSameWeight(last.weightLbs, before.weightLbs)) return last
  const weightLbs = 2 * last.weightLbs - before.weightLbs
  if (heaviestBefore !== null && weightLbs > heaviestBefore + SAME_WEIGHT_LBS) return last
  return { weightLbs, reps: last.reps }
}

export interface PlanProgress {
  states: PlannedSetState[]
  /** The set to do now, or null once the plan is finished. */
  next: PlannedSet | null
}

/**
 * Walk today's sets along last session's. Each one uses up the first remaining
 * planned set at its weight, or else the closest in weight. When today's weight
 * replaced a planned one and the plan holds that weight for another set, the
 * lifter is holding theirs too, so `next` is today's set rather than a planned
 * one, and no planned set is marked 'next'.
 */
export function followPlan(plan: readonly PlannedSet[], today: readonly PlannedSet[]): PlanProgress {
  const states: PlannedSetState[] = plan.map(() => 'upcoming')
  let position = 0
  let held: PlannedSet | null = null

  for (const set of today) {
    held = null
    if (position >= plan.length) break

    let match = plan.findIndex((p, i) => i >= position && isSameWeight(p.weightLbs, set.weightLbs))
    if (match === -1) {
      match = position
      for (let i = position + 1; i < plan.length; i++) {
        if (Math.abs(plan[i].weightLbs - set.weightLbs) < Math.abs(plan[match].weightLbs - set.weightLbs)) match = i
      }
      if (set.weightLbs < plan[match].weightLbs * SUBSTITUTE_FLOOR) continue
      const following = plan[match + 1]
      if (following && isSameWeight(following.weightLbs, plan[match].weightLbs)) held = set
    }

    for (let i = position; i < match; i++) states[i] = 'skipped'
    states[match] = 'done'
    position = match + 1
  }

  if (position >= plan.length) return { states, next: null }
  if (held) return { states, next: held }
  states[position] = 'next'
  return { states, next: plan[position] }
}
