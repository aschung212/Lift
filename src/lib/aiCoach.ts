/**
 * AI Review — the data contract for the copy/paste export.
 *
 * Types and size caps for the training digest that `coachDigest.ts` builds and
 * `coachExport.ts` wraps in a prompt for the user's own AI chat. Pure (no
 * browser, network, or `import.meta` dependencies). Logbook sends this nowhere:
 * the user copies it or saves it to a file.
 *
 * DATA RICHNESS: the payload carries the FULL per-set training log within a
 * bounded window (~16 weeks), plus lifetime personal records and the app's
 * derived signals. Thin aggregates produced thin coaching. Size scales with
 * history LENGTH, so we bound the window (not the detail) and cap the payload.
 * Identifiers (user_id, email, UUIDs) never appear in it. See docs/ai-coach.md.
 */

// ---- Size caps ----

/** Per-set log backstop. The client windows to ~16 weeks; this caps a multi-year power user. */
export const MAX_SETS = 1500

/** A review is only worth generating once there's a couple sessions of data. */
export const MIN_SETS_FOR_REVIEW = 8

export const MAX_PR_ITEMS = 80
export const MAX_VOLUME_ITEMS = 24
export const MAX_FOCUS_ITEMS = 5
/** Training days in the window (~16 wks of daily training fits comfortably). */
export const MAX_SESSION_ITEMS = 200
// ---- Payload contract (the full training picture, identifiers stripped) ----

export type WeightUnit = 'lb' | 'kg'

/** One logged set. The core ground-truth the model analyzes. */
export interface SetRecord {
  exerciseName: string
  weight: number
  reps: number
  /** Estimated 1RM for this set (the app already computes it). Optional. */
  e1rm?: number
  /** Local day key (e.g. "2026-06-17"). Optional but strongly recommended for trend analysis. */
  date?: string
  /**
   * This set's weight as a % of the best e1RM achieved up to AND including this
   * set — i.e. how hard the set was relative to the athlete's strength AT THE
   * TIME (not their current/lifetime best). The "how hard then" signal. Optional.
   */
  intensityPct?: number
  /** True if this set was an all-time e1RM PR at the moment it was performed. Optional. */
  isPR?: boolean
  /**
   * Local clock time the set was performed, "HH:MM" (24h). Populated only once the
   * app captures a real per-set timestamp (set.date is intentionally end-of-day, so
   * it carries no time); omitted until then. Lets the model reason about time-of-day.
   */
  timeOfDay?: string
}

/** All-time best per exercise, so the model knows the full history without serializing every old set. */
export interface PRItem {
  exerciseName: string
  bestE1rm: number
  bestWeight?: number
  bestReps?: number
  date?: string
}

export interface VolumeItem {
  tagName: string
  weeklyVolume: number
}

export interface ConsistencyBlock {
  workoutDaysThisWeek: number
  weeklyTarget: number
  streakWeeks: number
  goalMet: boolean
}

export interface FocusItem {
  exerciseName: string
  type: 'increase_weight' | 'increase_reps'
  suggestedWeight: number
  suggestedReps: number
  reason: string
}

export interface BodyweightBlock {
  trendDirection: 'up' | 'down' | 'flat'
  deltaLbs: number
}

/** One training day in the window — drives rest-day cadence and split/rotation analysis. */
export interface SessionDigest {
  /** Local day key, "YYYY-MM-DD". */
  date: string
  /** Muscle-group tags trained that day (union across the day's exercises). */
  tags: string[]
  /** Total sets logged that day. */
  setCount: number
}

// ---- Derived analytics (#931 phase B) ----
// Pre-computed on-device by `coachAnalytics.ts` so the model SYNTHESIZES instead
// of doing arithmetic over hundreds of sets (LLMs drift on exactly the numbers
// users care about). The prompt instructs "trust these over doing your own math".

