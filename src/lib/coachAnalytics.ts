/**
 * AI Review — derived analytics (PURE) (#931 phase B).
 *
 * The export is read by a chat model with no compute:
 * making the model do arithmetic over hundreds of sets drifts on exactly the
 * numbers users care about. So the app pre-computes the analyses here and ships
 * them as the payload's `derived` block; the prompt tells the model to trust
 * these over its own math and synthesize instead of calculating.
 *
 * Mirrors `coachDigest.ts` conventions:
 *  - Pure: plain data in, typed block out; `import type` only from stores.
 *  - Set dates bucketed via `setDayKey` (#746) — never `slice(0, 10)`.
 *  - Stored weights are POUNDS; converted via `toDisplayUnits` so derived numbers
 *    match the rest of the payload.
 *
 * Honesty constraints baked in:
 *  - e1RM-based claims carry reliability flags: a window-best set at >10 reps is
 *    an inflated estimate; machine/bodyweight lifts aren't comparable to external
 *    strength standards. Classification is two-layered (`resolveExerciseKind`):
 *    an `equipment` value saved by an older version (synced) wins, and the
 *    NAME HEURISTIC (`classifyExercise`) — deliberately conservative, `unknown`
 *    when unsure — is the fallback for never-classified exercises.
 *  - `exerciseOrder` computes ONLY from sets with a real `createdAt` timestamp.
 *    For untimestamped sets, within-day order across exercises is array-iteration
 *    order, not performed order — feeding that to the model would fabricate data.
 */

import type { Exercise, WorkoutSet } from '../stores/workout'
import { setDayKey, localDateKey, daysBetweenISO } from './dates'
import {
  MAX_PROGRESSION_ITEMS,
  MAX_RELIABLE_1RM_ITEMS,
  MAX_RAMP_ITEMS,
  MAX_MUSCLE_STAT_ITEMS,
  MAX_ORDER_ITEMS,
  type DerivedAnalytics,
  type ProgressionItem,
  type Reliable1RMItem,
  type WarmupRampItem,
  type ExerciseOrderItem,
  type ReliabilityFlag,
} from './aiCoach'

// ---- Exercise classification ----
// Equipment is detected from the exercise name. A value a user saved when it was
// still editable (synced via the `equipment` column) wins over the heuristic.

export type ExerciseKind = 'free_weight' | 'machine' | 'bodyweight' | 'unknown'

export const EXERCISE_EQUIPMENT_KINDS = ['free_weight', 'machine', 'bodyweight'] as const

/** The user-settable subset of `ExerciseKind` — 'unknown' is never stored, it IS unset. */
export type ExerciseEquipment = (typeof EXERCISE_EQUIPMENT_KINDS)[number]

/**
 * Normalize a persisted/remote equipment value. Returns undefined for anything
 * that isn't exactly one of the known kinds — corrupt storage or a newer client's
 * value degrades to "unset" (heuristic) rather than throwing or misclassifying.
 */
export function sanitizeExerciseEquipment(raw: unknown): ExerciseEquipment | undefined {
  return (EXERCISE_EQUIPMENT_KINDS as readonly string[]).includes(raw as string)
    ? (raw as ExerciseEquipment)
    : undefined
}

/** Explicit user classification wins; otherwise fall back to the name heuristic. */
export function resolveExerciseKind(exercise: Pick<Exercise, 'name' | 'equipment'>): ExerciseKind {
  return exercise.equipment ?? classifyExercise(exercise.name)
}

/** Substrings that mark a lift as machine/cable-loaded (not standards-comparable). */
const MACHINE_MARKERS = [
  'machine', 'cable', 'smith', 'pulldown', 'pull-down', 'pushdown', 'push-down',
  'leg press', 'leg extension', 'leg curl', 'hack squat', 'pec deck', 'pec fly',
  'chest press', 'shoulder press machine', 'seated row', 'face pull', 'lat raise cable',
  'hip abduction', 'hip adduction', 'calf raise machine', 'assisted',
]

/** Substrings that mark a bodyweight movement (load = the athlete, not the bar). */
const BODYWEIGHT_MARKERS = [
  'pull-up', 'pull up', 'pullup', 'chin-up', 'chin up', 'chinup',
  'push-up', 'push up', 'pushup', 'dip', 'muscle-up', 'muscle up',
  'plank', 'sit-up', 'sit up', 'crunch', 'leg raise', 'bodyweight',
]

/** Substrings that mark a barbell/dumbbell lift (standards-comparable). */
const FREE_WEIGHT_MARKERS = [
  'barbell', 'dumbbell', 'db ', ' bb ', 'bench press', 'incline press', 'overhead press',
  'ohp', 'squat', 'deadlift', 'rdl', 'romanian', 'row', 'curl', 'press', 'lunge',
  'shrug', 'snatch', 'clean', 'jerk', 'good morning', 'hip thrust', 'skullcrusher',
  'skull crusher', 'lateral raise', 'front raise', 'fly', 'pullover', 'kettlebell',
]

