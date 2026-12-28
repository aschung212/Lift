/**
 * AI Review — payload builder (PURE).
 *
 * Mirrors the pure style of `buildSessionSummary` (src/lib/sessionSummary.ts):
 * takes plain data in, returns a typed `CoachPayload`, with NO Pinia/store/browser
 * dependencies (only `import type` from the stores, which is erased at compile).
 * The store-backed view passes raw data in; this module does all the analysis the
 * model needs — the full per-set log, lifetime PRs, per-set relative intensities,
 * weekly volume, consistency, and bodyweight trend.
 *
 * Two correctness notes that bit prior code:
 *  - Set/bodyweight dates MUST be bucketed via `setDayKey` (#746) — it handles both
 *    the endOfDayISO and real-time storage conventions. Never `slice(0, 10)` here.
 *  - Stored weights are in POUNDS; the user's display unit may be kg. Weights are
 *    converted via `toDisplayUnits` so the numbers the model sees match the app,
 *    and `unit` is set accordingly. Intensities/reps are unit-independent.
 *
 * Identifiers (exercise/set ids, user id) are never emitted — only training data.
 */

import type { Exercise, OverloadSuggestion } from '../stores/workout'
import type { BodyweightEntry } from '../stores/bodyweight'
import { setDayKey, localDateKey } from './dates'
import { computeWeeklyGoal } from './weeklyGoal'
import {
  bestSet,
  buildDerivedAnalytics,
  countIsoWeeks,
  dayWindow,
  prAndIntensityContext,
  round1,
} from './coachAnalytics'
import {
  MAX_SETS,
  MAX_PR_ITEMS,
  MAX_VOLUME_ITEMS,
  MAX_FOCUS_ITEMS,
  MAX_SESSION_ITEMS,
  MIN_SETS_FOR_REVIEW,
  type CoachPayload,
  type SetRecord,
  type PRItem,
  type VolumeItem,
  type ConsistencyBlock,
  type FocusItem,
  type BodyweightBlock,
  type SessionDigest,
} from './aiCoach'

/** Default history window the client sends — long enough for real progression analysis. */
export const DEFAULT_WINDOW_DAYS = 112 // ~16 weeks

/** Distinct training weeks required before a review is worth offering. */
export const MIN_WEEKS_FOR_REVIEW = 2

export interface CoachEligibility {
  /** Enough signal to surface the entry point. */
  eligible: boolean
  /** Logged sets within the window. */
  totalSets: number
  /** Distinct ISO weeks (Mon-anchored) that contain at least one logged set. */
  weeksWithData: number
}

/**
 * Decide whether the AI Review button should appear. Mirrors how the Suggestions
 * drawer only shows lenses with data: require both a couple training weeks AND
 * the `MIN_SETS_FOR_REVIEW` floor. Pure and deterministic given `now`.
 */
export function coachReviewEligibility(
  exercises: Exercise[],
  now: Date = new Date(),
  windowDays: number = DEFAULT_WINDOW_DAYS,
): CoachEligibility {
  const inWindow = dayWindow(now, windowDays)
  const days = exercises.flatMap((ex) => ex.sets.map((s) => setDayKey(s.date))).filter(inWindow)
  const totalSets = days.length
  const weeksWithData = countIsoWeeks(days)
  const eligible = totalSets >= MIN_SETS_FOR_REVIEW && weeksWithData >= MIN_WEEKS_FOR_REVIEW
  return { eligible, totalSets, weeksWithData }
}

/** An exercise paired with its store-computed overload suggestion (the one non-pure input). */
export interface ExerciseOverload {
  exerciseName: string
  suggestion: OverloadSuggestion | null
}

