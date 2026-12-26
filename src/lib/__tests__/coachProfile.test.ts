import { describe, it, expect } from 'vitest'
import {
  DEFAULT_COACH_PROFILE,
  sanitizeCoachProfile,
  profileCompleteness,
  isProfileEmpty,
  buildAthleteBlock,
  PROFILE_VERSION,
  type CoachProfile,
} from '../coachProfile'

function make(overrides: Partial<CoachProfile> = {}): CoachProfile {
  return { ...DEFAULT_COACH_PROFILE, ...overrides }
}

describe('coachProfile — sanitize', () => {
  it('coerces a corrupt/partial blob to defaults field-by-field, never throwing', () => {
    const p = sanitizeCoachProfile({ experience: 'martian', primaryGoal: 7, injuries: ['knee'], reviewMode: 'nope' })
    expect(p).toEqual(DEFAULT_COACH_PROFILE)
    expect(sanitizeCoachProfile(null)).toEqual(DEFAULT_COACH_PROFILE)
  })

  it('keeps valid values, and drops the fields a version 1 blob still carries', () => {
    const p = sanitizeCoachProfile({
      version: 1,
      sex: 'male',
      age: 31,
      equipment: 'full_gym',
      competing: true,
      experience: 'advanced',
      primaryGoal: 'hypertrophy',
      injuries: 'left knee',
      reviewMode: 'quick_checkin',
    })
    expect(p).toEqual({
      version: PROFILE_VERSION,
      experience: 'advanced',
      primaryGoal: 'hypertrophy',
      injuries: 'left knee',
      reviewMode: 'quick_checkin',
    })
  })

  it('trims and caps the free-text field', () => {
    expect(sanitizeCoachProfile({ injuries: '  bad shoulder  ' }).injuries).toBe('bad shoulder')
    expect(sanitizeCoachProfile({ injuries: 'x'.repeat(5000) }).injuries).toHaveLength(400)
  })
})

describe('coachProfile — completeness', () => {
  it('reports 0 for a default profile and flags it empty', () => {
    const c = profileCompleteness(DEFAULT_COACH_PROFILE)
    expect(c.filled).toBe(0)
    expect(isProfileEmpty(DEFAULT_COACH_PROFILE)).toBe(true)
  })

  it('counts the filled fields, not the review mode', () => {
    const p = make({ experience: 'advanced', injuries: 'left knee', reviewMode: 'quick_checkin' })
    expect(profileCompleteness(p)).toEqual({ filled: 2, total: 3 })
    expect(isProfileEmpty(p)).toBe(false)
  })
})

describe('coachProfile — buildAthleteBlock', () => {
  it('omits empty fields and always carries review_mode', () => {
    const block = buildAthleteBlock(make({ primaryGoal: 'hypertrophy' }))
    expect(block).toMatch(/^<athlete>\n.*\n<\/athlete>$/)
    expect(JSON.parse(block.replace(/<\/?athlete>/g, ''))).toEqual({
      primary_goal: 'hypertrophy',
      review_mode: 'deep_audit',
    })
  })
})