/** Caps for the derived block — bounded by construction. */
export const MAX_PROGRESSION_ITEMS = 20
export const MAX_RELIABLE_1RM_ITEMS = 10
export const MAX_RAMP_ITEMS = 8
export const MAX_MUSCLE_STAT_ITEMS = MAX_VOLUME_ITEMS
export const MAX_ORDER_ITEMS = 12

/** Why an exercise's e1RM numbers deserve skepticism. */
export type ReliabilityFlag = 'high_rep_estimate' | 'machine' | 'bodyweight'

/** First-vs-recent progression per exercise (≥2 session days in the window). */
export interface ProgressionItem {
  exerciseName: string
  /** Distinct training days for this exercise in the window. */
  sessions: number
  spanDays: number
  /** Best e1RM on the first / last training day, and the window max. */
  firstE1rm: number
  bestE1rm: number
  recentE1rm: number
  gain: number
  /** null when firstE1rm is 0 (can't divide). */
  gainPct: number | null
  gainPerWeek: number
  flags?: ReliabilityFlag[]
}

/** Best ≤6-rep set per free-weight lift — the strength-standards-comparable number. */
export interface Reliable1RMItem {
  exerciseName: string
  e1rm: number
  weight: number
  reps: number
  /** e1rm / bodyweight, only when bodyweight data was included. */
  bwRatio?: number
}

/** Warm-up ramp shape for a repeatedly-trained lift. */
export interface WarmupRampItem {
  exerciseName: string
  /** Days with ≥2 sets of this exercise that informed the medians. */
  sessions: number
  /** Median count of sets before the day's top-weight set. */
  medianRampSets: number
  /** Median first-set weight as % of that day's top-set weight (100 = starts at top weight). */
  medianFirstPctOfTop: number
}

export interface SessionShape {
  setsPerSessionMedian: number
  exercisesPerSessionMedian: number
  setsPerExerciseMedian: number
}

export interface MuscleVolumeItem {
  tagName: string
  /** Average hard sets per training week over the window. */
  avgWeeklySets: number
}

export interface MuscleFrequencyItem {
  tagName: string
  /** Average distinct training days per week this muscle was hit. */
  avgDaysPerWeek: number
  /** Median days between consecutive sessions hitting this muscle; null with <2 days. */
  medianGapDays: number | null
}

/** Set counts by at-the-time intensity bucket (% of the best e1RM as of that set). */
export interface IntensityDistribution {
  below60: number
  from60to85: number
  above85: number
}

/** Set counts by rep range: ≤6 / 7–12 / ≥13. */
export interface RepRangeDistribution {
  low: number
  mid: number
  high: number
}

/** Median within-session position — ONLY from real-timestamped sets (never fabricated order). */
export interface ExerciseOrderItem {
  exerciseName: string
  medianPosition: number
  sessions: number
}

export interface DerivedAnalytics {
  perExerciseProgression: ProgressionItem[]
  reliable1RM: Reliable1RMItem[]
  warmupRamp: WarmupRampItem[]
  sessionShape: SessionShape | null
  weeklyVolumeByMuscle: MuscleVolumeItem[]
  weeklyFrequencyByMuscle: MuscleFrequencyItem[]
  intensityDistribution: IntensityDistribution | null
  repRangeDistribution: RepRangeDistribution | null
  exerciseOrder: ExerciseOrderItem[]
}

export interface CoachPayload {
  unit: WeightUnit
  sets: SetRecord[]
  personalRecords: PRItem[]
  volume: VolumeItem[]
  consistency: ConsistencyBlock | null
  focus: FocusItem[]
  bodyweight: BodyweightBlock | null
  /** One entry per training day in the window, oldest first. */
  sessions: SessionDigest[]
  /** Pre-computed analytics (#931 phase B). */
  derived?: DerivedAnalytics | null
}

/**
 * Serialize the payload into the delimited data block the prompt refers to. `<`
 * is written as its JSON escape so no exercise name or tag can close the block;
 * the JSON means the same thing either way.
 */
export function buildCoachUserMessage(payload: CoachPayload): string {
  return `<data>\n${JSON.stringify(payload).replace(/</g, '\\u003c')}\n</data>`
}
