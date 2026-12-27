/**
 * The muscle groups the lifter chose by hand today.
 *
 * iOS drops a backgrounded app between sets. Without this note, reopening it
 * mid-workout would put the predicted session back over the one they picked.
 * Device-local like the active gym (#961), and ignored from the next day on.
 */
import { isPlainObject, loadJSON } from './storage'

export const DAY_FILTER_KEY = 'day-filter'

export interface DayFilter {
  day: string
  /** Whether the gym was picked by hand too; its name is the active gym filter. */
  gymPicked: boolean
  tags: string[]
}

export function loadDayFilter(day: string): DayFilter | null {
  const stored = loadJSON<Record<string, unknown>>(DAY_FILTER_KEY, {}, isPlainObject)
  if (stored.day !== day || !Array.isArray(stored.tags)) return null
  return {
    day,
    gymPicked: stored.gymPicked === true,
    tags: stored.tags.filter((t): t is string => typeof t === 'string'),
  }
}

export function saveDayFilter(filter: DayFilter): void {
  try {
    localStorage.setItem(DAY_FILTER_KEY, JSON.stringify(filter))
  } catch { /* storage unavailable: the choice lasts until the app closes */ }
}
