/**
 * LIFT-1493 — the preferences-blob sub-objects that used to be spread onto
 * state raw.
 *
 * Each corrupt case below is stated in the shape it actually arrives in: a value
 * that got into `user_preferences.preferences` (a jsonb blob with no schema) or
 * into the `user-preferences` localStorage key (user-writable). The point of
 * every assertion is the same — the corrupt value must not reach state, because
 * whatever reaches state is re-persisted by `_persistLocal` and pushed back by
 * `_persist`, so the blob launders itself onto every device.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  sanitizeFeatureFlags,
  sanitizeExperienceFlags,
  DEFAULT_FEATURES,
  DEFAULT_EXPERIENCE,
} from '../preferenceGuards'

describe('preferenceGuards (LIFT-1493)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  describe('sanitizeFeatureFlags', () => {
    it('keeps a well-formed map', () => {
      expect(sanitizeFeatureFlags({ workouts: true, calendar: true, weight: false }))
        .toEqual({ workouts: true, calendar: true, weight: false })
    })

    it('fills missing keys from the defaults', () => {
      expect(sanitizeFeatureFlags({ weight: false }))
        .toEqual({ workouts: true, calendar: true, weight: false })
    })

    it('forces Workouts and Calendar on: their switches are gone, so a stored false would hide a tab for good', () => {
      expect(sanitizeFeatureFlags({ workouts: false, calendar: false, weight: false }))
        .toEqual({ workouts: true, calendar: true, weight: false })
    })

    it('rejects a string outright rather than spreading it into index keys', () => {
      // The headline failure: `{ ...DEFAULTS, ...'abc' }` is
      // `{ workouts, calendar, weight, 0: 'a', 1: 'b', 2: 'c' }`.
      const out = sanitizeFeatureFlags('abc')
      expect(out).toEqual(DEFAULT_FEATURES)
      expect(Object.keys(out)).toEqual(['workouts', 'calendar', 'weight'])
    })

    it('rejects an array, which spreads into index keys the same way', () => {
      expect(sanitizeFeatureFlags([true, false])).toEqual(DEFAULT_FEATURES)
    })

    it('rejects null and undefined', () => {
      expect(sanitizeFeatureFlags(null)).toEqual(DEFAULT_FEATURES)
      expect(sanitizeFeatureFlags(undefined)).toEqual(DEFAULT_FEATURES)
    })

    it('drops a non-boolean value and falls back to that key\'s default', () => {
      // 'false' is truthy — a stringified flag would read as ON.
      expect(sanitizeFeatureFlags({ workouts: 'false', calendar: 0, weight: false }))
        .toEqual({ workouts: true, calendar: true, weight: false })
    })

    it('keeps an unknown BOOLEAN key so a newer client\'s flag round-trips', () => {
      // FeatureFlags declares an index signature; stripping an unrecognized
      // flag here would push it back to the server as a deletion.
      expect(sanitizeFeatureFlags({ workouts: true, someFutureTab: false }))
        .toEqual({ workouts: true, calendar: true, weight: true, someFutureTab: false })
    })

    it('returns a fresh object, never the defaults themselves', () => {
      const out = sanitizeFeatureFlags({ workouts: false })
      expect(out).not.toBe(DEFAULT_FEATURES)
      expect(DEFAULT_FEATURES.workouts).toBe(true)
    })
  })

  describe('sanitizeExperienceFlags', () => {
    it('keeps well-formed flags', () => {
      expect(sanitizeExperienceFlags({
        prCelebrations: false, haptics: false, sounds: false, screenWakeLock: true, restTimerNotification: false,
      })).toEqual({
        prCelebrations: false, haptics: false, sounds: false, screenWakeLock: true, restTimerNotification: false,
      })
    })

    it('reads a stringified opt-out as the DEFAULT, not as truthy', () => {
      // `'false'` is truthy, so the raw spread turned an opt-out into an opt-in
      // at every consumer — the direction of the mistake a user notices.
      expect(sanitizeExperienceFlags({ prCelebrations: 'false', haptics: 'false' }))
        .toEqual(DEFAULT_EXPERIENCE)
    })

    it('falls back to defaults on a non-object', () => {
      expect(sanitizeExperienceFlags('nope')).toEqual(DEFAULT_EXPERIENCE)
      expect(sanitizeExperienceFlags([false])).toEqual(DEFAULT_EXPERIENCE)
      expect(sanitizeExperienceFlags(null)).toEqual(DEFAULT_EXPERIENCE)
    })

    it('drops unknown keys (the interface declares no index signature)', () => {
      const out = sanitizeExperienceFlags({ haptics: false, bogus: true })
      expect(out).toEqual({ ...DEFAULT_EXPERIENCE, haptics: false })
      expect('bogus' in out).toBe(false)
    })
  })
})
