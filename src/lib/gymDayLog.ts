/**
 * Which gym was selected on the days this device logged a set.
 *
 * A set doesn't record its gym, and an exercise available at every gym can't
 * reveal it, so the session suggestions keep this small note. Device-local like
 * the active gym itself (#961); a day with no entry falls back to the gym its
 * exercises point at. A gym renamed since is ignored by the reader.
 */
import { daysBetweenISO } from './dates'
import { isPlainObject, loadJSON } from './storage'

export const GYM_DAY_LOG_KEY = 'gym-day-log'
const KEEP_DAYS = 90

export function loadGymDayLog(): Record<string, string> {
  const stored = loadJSON<Record<string, unknown>>(GYM_DAY_LOG_KEY, {}, isPlainObject)
  return Object.fromEntries(
    Object.entries(stored).filter((e): e is [string, string] => typeof e[1] === 'string'),
  )
}

/** Returns the new log, with entries too old to be read dropped. */
export function recordGymDay(log: Record<string, string>, day: string, gym: string): Record<string, string> {
  if (log[day] === gym) return log
  const next = Object.fromEntries(
    Object.entries({ ...log, [day]: gym }).filter(([d]) => daysBetweenISO(d, day) <= KEEP_DAYS),
  )
  try {
    localStorage.setItem(GYM_DAY_LOG_KEY, JSON.stringify(next))
  } catch { /* storage unavailable: suggestions fall back to exercise gyms */ }
  return next
}