/**
 * Classify by name. Order matters: machine markers win (a "seated row" is a cable
 * stack even though "row" is a free-weight marker), then bodyweight, then free
 * weight. Anything else is `unknown` — conservatively excluded from
 * standards-comparable outputs rather than guessed.
 */
export function classifyExercise(name: string): ExerciseKind {
  const n = ` ${name.toLowerCase().trim()} `
  if (MACHINE_MARKERS.some((m) => n.includes(m))) return 'machine'
  if (BODYWEIGHT_MARKERS.some((m) => n.includes(m))) return 'bodyweight'
  if (FREE_WEIGHT_MARKERS.some((m) => n.includes(m))) return 'free_weight'
  return 'unknown'
}

// ---- Helpers shared with coachDigest.ts ----

export function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Append to the list under `key`, starting it if need be. */
function addTo<K, V>(lists: Map<K, V[]>, key: K, value: V): void {
  const list = lists.get(key)
  if (list) list.push(value)
  else lists.set(key, [value])
}

/** Whether a day key falls in the `windowDays` up to and including `now`. */
export function dayWindow(now: Date, windowDays: number): (dayKey: string) => boolean {
  const start = new Date(now)
  start.setDate(now.getDate() - windowDays)
  const startKey = localDateKey(start)
  const nowKey = localDateKey(now)
  return (dayKey) => dayKey >= startKey && dayKey <= nowKey
}

/** Distinct ISO weeks (Mon-anchored) covered by some local day keys. */
export function countIsoWeeks(dayKeys: Iterable<string>): number {
  const weeks = new Set<string>()
  for (const key of dayKeys) {
    const [y, m, d] = key.split('-').map(Number)
    const date = new Date(y, (m || 1) - 1, d || 1)
    // Shift to the week's Thursday, the ISO anchor (1=Mon..7=Sun).
    date.setDate(date.getDate() + 4 - (date.getDay() || 7))
    const yearStart = new Date(date.getFullYear(), 0, 1)
    const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7)
    weeks.add(`${date.getFullYear()}-W${week}`)
  }
  return weeks.size
}

/** The set with the highest e1RM; the first of them on a tie. `sets` is never empty. */
export function bestSet(sets: WorkoutSet[]): WorkoutSet {
  return sets.reduce((best, s) => (s.estimated1RM > best.estimated1RM ? s : best))
}

/**
 * Per-set context from a single chronological pass:
 *  - `isPR`: this set was an all-time e1RM PR at the moment it was performed
 *    (stays true even if a later set beat it — it reflects PR-at-execution).
 *  - `bestThen`: the best e1RM achieved up to AND including this set — the
 *    denominator for intensity-at-the-time, so a hard set early in the history
 *    isn't divided by a PR the user hadn't hit yet.
 */
export function prAndIntensityContext(exercise: Exercise): Map<string, { isPR: boolean; bestThen: number }> {
  const ctx = new Map<string, { isPR: boolean; bestThen: number }>()
  const ordered = [...exercise.sets].sort((a, b) => a.date.localeCompare(b.date))
  let runningMax = 0
  for (const s of ordered) {
    const isPR = s.estimated1RM > runningMax
    if (isPR) runningMax = s.estimated1RM
    ctx.set(s.id, { isPR, bestThen: runningMax })
  }
  return ctx
}

// ---- Input ----

export interface DerivedAnalyticsInput {
  exercises: Exercise[]
  /** Latest bodyweight in POUNDS within the window, or null (opt-out / no data). */
  bodyweightLb?: number | null
  /** Convert a stored pound value to the display unit. Defaults to identity (lbs). */
  toDisplayUnits?: (lb: number) => number
  now?: Date
  windowDays?: number
}

/** One exercise's sets within the window; never empty. */
interface ExerciseWindow {
  exercise: Exercise
  kind: ExerciseKind
  /** [dayKey, sets in array (≈ logged) order], oldest day first. */
  days: [string, WorkoutSet[]][]
  all: WorkoutSet[]
}

type Convert = (lb: number) => number

/**
 * Build the `derived` block. Pure and deterministic given `now`. Every list is
 * capped to the contract limits in `aiCoach.ts`.
 */
export function buildDerivedAnalytics(input: DerivedAnalyticsInput): DerivedAnalytics {
  const {
    exercises,
    bodyweightLb = null,
    toDisplayUnits = (lb) => lb,
    now = new Date(),
    windowDays = 112,
  } = input
  const windows = windowExercises(exercises, dayWindow(now, windowDays))
  return {
    perExerciseProgression: progression(windows, toDisplayUnits),
    reliable1RM: reliable1RM(windows, toDisplayUnits, bodyweightLb),
    warmupRamp: warmupRamp(windows),
    sessionShape: sessionShape(windows),
    ...muscleStats(windows),
    intensityDistribution: intensityDistribution(windows),
    repRangeDistribution: repRangeDistribution(windows),
    exerciseOrder: exerciseOrder(windows),
  }
}

