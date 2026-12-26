/**
 * AI Coach — athlete profile (issue #931, phase A).
 *
 * The single biggest quality lever for the Coach export is CONTEXT: without the
 * athlete's experience, goal and injuries the
 * model can only produce generic observations. This module owns the profile
 * schema, its sanitizer, and the `<athlete>` block injected into every export so
 * the user supplies it ONCE (persisted + synced via the preferences store) and
 * every future review is individualized with zero back-and-forth.
 *
 * Pure by design (no browser/network) so it unit-tests directly and the same
 * `<athlete>` block is produced everywhere. The injuries field only
 * ever leaves the device when the user chooses to copy/download an export.
 *
 * VERSIONED: bump `PROFILE_VERSION` and migrate in `sanitizeCoachProfile` when the
 * field set changes — the object syncs to `user_preferences`, so a schema change
 * must tolerate old shapes. Version 2 dropped every field but the three that change
 * the advice most; a version 1 blob's extra keys are simply not read.
 */

export const PROFILE_VERSION = 2

export type Experience = '' | 'beginner' | 'intermediate' | 'advanced'
export type PrimaryGoal =
  | ''
  | 'hypertrophy'
  | 'strength'
  | 'powerlifting'
  | 'general_fitness'
  | 'fat_loss'
export type ReviewMode = 'quick_checkin' | 'deep_audit'

export interface CoachProfile {
  version: number
  experience: Experience
  primaryGoal: PrimaryGoal
  /** Free text: injuries, limitations, movements to avoid. */
  injuries: string
  reviewMode: ReviewMode
}

export const DEFAULT_COACH_PROFILE: CoachProfile = {
  version: PROFILE_VERSION,
  experience: '',
  primaryGoal: '',
  injuries: '',
  reviewMode: 'deep_audit',
}

const EXPERIENCE_VALUES: ReadonlySet<string> = new Set(['beginner', 'intermediate', 'advanced'])
const GOAL_VALUES: ReadonlySet<string> = new Set([
  'hypertrophy',
  'strength',
  'powerlifting',
  'general_fitness',
  'fat_loss',
])
const REVIEW_MODES: ReadonlySet<string> = new Set(['quick_checkin', 'deep_audit'])

/** Field-name → cap; free-text is bounded so a pasted essay can't bloat the payload. */
const TEXT_MAX = 400

function cleanText(value: unknown, max = TEXT_MAX): string {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, max)
}

function cleanEnum<T extends string>(value: unknown, allowed: ReadonlySet<string>, fallback: T): T {
  return typeof value === 'string' && allowed.has(value) ? (value as T) : fallback
}

/**
 * Coerce any stored/remote shape into a valid CoachProfile. Never throws — a
 * corrupt or partial blob degrades to defaults field-by-field.
 */
export function sanitizeCoachProfile(raw: unknown): CoachProfile {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    version: PROFILE_VERSION,
    experience: cleanEnum(o.experience, EXPERIENCE_VALUES, ''),
    primaryGoal: cleanEnum(o.primaryGoal, GOAL_VALUES, ''),
    injuries: cleanText(o.injuries),
    reviewMode: cleanEnum(o.reviewMode, REVIEW_MODES, 'deep_audit'),
  }
}

/**
 * The profile fields that meaningfully improve the review, for a "N/total added"
 * completeness meter. `reviewMode`/`version` are excluded (always set).
 */
const CORE_FIELDS = ['experience', 'primaryGoal', 'injuries'] as const satisfies readonly (keyof CoachProfile)[]

export interface ProfileCompleteness {
  filled: number
  total: number
}

export function profileCompleteness(p: CoachProfile): ProfileCompleteness {
  const filled = CORE_FIELDS.filter((key) => p[key].trim() !== '').length
  return { filled, total: CORE_FIELDS.length }
}

/** True when nothing individualizing has been supplied (so the export can skip the block). */
export function isProfileEmpty(p: CoachProfile): boolean {
  return profileCompleteness(p).filled === 0
}

/**
 * Serialize the profile into the `<athlete>` block for the export. Empty fields
 * are OMITTED so a sparse profile stays clean and the prompt's "state your
 * assumption and proceed, then list what would sharpen it" path engages. Always
 * carries `review_mode`.
 */
export function buildAthleteBlock(p: CoachProfile): string {
  const out: Record<string, unknown> = {}
  if (p.experience) out.experience = p.experience
  if (p.primaryGoal) out.primary_goal = p.primaryGoal
  if (p.injuries) out.injuries = p.injuries
  // review_mode always travels so the model knows the requested depth.
  out.review_mode = p.reviewMode
  return `<athlete>\n${JSON.stringify(out)}\n</athlete>`
}
