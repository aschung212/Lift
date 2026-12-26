import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { getLocalStorageMock } from '../../__tests__/helpers'

const localStorageMock = getLocalStorageMock()

vi.mock('../../lib/syncQueue', () => ({
  syncQueue: { enqueue: vi.fn(), enqueueDelete: vi.fn() }
}))

import { useProgressionStore, getTrainingDaysInWeek } from '../progression'

/**
 * Run `fn` with the process timezone temporarily forced to `tz` (same pattern
 * as dates.test.ts) — Node honors runtime TZ reassignment for Date ops.
 */
function withTZ(tz: string, fn: () => void) {
  const prev = process.env.TZ
  process.env.TZ = tz
  try {
    fn()
  } finally {
    process.env.TZ = prev
  }
}

describe('progression store', () => {
  beforeEach(() => {
    localStorageMock.clear()
    setActivePinia(createPinia())
  })

  // ── Default state ─────────────────────────────────────────────

  describe('default state', () => {
    it('initializes with sensible defaults', () => {
      const store = useProgressionStore()
      expect(store.streakWeeks).toBe(0)
      expect(store.weeklyTarget).toBe(3)
      expect(store.pendingTargetChange).toBeNull()
      expect(store.streakHistory).toEqual([])
    })

    it('loads from localStorage, dropping the XP fields an older version saved', () => {
      localStorage.setItem('user-progression', JSON.stringify({
        streakWeeks: 2,
        weeklyTarget: 4,
        pendingTargetChange: 5,
        streakHistory: [{ weekStart: '2026-03-23', streakCount: 2, weeklyTarget: 4, combinedMultiplier: 1.2 }],
        totalXP: 5000,
        xpPerSet: { s1: 100 },
        progressionEnabled: false,
      }))
      const store = useProgressionStore()
      expect(store.streakWeeks).toBe(2)
      expect(store.weeklyTarget).toBe(4)
      expect(store.pendingTargetChange).toBe(5)
      expect(store.streakHistory).toEqual([{ weekStart: '2026-03-23', streakCount: 2, weeklyTarget: 4 }])
      expect(store.$state).not.toHaveProperty('totalXP')
      expect(store.$state).not.toHaveProperty('progressionEnabled')
    })
  })

  // ── setInitialWeeklyTarget ────────────────────────────────────

  describe('setInitialWeeklyTarget', () => {
    it('applies at once, with nothing staged', () => {
      const store = useProgressionStore()
      store.setInitialWeeklyTarget(5)
      expect(store.weeklyTarget).toBe(5)
      expect(store.pendingTargetChange).toBeNull()
      expect(JSON.parse(localStorage.getItem('user-progression')!).weeklyTarget).toBe(5)
    })
  })

  // ── Weekly target management ──────────────────────────────────

  describe('weekly target management', () => {
    it('stages a target change without immediately applying', () => {
      const store = useProgressionStore()
      expect(store.weeklyTarget).toBe(3)
      store.setWeeklyTarget(5)
      expect(store.weeklyTarget).toBe(3) // unchanged until evaluateWeek
      expect(store.pendingTargetChange).toBe(5)
    })

    it('clamps target to 1-7', () => {
      const store = useProgressionStore()
      store.setWeeklyTarget(0)
      expect(store.pendingTargetChange).toBe(1)
      store.setWeeklyTarget(10)
      expect(store.pendingTargetChange).toBe(7)
    })

    it('is a no-op when target matches current', () => {
      const store = useProgressionStore()
      store.setWeeklyTarget(3) // same as default
      expect(store.pendingTargetChange).toBeNull()
    })
  })

  // ── evaluateWeek ──────────────────────────────────────────────

  describe('evaluateWeek', () => {
    it('increments streak when target is met', () => {
      const store = useProgressionStore()
      store.evaluateWeek(3, '2026-03-30')
      expect(store.streakWeeks).toBe(1)
    })

    it('resets streak when target is not met', () => {
      const store = useProgressionStore()
      store.evaluateWeek(3, '2026-03-23') // build a streak
      expect(store.streakWeeks).toBe(1)
      store.evaluateWeek(1, '2026-03-30') // miss target (3)
      expect(store.streakWeeks).toBe(0)
    })

    it('builds consecutive streaks', () => {
      const store = useProgressionStore()
      store.evaluateWeek(3, '2026-03-16')
      store.evaluateWeek(4, '2026-03-23')
      store.evaluateWeek(3, '2026-03-30')
      expect(store.streakWeeks).toBe(3)
    })

    it('applies pending target change after evaluation', () => {
      const store = useProgressionStore()
      store.evaluateWeek(3, '2026-03-23') // streak=1, target=3
      store.setWeeklyTarget(5) // stage change
      // Evaluate: anti-gaming uses max(3, 5) = 5
      store.evaluateWeek(4, '2026-03-30') // 4 < 5, misses
      expect(store.weeklyTarget).toBe(5) // change applied
      expect(store.streakWeeks).toBe(0) // streak reset (missed + target changed)
    })

    it('anti-gaming: evaluates against higher of old/new target', () => {
      const store = useProgressionStore()
      store.evaluateWeek(5, '2026-03-23') // build streak
      store.setWeeklyTarget(2) // try to lower to save streak
      // max(3, 2) = 3, trained 3 days
      store.evaluateWeek(3, '2026-03-30')
      // Met the higher target (3), but target change still resets streak
      expect(store.weeklyTarget).toBe(2)
      expect(store.streakWeeks).toBe(1) // reset to 1 (met target, but fresh start)
    })

    it('records streak history entry', () => {
      const store = useProgressionStore()
      store.evaluateWeek(3, '2026-03-30')
      expect(store.streakHistory).toHaveLength(1)
      expect(store.streakHistory[0]).toEqual({
        weekStart: '2026-03-30',
        streakCount: 1,
        weeklyTarget: 3,
      })
    })

    it('trims history to 26 weeks', () => {
      const store = useProgressionStore()
      // Fill with 30 entries
      for (let i = 0; i < 30; i++) {
        store.streakHistory.push({
          weekStart: `2025-${String(Math.floor(i / 4) + 1).padStart(2, '0')}-${String((i % 4) * 7 + 1).padStart(2, '0')}`,
          streakCount: i,
          weeklyTarget: 3,
        })
      }
      store.evaluateWeek(3, '2026-04-06')
      expect(store.streakHistory.length).toBeLessThanOrEqual(26)
    })
  })

  describe('getTrainingDaysInWeek', () => {
    it('counts unique training days within a Mon-Sun window', () => {
      const dates = [
        '2026-03-30T10:00:00Z', // Monday
        '2026-03-30T18:00:00Z', // Monday again (same day)
        '2026-04-01T10:00:00Z', // Wednesday
        '2026-04-03T10:00:00Z', // Friday
      ]
      expect(getTrainingDaysInWeek(dates, '2026-03-30', '2026-04-05')).toBe(3)
    })

    it('excludes sets outside the week window', () => {
      const dates = [
        '2026-03-29T10:00:00Z', // Sunday before
        '2026-03-30T10:00:00Z', // Monday (in)
        '2026-04-06T10:00:00Z', // Monday after
      ]
      expect(getTrainingDaysInWeek(dates, '2026-03-30', '2026-04-05')).toBe(1)
    })

    it('returns 0 for empty dates', () => {
      expect(getTrainingDaysInWeek([], '2026-03-30', '2026-04-05')).toBe(0)
    })

    it('includes Sunday as the last day of the week', () => {
      expect(getTrainingDaysInWeek(['2026-04-05T23:59:00Z'], '2026-03-30', '2026-04-05')).toBe(1)
    })
  })

  // ── evaluatePendingWeeks ──────────────────────────────────────

  describe('evaluatePendingWeeks', () => {
    it('evaluates one missed week', () => {
      const store = useProgressionStore()
      const dates = [
        '2026-03-23T10:00:00Z', // Mon
        '2026-03-25T10:00:00Z', // Wed
        '2026-03-27T10:00:00Z', // Fri
      ]
      store.evaluatePendingWeeks(dates, new Date('2026-03-30T10:00:00Z'))
      expect(store.streakHistory).toHaveLength(1)
      expect(store.streakHistory[0].weekStart).toBe('2026-03-23')
      expect(store.streakWeeks).toBe(1) // met target of 3
    })

    it('evaluates multiple missed weeks', () => {
      const store = useProgressionStore()
      const dates = [
        // Week of Mar 16: 3 days → met
        '2026-03-16T10:00:00Z',
        '2026-03-18T10:00:00Z',
        '2026-03-20T10:00:00Z',
        // Week of Mar 23: 1 day → missed
        '2026-03-24T10:00:00Z',
        // Week of Mar 30: 4 days → met
        '2026-03-30T10:00:00Z',
        '2026-04-01T10:00:00Z',
        '2026-04-03T10:00:00Z',
        '2026-04-04T10:00:00Z',
      ]
      store.evaluatePendingWeeks(dates, new Date('2026-04-06T10:00:00Z'))
      expect(store.streakHistory).toHaveLength(3)
      expect(store.streakWeeks).toBe(1) // reset after miss, then 1 for last week
    })

    it('does not evaluate the current (incomplete) week', () => {
      const store = useProgressionStore()
      const dates = [
        '2026-03-30T10:00:00Z', // Mon of current week
        '2026-04-01T10:00:00Z', // Wed of current week
      ]
      store.evaluatePendingWeeks(dates, new Date('2026-04-01T10:00:00Z'))
      expect(store.streakHistory).toHaveLength(0)
    })

    // Regression LIFT-1214: getMonday used UTC calendar components, so for a
    // US-timezone user a Sunday evening (already Monday in UTC) closed the
    // current week before their Sunday session was counted — one workout
    // short, streak reset. Week boundaries must follow the LOCAL calendar,
    // matching the local set-date keys (#746).
    it('keeps the current week open on a US-timezone Sunday evening (LIFT-1214)', () => {
      withTZ('America/Los_Angeles', () => {
        const store = useProgressionStore()
        // Only Monday logged so far — the user is about to log their Sunday
        // session when they open the app at 6 PM PDT (= Monday 01:00 UTC).
        const dates = ['2026-03-23T10:00:00Z']
        store.evaluatePendingWeeks(dates, new Date(2026, 2, 29, 18, 0, 0))
        // Pre-fix: the Mar 23 week was evaluated as missed right here.
        expect(store.streakHistory).toHaveLength(0)
      })
    })

    it('closes the finished week on a UTC+ Monday morning (LIFT-1214)', () => {
      withTZ('Asia/Tokyo', () => {
        const store = useProgressionStore()
        const dates = [
          '2026-03-23T10:00:00Z',
          '2026-03-25T10:00:00Z',
          '2026-03-27T10:00:00Z',
        ]
        // Monday Mar 30, 8 AM JST is still Sunday 23:00 UTC — pre-fix the
        // finished week wasn't evaluated until UTC caught up.
        store.evaluatePendingWeeks(dates, new Date(2026, 2, 30, 8, 0, 0))
        expect(store.streakHistory).toHaveLength(1)
        expect(store.streakHistory[0].weekStart).toBe('2026-03-23')
        expect(store.streakWeeks).toBe(1)
      })
    })

    it('skips weeks already in history', () => {
      const store = useProgressionStore()
      store.streakHistory.push({
        weekStart: '2026-03-23',
        streakCount: 1,
        weeklyTarget: 3,
      })
      store.streakWeeks = 1

      const dates = [
        '2026-03-30T10:00:00Z',
        '2026-04-01T10:00:00Z',
        '2026-04-03T10:00:00Z',
      ]
      store.evaluatePendingWeeks(dates, new Date('2026-04-06T10:00:00Z'))
      expect(store.streakHistory).toHaveLength(2)
      expect(store.streakWeeks).toBe(2)
    })

    it('is a no-op with no dates and no history', () => {
      const store = useProgressionStore()
      store.evaluatePendingWeeks([], new Date('2026-04-06T10:00:00Z'))
      expect(store.streakHistory).toHaveLength(0)
    })

    it('handles weeks with zero training days (streak breaks)', () => {
      const store = useProgressionStore()
      const dates = [
        '2026-03-16T10:00:00Z',
        '2026-03-18T10:00:00Z',
        '2026-03-20T10:00:00Z',
        // Week 2 (Mar 23): nothing
        // Week 3 (Mar 30): nothing
      ]
      store.evaluatePendingWeeks(dates, new Date('2026-04-06T10:00:00Z'))
      expect(store.streakHistory).toHaveLength(3)
      expect(store.streakWeeks).toBe(0) // broken by empty weeks
    })
  })

  // ── reEvaluateStreaks ──────────────────────────────────────────

  describe('reEvaluateStreaks', () => {
    it('re-evaluates all history using current weeklyTarget (regression: stale target from Supabase)', () => {
      const store = useProgressionStore()
      // Simulate: streak was originally evaluated with target 3
      store.weeklyTarget = 3
      const dates = ['2026-03-03', '2026-03-04', '2026-03-05',  // week 1: 3 days
                     '2026-03-10', '2026-03-11', '2026-03-12',  // week 2: 3 days
                     '2026-03-17', '2026-03-18', '2026-03-19']  // week 3: 3 days
      store.evaluatePendingWeeks(dates, new Date('2026-03-24T10:00:00Z'))
      expect(store.streakWeeks).toBe(3)
      expect(store.streakHistory).toHaveLength(3)

      // Now fix the target to 4 and re-evaluate — all weeks had only 3 days, so streak breaks
      store.weeklyTarget = 4
      store.reEvaluateStreaks(dates, new Date('2026-03-24T10:00:00Z'))
      expect(store.streakWeeks).toBe(0)
      expect(store.streakHistory).toHaveLength(3)
      expect(store.streakHistory.every(h => h.weeklyTarget === 4)).toBe(true)
    })

    it('preserves streak for weeks that meet the corrected target', () => {
      const store = useProgressionStore()
      store.weeklyTarget = 3
      const dates = ['2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06',  // week 1: 4 days
                     '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13',  // week 2: 4 days
                     '2026-03-17', '2026-03-18', '2026-03-19', '2026-03-20']  // week 3: 4 days
      store.evaluatePendingWeeks(dates, new Date('2026-03-24T10:00:00Z'))
      expect(store.streakWeeks).toBe(3)

      // Re-evaluate at target 4 — still met
      store.weeklyTarget = 4
      store.reEvaluateStreaks(dates, new Date('2026-03-24T10:00:00Z'))
      expect(store.streakWeeks).toBe(3)
    })

    it('clears pending target change before re-evaluating', () => {
      const store = useProgressionStore()
      store.weeklyTarget = 3
      store.pendingTargetChange = 5
      const dates = ['2026-03-03', '2026-03-04', '2026-03-05']
      store.reEvaluateStreaks(dates, new Date('2026-03-10T10:00:00Z'))
      expect(store.pendingTargetChange).toBeNull()
    })
  })

  // ── Full streak lifecycle ─────────────────────────────────────

  describe('streak lifecycle', () => {
    it('clearing pending change before evaluation preserves streak', () => {
      const store = useProgressionStore()
      // Build a 2-week streak
      store.evaluateWeek(3, '2026-03-16')
      store.evaluateWeek(4, '2026-03-23')
      expect(store.streakWeeks).toBe(2)

      // Stage a change mid-week, then clear it
      store.setWeeklyTarget(6)
      expect(store.pendingTargetChange).toBe(6)
      store.pendingTargetChange = null

      // Evaluate the current week — streak should continue normally
      store.evaluateWeek(3, '2026-03-30')
      expect(store.streakWeeks).toBe(3)
      expect(store.weeklyTarget).toBe(3) // unchanged
    })
  })
})
