/**
 * Warmup set classification.
 *
 * A set is a "warmup" if, within the same session (same date) for the same
 * exercise, it comes before the top set (highest estimated 1RM) AND its own
 * estimated 1RM is below `WARMUP_THRESHOLD × top_e1RM`. Sets at or after the top
 * set, or above the threshold, are considered working sets.
 */

import { setDayKey } from './dates'

export interface SetLike {
  id: string
  date: string
  estimated1RM: number
}

/** Fixed: a pre-top set under 75% of the session's best e1RM is a warmup. */
const WARMUP_THRESHOLD = 0.75

interface ExerciseLike {
  sets: SetLike[]
}

/** The IDs of every warmup, given exercises with their sets in the order they were logged. */
export function buildWarmupSetIds(exercises: ExerciseLike[]): Set<string> {
  const warmupIds = new Set<string>()
  for (const ex of exercises) {
    const sessions = new Map<string, SetLike[]>()
    for (const set of ex.sets) {
      const key = setDayKey(set.date)
      const session = sessions.get(key)
      if (session) session.push(set)
      else sessions.set(key, [set])
    }
    for (const session of sessions.values()) {
      const top = Math.max(...session.map((set) => set.estimated1RM))
      for (const set of session) {
        if (set.estimated1RM === top) break
        if (set.estimated1RM < top * WARMUP_THRESHOLD) warmupIds.add(set.id)
      }
    }
  }
  return warmupIds
}
