/**
 * Per-field guards for the preferences-blob sub-objects that never had one
 * (LIFT-1493): `features` and `experience`.
 *
 * Every other field in that blob already crosses the boundary through a
 * sanitizer or an inline `typeof` check — `_migrateWeightGoal`,
 * `sanitizeCoachProfile`, `sanitizeGymList`, `sanitizeIntensityPresets`,
 * `sanitizeStrengthBaselineMode`. These were spread onto state raw
 * (`{ ...DEFAULT_EXPERIENCE, ...(parsed.experience as Partial<ExperienceFlags>) }`),
 * which is exactly what the repo's boundary rule forbids (LIFT-946: no
 * `JSON.parse` result may be cast to a domain type without passing through a
 * guard). `user_preferences` is the last-write-wins blob with NO reconciliation
 * pass, so whatever hydrates is re-persisted locally by `_persistLocal` and
 * pushed back by `_persist` — a corrupt value doesn't merely land on one
 * device, it launders itself onto every device the account touches.
 *
 * SPREADING is what turns a wrong type into a dangerous one, and each fails
 * differently:
 *
 *  - `features: 'abc'` spreads as character-index keys (`{ 0: 'a', 1: 'b' }`)
 *    that are then stored and synced as if they were tabs. Hence the container
 *    must be a plain OBJECT, not merely spreadable: an array corrupts the same way.
 *  - `experience.haptics: 'false'` is TRUTHY, so an opt-OUT reads as an opt-in
 *    at every consumer — the one direction of that mistake a user notices.
 *
 * Shape and defaults live here with the guards, the way the blob's other fields
 * already do (`coachProfile.ts`, `strengthBaseline.ts`, `gyms.ts`,
 * `intensityTable.ts`): a default the guard can't see is a default that drifts.
 * The store re-exports the types so its public surface is unchanged.
 */
import { logWarn } from './logger'
import { isPlainObject } from './storage'

// ── Feature flags (tab visibility) ────────────────────────────────

export interface FeatureFlags {
  workouts: boolean
  calendar: boolean
  weight: boolean
  [key: string]: boolean
}

export const DEFAULT_FEATURES: FeatureFlags = {
  workouts: true,
  calendar: true,
  weight: true,
}

/**
 * Tab-visibility flags, rebuilt over the defaults.
 *
 * A key survives only when its value is a real boolean. Unknown boolean keys
 * ARE kept — the interface declares an index signature, so a flag a newer
 * client added round-trips through an older one instead of being stripped and
 * pushed straight back as a deletion.
 *
 * Workouts and Calendar are always on: only the Weight tab can be hidden. They
 * used to have switches too, so a stored `false` is overridden here, or anyone
 * who had turned one off would have no way to get the tab back.
 */
export function sanitizeFeatureFlags(value: unknown): FeatureFlags {
  if (!isPlainObject(value)) {
    logWarn('Dropping non-object feature flags during hydration', { value })
    return { ...DEFAULT_FEATURES }
  }
  const out: FeatureFlags = { ...DEFAULT_FEATURES }
  for (const [key, v] of Object.entries(value)) {
    if (typeof v === 'boolean') out[key] = v
    else logWarn('Dropping non-boolean feature flag during hydration', { key, value: v })
  }
  out.workouts = true
  out.calendar = true
  return out
}

// ── Experience flags (celebrations, haptics, wake lock, notifications) ──

export interface ExperienceFlags {
  /**
   * Master switch for celebration moments: the full-screen PR burst when a set
   * beats the user's e1RM, and the lighter weekly-goal / streak-milestone banner.
   */
  prCelebrations: boolean
  /** Allow haptic feedback on taps, PRs, and timer end. */
  haptics: boolean
  sounds: boolean
  /** Keep the screen awake during rest timer and set logging. */
  screenWakeLock: boolean
  /** Show a browser notification when the rest timer completes while the app is backgrounded. */
  restTimerNotification: boolean
}

export const DEFAULT_EXPERIENCE: ExperienceFlags = {
  prCelebrations: true,
  haptics: true,
  sounds: true,
  screenWakeLock: true,
  restTimerNotification: true,
}

/**
 * Experience flags, rebuilt field by field from the defaults (the
 * `sanitizeCoachProfile` shape). Unlike `features` this interface declares no
 * index signature, so unknown keys are dropped rather than kept — carrying a
 * key the type says cannot exist is how an untyped value reaches a consumer.
 */
export function sanitizeExperienceFlags(value: unknown): ExperienceFlags {
  if (!isPlainObject(value)) {
    logWarn('Dropping non-object experience flags during hydration', { value })
    return { ...DEFAULT_EXPERIENCE }
  }
  return {
    prCelebrations: boolOr(value.prCelebrations, DEFAULT_EXPERIENCE.prCelebrations, 'prCelebrations'),
    haptics: boolOr(value.haptics, DEFAULT_EXPERIENCE.haptics, 'haptics'),
    sounds: boolOr(value.sounds, DEFAULT_EXPERIENCE.sounds, 'sounds'),
    screenWakeLock: boolOr(value.screenWakeLock, DEFAULT_EXPERIENCE.screenWakeLock, 'screenWakeLock'),
    restTimerNotification: boolOr(value.restTimerNotification, DEFAULT_EXPERIENCE.restTimerNotification, 'restTimerNotification'),
  }
}

function boolOr(v: unknown, fallback: boolean, key: string): boolean {
  if (typeof v === 'boolean') return v
  if (v !== undefined) logWarn('Dropping non-boolean experience flag during hydration', { key, value: v })
  return fallback
}
