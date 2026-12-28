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

/** What earlier days say about how far, and to which weights, a climb can go. */
export interface EarlierWeights {
  /** The heaviest set before today, or null when there is none. */
  heaviestLbs: number | null
  /** Weights used in recent sessions, in any order. */
  recentLbs: readonly number[]
}

/** A climb lands on a weight used lately when one is within this share of the step. */
const SNAP_SHARE = 1 / 3

/**
 * The next set of a lifter who just went up: the same step again, at the same
 * reps, moved to a weight they have used lately if one is close. Null when they
 * did not just go up, or when the step would pass the heaviest set before today:
 * one tap should not save a weight this lifter has never lifted.
 */
function climb(today: readonly PlannedSet[], { heaviestLbs, recentLbs }: EarlierWeights): PlannedSet | null {
  const last = today[today.length - 1]
  const before = today[today.length - 2]
  if (!last || !before || !isHeavier(last, before)) return null
  const step = last.weightLbs - before.weightLbs
  const target = last.weightLbs + step
  let weightLbs = target
  let closest = step * SNAP_SHARE
  for (const used of recentLbs) {
    const distance = Math.abs(used - target)
    if (used <= last.weightLbs + SAME_WEIGHT_LBS || distance > closest) continue
    weightLbs = used
    closest = distance
  }
  if (heaviestLbs !== null && weightLbs > heaviestLbs + SAME_WEIGHT_LBS) return null
  return { weightLbs, reps: last.reps }
}

export interface Offer {
  set: PlannedSet | null
  /** The offer is the plan's own next set, so its chip can be marked. */
  fromPlan: boolean
}

/**
 * What to offer after today's sets, given the plan's next set. A lifter going up
 * through weights the plan does not have is on their own climb, so the climb
 * goes on instead of returning to the plan, unless they are holding that weight
 * in place of a planned one. With no planned set left, it climbs
 * or repeats the set just logged. Going heavier never offers more reps than the
 * set just logged.
 */
export function offerNext(
  plan: readonly PlannedSet[], planned: PlannedSet | null, today: readonly PlannedSet[], earlier: EarlierWeights,
): Offer {
  const last = today[today.length - 1]
  if (!last) return { set: planned, fromPlan: planned !== null }

  const onPlan = plan.some(p => isSameWeight(p.weightLbs, last.weightLbs))
  // `followPlan` offers today's own set when it stands in for a planned straight set.
  const holding = planned !== null && isSameSet(planned, last)
  if (planned && (onPlan || holding)) return { set: capReps(planned, last), fromPlan: true }
  const climbed = climb(today, earlier)
  if (climbed) return { set: climbed, fromPlan: false }
  return planned ? { set: capReps(planned, last), fromPlan: true } : { set: last, fromPlan: false }
}

function isHeavier(a: PlannedSet, b: PlannedSet): boolean {
  return a.weightLbs > b.weightLbs && !isSameWeight(a.weightLbs, b.weightLbs)
}

function capReps(planned: PlannedSet, last: PlannedSet): PlannedSet {
  return isHeavier(planned, last) && planned.reps > last.reps
    ? { weightLbs: planned.weightLbs, reps: last.reps }
    : planned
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
