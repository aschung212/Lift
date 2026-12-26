/**
 * Per-day session summary computation.
 *
 * Pure functions that aggregate workout-store data into the shape consumed
 * by `WorkoutCompleteView` and the share cards (issue #305).
 *
 * Framework-free so the share-card pipeline and tests can use it directly.
 */

import type { Exercise, WorkoutSet } from '../stores/workout'
import { setDayKey, localDateKey } from './dates'
import { effectiveSetWeight, setLoadParts, type SetLoadParts } from './bodyweightLoad'
import {
  sanitizeStrengthBaselineMode,
  type StrengthBaselineMode,
} from './strengthBaseline'

/**
 * A top set's load, already named (#1385) — `{ value: '225', unit: 'lbs' }`,
 * `{ value: '+25', unit: 'lbs' }`, or `{ value: 'Bodyweight', unit: null }`.
 *
 * The decision has to be made HERE, because `set.weight` is the ADDED portion
 * on a `bodyweightLoaded` exercise (LIFT-834) and only this function still has
 * the exercise in scope: `WorkoutCompleteView` and the share cards are
 * presentational and receive nothing but the summary (LIFT-916). Carrying the
 * decision rather than the number is what keeps every surface agreeing.
 *
 * It replaces the bare `weight: number` these two interfaces used to carry,
 * rather than sitting beside it. That number printed a pure-bodyweight best
 * set as "0 × 12" under a "🏆 Best set" heading — beside `e1RM`, which is the
 * stored, bodyweight-FOLDED value, so one card said the lifter moved nothing
 * and estimated a 224 lb max two lines apart — and offered to render it into
 * an image the user posts. Deleting the field is what stops a new card
 * reaching for it: a regex guard can only catch the surfaces it thinks to look
 * at, whereas the missing field is a
 * `vue-tsc` error in every `src/` file that reads it — templates included, and
 * before any of them has a test. What the type cannot decide is whether a
 * caller appends `unitLabel` to a load whose unit is deliberately absent;
 * `cardRender.test.ts` sweeps that across the whole card registry.
 *
 * Parts rather than a string because `BestSetCard` styles the unit separately
 * from the number. Join them with `joinLoadParts` — never `${value} ${unit}`,
 * which prints "Bodyweight lbs".
 */
export interface SessionHighlight {
  exerciseId: string
  name: string
  load: SetLoadParts
  reps: number
  e1RM: number
  badge: 'PR' | 'rep PR' | ''
  volume: number
}

export interface SessionBestSet {
  exerciseId: string
  name: string
  load: SetLoadParts
  reps: number
  e1RM: number
  isPR: boolean
}

export interface SessionSummary {
  rawDate: string             // YYYY-MM-DD (key used everywhere internally)
  date: string                // 'Tue, Apr 22' formatted for display
  duration: string            // 'Xh Ym' / 'Ym' / '—' when the span is unknowable
  totalVolume: number         // Σ weight × reps, in display units
  setsCompleted: number
  exercises: number           // distinct exercise count for the date
  prs: number                 // weight/e1RM PRs (one per exercise, deduped)
  repPRs: number              // rep-at-weight PRs (one per exercise, deduped)
  bestSet: SessionBestSet | null
  highlights: SessionHighlight[]
  /** Display unit label for any weight field — 'lbs' or 'kg'. */
  unitLabel: string
  /**
   * Strength baseline the `isPR` flags were measured against, so the surfaces
   * built from this summary can NAME what they are celebrating (LIFT-1459).
   *
   * Carried on the summary for the same reason `unitLabel` is: the share cards
   * and `WorkoutCompleteView` are presentational and hold no store access
   * (LIFT-916), so everything they need to render a label has to travel with
   * the data. Read it through `prCopy()` rather than branching on it, and never
   * re-measure from it — it describes stored flags, it does not produce them.
   */
  baselineMode: StrengthBaselineMode
}