function windowExercises(exercises: Exercise[], inWindow: (dayKey: string) => boolean): ExerciseWindow[] {
  return exercises.flatMap((exercise) => {
    const days = new Map<string, WorkoutSet[]>()
    for (const s of exercise.sets) {
      const key = setDayKey(s.date)
      if (inWindow(key)) addTo(days, key, s)
    }
    if (days.size === 0) return []
    return {
      exercise,
      kind: resolveExerciseKind(exercise),
      days: [...days].sort(([a], [b]) => (a < b ? -1 : 1)),
      all: [...days.values()].flat(),
    }
  })
}

/** Per-exercise progression; needs at least two training days. */
function progression(windows: ExerciseWindow[], toDisplayUnits: Convert): ProgressionItem[] {
  const conv = (lb: number) => round1(toDisplayUnits(lb))
  return windows
    .filter((w) => w.days.length >= 2)
    .map((w) => {
      const [firstKey, firstSets] = w.days[0]
      const [lastKey, lastSets] = w.days[w.days.length - 1]
      const firstE1rm = bestSet(firstSets).estimated1RM
      const recentE1rm = bestSet(lastSets).estimated1RM
      const best = bestSet(w.all)
      const spanDays = daysBetweenISO(firstKey, lastKey)
      const gainLb = recentE1rm - firstE1rm

      const flags: ReliabilityFlag[] = []
      if (best.reps > 10) flags.push('high_rep_estimate')
      if (w.kind === 'machine' || w.kind === 'bodyweight') flags.push(w.kind)

      return {
        exerciseName: w.exercise.name,
        sessions: w.days.length,
        spanDays,
        firstE1rm: conv(firstE1rm),
        bestE1rm: conv(best.estimated1RM),
        recentE1rm: conv(recentE1rm),
        gain: conv(gainLb),
        gainPct: firstE1rm > 0 ? round1((gainLb / firstE1rm) * 100) : null,
        gainPerWeek: conv(gainLb / (spanDays / 7)),
        ...(flags.length > 0 && { flags }),
      }
    })
    // Most-trained lifts first — those are the ones a review should cover.
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, MAX_PROGRESSION_ITEMS)
}

/** Free-weight lifts only, from the best set at ≤6 reps. */
function reliable1RM(
  windows: ExerciseWindow[],
  toDisplayUnits: Convert,
  bodyweightLb: number | null,
): Reliable1RMItem[] {
  const items: Reliable1RMItem[] = []
  for (const w of windows) {
    const lowRep = w.all.filter((s) => s.reps >= 1 && s.reps <= 6)
    if (w.kind !== 'free_weight' || lowRep.length === 0) continue
    const best = bestSet(lowRep)
    const e1rm = toDisplayUnits(best.estimated1RM)
    const item: Reliable1RMItem = {
      exerciseName: w.exercise.name,
      e1rm: round1(e1rm),
      weight: round1(toDisplayUnits(best.weight)),
      reps: best.reps,
    }
    if (bodyweightLb !== null && bodyweightLb > 0) item.bwRatio = round2(e1rm / toDisplayUnits(bodyweightLb))
    items.push(item)
  }
  return items.sort((a, b) => b.e1rm - a.e1rm).slice(0, MAX_RELIABLE_1RM_ITEMS)
}

/** Sets climbed through on days with ≥2 sets; the top set is the day's heaviest. */
function warmupRamp(windows: ExerciseWindow[]): WarmupRampItem[] {
  const ramps: WarmupRampItem[] = []
  for (const w of windows) {
    const rampCounts: number[] = []
    const firstPcts: number[] = []
    for (const [, sets] of w.days) {
      const weights = sets.map((s) => s.weight)
      const top = Math.max(...weights)
      if (sets.length < 2 || top <= 0) continue
      rampCounts.push(weights.indexOf(top)) // sets logged before the day's top set
      firstPcts.push((weights[0] / top) * 100)
    }
    if (rampCounts.length < 3) continue // need a few sessions for a stable median
    ramps.push({
      exerciseName: w.exercise.name,
      sessions: rampCounts.length,
      medianRampSets: round1(median(rampCounts)),
      medianFirstPctOfTop: Math.round(median(firstPcts)),
    })
  }
  return ramps.sort((a, b) => b.sessions - a.sessions).slice(0, MAX_RAMP_ITEMS)
}