export interface CoachDigestInput {
  exercises: Exercise[]
  bodyweightEntries: BodyweightEntry[]
  /** Store-computed overload suggestions (getOverloadSuggestion is store-bound). */
  overloads: ExerciseOverload[]
  /** The user's display weight unit, e.g. 'lbs' | 'kg'. */
  weightUnit: string
  /** Weekly training-days goal (1–7); 0 disables the consistency block. */
  weeklyTarget: number
  streakWeeks: number
  /** Convert a stored pound value to the display unit. Defaults to identity (lbs). */
  toDisplayUnits?: (lb: number) => number
  /** Injectable "now" for tests. */
  now?: Date
  /** History window in days (default ~16 weeks). */
  windowDays?: number
}

/** Local "HH:MM" for a real ISO timestamp, or undefined when absent/unparseable. */
function localTimeOfDay(iso: string | undefined): string | undefined {
  if (!iso) return undefined
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return undefined
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** Monday→today local day keys for the week containing `now`. */
function currentWeekKeys(now: Date): Set<string> {
  const dow = now.getDay() // 0=Sun
  const since = dow === 0 ? 6 : dow - 1
  const keys = new Set<string>()
  for (let i = since; i >= 0; i--) {
    const d = new Date(now)
    d.setDate(now.getDate() - i)
    keys.add(localDateKey(d))
  }
  return keys
}

/**
 * Build the full Coach payload from raw store data. Pure and deterministic given
 * `now`.
 */
export function buildCoachPayload(input: CoachDigestInput): CoachPayload {
  const {
    exercises,
    bodyweightEntries,
    overloads,
    weightUnit,
    weeklyTarget,
    streakWeeks,
    toDisplayUnits = (lb) => lb,
    now = new Date(),
    windowDays = DEFAULT_WINDOW_DAYS,
  } = input

  const conv = (lb: number) => round1(toDisplayUnits(lb))
  const inWindow = dayWindow(now, windowDays)
  const weighIns = bodyweightEntries
    .filter((e) => inWindow(setDayKey(e.date)))
    .sort((a, b) => (setDayKey(a.date) < setDayKey(b.date) ? -1 : 1))

  return {
    unit: weightUnit === 'kg' ? 'kg' : 'lb',
    sets: setRecords(exercises, inWindow, conv),
    personalRecords: personalRecords(exercises, conv),
    volume: weeklyVolume(exercises, now),
    consistency: consistency(exercises, weeklyTarget, streakWeeks, now),
    focus: focusItems(overloads, conv),
    bodyweight: bodyweightTrend(weighIns, toDisplayUnits),
    sessions: sessionDigests(exercises, inWindow),
    // Pre-computed so the model synthesizes instead of doing arithmetic over
    // hundreds of sets (#931 phase B). The latest in-window bodyweight powers the
    // strength ratios; the bodyweight opt-out passes entries=[] → no ratio.
    derived: buildDerivedAnalytics({
      exercises,
      bodyweightLb: weighIns.length > 0 ? weighIns[weighIns.length - 1].weight : null,
      toDisplayUnits,
      now,
      windowDays,
    }),
  }
}

type Convert = (lb: number) => number
type DayFilter = (dayKey: string) => boolean

/** Every set in the window, oldest first: the core ground truth. */
function setRecords(exercises: Exercise[], inWindow: DayFilter, conv: Convert): SetRecord[] {
  const items: Array<{ rec: SetRecord; day: string; time: string }> = []
  for (const ex of exercises) {
    const context = prAndIntensityContext(ex)
    for (const s of ex.sets) {
      const day = setDayKey(s.date)
      if (!inWindow(day)) continue
      const { isPR, bestThen } = context.get(s.id)!
      const rec: SetRecord = {
        exerciseName: ex.name,
        weight: conv(s.weight),
        reps: s.reps,
        e1rm: conv(s.estimated1RM),
        date: day,
      }
      // Intensity relative to the best e1RM AS OF this set (not the lifetime best),
      // so historical sets reflect how hard they were when performed.
      if (bestThen > 0) rec.intensityPct = Math.round((s.weight / bestThen) * 100)
      if (isPR) rec.isPR = true
      const timeOfDay = localTimeOfDay(s.createdAt)
      if (timeOfDay) rec.timeOfDay = timeOfDay
      // A set with no captured time (pre-#846) sorts after the timed sets of its
      // day: a known time never lands behind an unknown one. The sort is stable,
      // so sets without one keep their logged order.
      items.push({ rec, day, time: s.createdAt || '~' })
    }
  }
  return items
    .sort((a, b) => a.day.localeCompare(b.day) || (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))
    .slice(-MAX_SETS)
    .map((it) => it.rec)
}

/** Lifetime bests, highest first. */
function personalRecords(exercises: Exercise[], conv: Convert): PRItem[] {
  return exercises
    .filter((ex) => ex.sets.length > 0)
    .map((ex) => {
      const best = bestSet(ex.sets)
      return {
        exerciseName: ex.name,
        bestE1rm: conv(best.estimated1RM),
        bestWeight: conv(best.weight),
        bestReps: best.reps,
        date: setDayKey(best.date),
      }
    })
    .sort((a, b) => b.bestE1rm - a.bestE1rm)
    .slice(0, MAX_PR_ITEMS)
}

/** Sets per tag in the current week. */
function weeklyVolume(exercises: Exercise[], now: Date): VolumeItem[] {
  const weekKeys = currentWeekKeys(now)
  const counts = new Map<string, number>()
  for (const ex of exercises) {
    const sets = ex.sets.filter((s) => weekKeys.has(setDayKey(s.date))).length
    if (sets === 0) continue
    for (const tag of ex.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + sets)
  }
  return [...counts]
    .map(([tagName, weeklyVolume]) => ({ tagName, weeklyVolume }))
    .sort((a, b) => b.weeklyVolume - a.weeklyVolume)
    .slice(0, MAX_VOLUME_ITEMS)
}

function consistency(
  exercises: Exercise[],
  weeklyTarget: number,
  streakWeeks: number,
  now: Date,
): ConsistencyBlock | null {
  if (weeklyTarget <= 0) return null
  const goal = computeWeeklyGoal(exercises, weeklyTarget, now)
  return { workoutDaysThisWeek: goal.trained, weeklyTarget: goal.target, streakWeeks, goalMet: goal.met }
}

/** High-confidence overload suggestions only. */
function focusItems(overloads: ExerciseOverload[], conv: Convert): FocusItem[] {
  return overloads
    .flatMap(({ exerciseName, suggestion }) => suggestion?.confidence === 'high'
      ? {
          exerciseName,
          type: suggestion.type,
          suggestedWeight: conv(suggestion.weight),
          suggestedReps: suggestion.reps,
          reason: suggestion.reason,
        }
      : [])
    .slice(0, MAX_FOCUS_ITEMS)
}

/** Trend and change over the window, from weigh-ins sorted oldest first. */
function bodyweightTrend(weighIns: BodyweightEntry[], toDisplayUnits: Convert): BodyweightBlock | null {
  if (weighIns.length < 2) return null
  const change = toDisplayUnits(weighIns[weighIns.length - 1].weight) - toDisplayUnits(weighIns[0].weight)
  const deltaLbs = round1(change)
  return { trendDirection: deltaLbs > 0.05 ? 'up' : deltaLbs < -0.05 ? 'down' : 'flat', deltaLbs }
}

/** Per-day split and set count, oldest first; the gaps between dates are the rest days. */
function sessionDigests(exercises: Exercise[], inWindow: DayFilter): SessionDigest[] {
  const sessions = new Map<string, { tags: Set<string>; setCount: number }>()
  for (const ex of exercises) {
    for (const s of ex.sets) {
      const day = setDayKey(s.date)
      if (!inWindow(day)) continue
      const session = sessions.get(day) ?? { tags: new Set(), setCount: 0 }
      session.setCount++
      for (const tag of ex.tags ?? []) session.tags.add(tag)
      sessions.set(day, session)
    }
  }
  return [...sessions]
    .map(([date, s]) => ({ date, tags: [...s.tags], setCount: s.setCount }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-MAX_SESSION_ITEMS)
}