export interface SessionSummaryInput {
  rawDate: string
  exercises: Exercise[]
  /**
   * The PR baseline day key in force (`usePRBaseline().prBaselineDate`), so a
   * set the log sheet celebrated as a PR is one here too. Null or absent
   * measures against everything logged before the day.
   */
  baseline?: string | null
  /**
   * Convert the stored weight (always pounds) to the user's display units.
   * Defaults to identity (no conversion). Pass `useTheme().displayWeight`
   * when called from a Vue context so cards render the correct numbers.
   */
  toDisplayUnits?: (lbValue: number) => number
  /** Label to surface alongside weight values. Defaults to 'lbs'. */
  unitLabel?: string
  /**
   * Baseline mode in force (`usePRBaseline().strengthBaselineMode`). Defaults
   * to 'lifetime' — the historical wording — for a caller that has none.
   */
  baselineMode?: StrengthBaselineMode
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/** Format YYYY-MM-DD as 'Tue, Apr 22' in local time. */
export function formatSessionDate(rawDate: string): string {
  const [y, m, d] = rawDate.split('-').map(Number)
  if (!y || !m || !d) return rawDate
  const local = new Date(y, m - 1, d)
  return `${WEEKDAY_SHORT[local.getDay()]}, ${MONTH_SHORT[local.getMonth()]} ${local.getDate()}`
}

/** Return Monday→Sunday array of YYYY-MM-DD for the week containing rawDate. */
export function weekRange(rawDate: string): string[] {
  const [y, m, d] = rawDate.split('-').map(Number)
  const local = new Date(y, m - 1, d)
  // JS: 0=Sun, 1=Mon, ... 6=Sat. Shift so Monday=0.
  const dayIdx = (local.getDay() + 6) % 7
  const monday = new Date(local)
  monday.setDate(local.getDate() - dayIdx)
  const out: string[] = []
  for (let i = 0; i < 7; i++) {
    const day = new Date(monday)
    day.setDate(monday.getDate() + i)
    out.push(localDateKey(day))
  }
  return out
}

/** Format a millisecond duration as 'Xh Ym' / 'Ym' / '<1m'. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 60_000) return '<1m'
  const totalMin = Math.round(ms / 60_000)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0) return `${m}m`
  if (m === 0) return `${h}h`
  return `${h}h ${m}m`
}

/**
 * `endOfDayISO` lands sets between 23:59:00.000Z and 23:59:59.999Z — bulk-add
 * and legacy paths look like a sub-minute span. Treat anything in that window as
 * "duration unknown" rather than misleading the user with a fake "<1m".
 *
 * Detection is string-based (UTC) because the underlying timestamps are produced
 * via `endOfDayISO()` and `Date.toISOString()` — both always Z-suffixed.
 */
function isEndOfDayJitter(iso: string): boolean {
  return iso.slice(11, 16) === '23:59'
}

/**
 * The real wall-clock instant a set was logged, or `null` when that is either
 * unknowable or knowable but not part of this session.
 *
 * Two conventions feed this (#746 / #1288):
 *  - `createdAt` (#846) is a true UTC instant stamped by `logSet` at the moment
 *    the set was entered. Every set logged since then carries one — which is the
 *    whole point: the set's `date` is an `endOfDayISO` stamp carrying the chosen
 *    calendar day and no time of day, so `date` alone can never yield a span.
 *  - Legacy sets predate `createdAt`. Their `date` is either an end-of-day stamp
 *    (genuinely no time on it) or, on `logSet`'s no-date path, a real instant
 *    that doubles as the log time.
 *
 * A `createdAt` counts only when it lands on the local day the set is FILED
 * under. A set back-dated through the date subtitle — or a pre-#846 set whose
 * server `created_at` defaulted to its sync time on fetch — carries a real
 * instant from some *other* day, and folding that into the span reports a
 * 45-minute session as "3d 6h". That is the same protection `isEndOfDayJitter`
 * already gave the legacy path, restated against the timestamp that now exists.
 *
 * The filed day comes from `setDayKey`, which is the reconciliation point for
 * both storage conventions (#746) — the same day the rest of the app files the
 * set under.
 */
function sessionInstant(set: WorkoutSet): number | null {
  if (set.createdAt) {
    const t = Date.parse(set.createdAt)
    if (Number.isNaN(t)) return null
    return localDateKey(new Date(t)) === setDayKey(set.date) ? t : null
  }
  if (isEndOfDayJitter(set.date)) return null
  const t = Date.parse(set.date)
  return Number.isNaN(t) ? null : t
}

/** Pure: compute per-day session summary. */
export function buildSessionSummary(input: SessionSummaryInput): SessionSummary {
  const { rawDate, exercises, baseline = null } = input
  const toDisplay = input.toDisplayUnits ?? ((lb: number) => lb)
  const unitLabel = input.unitLabel ?? 'lbs'
  const baselineMode = sanitizeStrengthBaselineMode(input.baselineMode)
  /** Round small per-set values nicely; volume gets the same treatment then string-formatted. */
  const cv = (lb: number) => {
    const v = toDisplay(lb)
    return Number.isInteger(v) ? v : Math.round(v * 10) / 10
  }
  // Same conversion + rounding the numbers above get, so a load reads exactly
  // as it used to wherever it is still a plain number.
  const loadFormat = { displayWeight: cv, unit: unitLabel }

  // `rawDate` arrives as a LOCAL day key (`todayISO()` / the log sheet's date),
  // so every `set.date` compared against it must go through `setDayKey` — the
  // single reconciliation point for the two stored date conventions (#746).
  // A raw `toLocalDateKey` shifts every UI-logged `…T23:59Z` stamp a day forward
  // east of UTC, which matched nothing and emptied the whole summary (#1291).
  const dayKey = rawDate
  const todaysByExercise = new Map<string, { ex: Exercise; sets: WorkoutSet[] }>()
  for (const ex of exercises) {
    const todays = ex.sets.filter((s) => setDayKey(s.date) === dayKey)
    if (todays.length > 0) todaysByExercise.set(ex.id, { ex, sets: todays })
  }

  let totalVolume = 0
  let setsCompleted = 0
  let bestSet: SessionBestSet | null = null
  const highlights: SessionHighlight[] = []
  let prCount = 0
  let repPRCount = 0

  for (const { ex, sets } of todaysByExercise.values()) {
    let exVolume = 0
    let topSet: WorkoutSet | null = null
    let bestE1RM = -1
    let exerciseHasPR = false
    let exerciseHasRepPR = false

    // Prior sets (strictly before today, on or after the PR baseline). Used
    // both for PR detection AND for rep-PR-at-weight comparison.
    const priorSets = ex.sets.filter((s) => {
      const key = setDayKey(s.date)
      return key < dayKey && (!baseline || key >= baseline)
    })
    const priorMaxE1RM = priorSets.length === 0 ? null : Math.max(...priorSets.map((s) => s.estimated1RM))
    const priorRepsByWeight = new Map<number, number>()
    for (const s of priorSets) {
      const cur = priorRepsByWeight.get(s.weight) ?? 0
      if (s.reps > cur) priorRepsByWeight.set(s.weight, s.reps)
    }

    for (const s of sets) {
      setsCompleted++
      const vol = effectiveSetWeight(s, ex) * s.reps
      totalVolume += vol
      exVolume += vol
      if (s.estimated1RM > bestE1RM) {
        bestE1RM = s.estimated1RM
        topSet = s
      }

      if (priorMaxE1RM !== null && s.estimated1RM > priorMaxE1RM) exerciseHasPR = true
      const priorReps = priorRepsByWeight.get(s.weight) ?? 0
      if (priorReps > 0 && s.reps > priorReps) exerciseHasRepPR = true
    }

    if (exerciseHasPR) prCount++
    if (exerciseHasRepPR) repPRCount++

    if (topSet) {
      const badge: SessionHighlight['badge'] = exerciseHasPR ? 'PR' : exerciseHasRepPR ? 'rep PR' : ''
      highlights.push({
        exerciseId: ex.id,
        name: ex.name,
        load: setLoadParts(topSet, ex, loadFormat),
        reps: topSet.reps,
        e1RM: cv(topSet.estimated1RM),
        badge,
        volume: cv(exVolume),
      })
      if (!bestSet || topSet.estimated1RM > bestSet.e1RM) {
        bestSet = {
          exerciseId: ex.id,
          name: ex.name,
          load: setLoadParts(topSet, ex, loadFormat),
          reps: topSet.reps,
          e1RM: cv(topSet.estimated1RM),
          isPR: exerciseHasPR,
        }
      }
    }
  }

  highlights.sort((a, b) => b.volume - a.volume)

  // Duration: span between the earliest and latest real log instants on the
  // date — `createdAt` where present, else a legacy real-time `date`. See
  // `sessionInstant` for which timestamps qualify and why. Sessions with no
  // qualifying instant (all-legacy or fully back-dated) keep the em dash rather
  // than inventing a span.
  let duration = '—'
  const realTimestamps: number[] = []
  for (const { sets } of todaysByExercise.values()) {
    for (const s of sets) {
      const t = sessionInstant(s)
      if (t !== null) realTimestamps.push(t)
    }
  }
  if (realTimestamps.length > 1) {
    const span = Math.max(...realTimestamps) - Math.min(...realTimestamps)
    duration = formatDuration(span)
  } else if (realTimestamps.length === 1) {
    duration = '<1m'
  }

  return {
    rawDate,
    date: formatSessionDate(rawDate),
    duration,
    totalVolume: cv(totalVolume),
    setsCompleted,
    exercises: todaysByExercise.size,
    prs: prCount,
    repPRs: repPRCount,
    bestSet,
    highlights,
    unitLabel,
    baselineMode,
  }
}