/** Medians across training days. */
function sessionShape(windows: ExerciseWindow[]): DerivedAnalytics['sessionShape'] {
  if (windows.length === 0) return null
  const days = new Map<string, { sets: number; exercises: Set<string> }>()
  const setsPerExercise: number[] = []
  for (const w of windows) {
    for (const [key, sets] of w.days) {
      const day = days.get(key) ?? { sets: 0, exercises: new Set() }
      day.sets += sets.length
      day.exercises.add(w.exercise.name)
      days.set(key, day)
      setsPerExercise.push(sets.length)
    }
  }
  const sessions = [...days.values()]
  return {
    setsPerSessionMedian: round1(median(sessions.map((d) => d.sets))),
    exercisesPerSessionMedian: round1(median(sessions.map((d) => d.exercises.size))),
    setsPerExerciseMedian: round1(median(setsPerExercise)),
  }
}

/** Weekly volume and frequency per muscle tag, over the weeks actually trained. */
function muscleStats(
  windows: ExerciseWindow[],
): Pick<DerivedAnalytics, 'weeklyVolumeByMuscle' | 'weeklyFrequencyByMuscle'> {
  const weeksTrained = countIsoWeeks(windows.flatMap((w) => w.days.map(([key]) => key)))
  const byTag = new Map<string, { sets: number; days: Set<string> }>()
  for (const w of windows) {
    for (const tag of w.exercise.tags ?? []) {
      const stat = byTag.get(tag) ?? { sets: 0, days: new Set() }
      stat.sets += w.all.length
      for (const [key] of w.days) stat.days.add(key)
      byTag.set(tag, stat)
    }
  }
  return {
    weeklyVolumeByMuscle: [...byTag]
      .map(([tagName, stat]) => ({ tagName, avgWeeklySets: round1(stat.sets / weeksTrained) }))
      .sort((a, b) => b.avgWeeklySets - a.avgWeeklySets)
      .slice(0, MAX_MUSCLE_STAT_ITEMS),
    weeklyFrequencyByMuscle: [...byTag]
      .map(([tagName, stat]) => {
        const days = [...stat.days].sort()
        const gaps = days.slice(1).map((day, i) => daysBetweenISO(days[i], day))
        return {
          tagName,
          avgDaysPerWeek: round1(days.length / weeksTrained),
          medianGapDays: gaps.length > 0 ? round1(median(gaps)) : null,
        }
      })
      .sort((a, b) => b.avgDaysPerWeek - a.avgDaysPerWeek)
      .slice(0, MAX_MUSCLE_STAT_ITEMS),
  }
}

/**
 * Set counts by intensity, with the same at-the-time denominator as the
 * payload's per-set intensityPct.
 */
function intensityDistribution(windows: ExerciseWindow[]): DerivedAnalytics['intensityDistribution'] {
  const counts = { below60: 0, from60to85: 0, above85: 0 }
  let any = false
  for (const w of windows) {
    const context = prAndIntensityContext(w.exercise)
    for (const s of w.all) {
      const { bestThen } = context.get(s.id)!
      if (bestThen <= 0) continue
      any = true
      const pct = (s.weight / bestThen) * 100
      counts[pct < 60 ? 'below60' : pct <= 85 ? 'from60to85' : 'above85']++
    }
  }
  return any ? counts : null
}

function repRangeDistribution(windows: ExerciseWindow[]): DerivedAnalytics['repRangeDistribution'] {
  if (windows.length === 0) return null
  const counts = { low: 0, mid: 0, high: 0 }
  for (const s of windows.flatMap((w) => w.all)) counts[s.reps <= 6 ? 'low' : s.reps <= 12 ? 'mid' : 'high']++
  return counts
}

/**
 * Where each exercise usually falls in a session, from timestamped sets ONLY
 * (see module doc). A day counts only when ≥2 exercises have timestamps;
 * otherwise "position" is meaningless.
 */
function exerciseOrder(windows: ExerciseWindow[]): ExerciseOrderItem[] {
  const firstTimes = new Map<string, Map<string, string>>()
  for (const w of windows) {
    const name = w.exercise.name
    for (const [key, sets] of w.days) {
      const [first] = sets.flatMap((s) => s.createdAt || []).sort()
      if (!first) continue
      const day = firstTimes.get(key) ?? new Map<string, string>()
      const known = day.get(name) // two exercises can share a name
      if (!known || first < known) day.set(name, first)
      firstTimes.set(key, day)
    }
  }
  const positions = new Map<string, number[]>()
  for (const day of firstTimes.values()) {
    if (day.size < 2) continue
    ;[...day]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .forEach(([name], i) => addTo(positions, name, i + 1))
  }
  return [...positions]
    .filter(([, list]) => list.length >= 2)
    .map(([exerciseName, list]) => ({
      exerciseName,
      medianPosition: round1(median(list)),
      sessions: list.length,
    }))
    .sort((a, b) => a.medianPosition - b.medianPosition)
    .slice(0, MAX_ORDER_ITEMS)
}
