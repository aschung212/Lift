/**
 * useProgressionCatchUp (LIFT-1450): the streak catch-up App.vue runs at launch.
 *
 * App.vue is impractical to mount, so this drives the composable against the
 * REAL progression and workout stores (Supabase is null under test, so nothing
 * leaves the device) and asserts the streak the lifter ends up with. The
 * streak-revert fix (#1269) is pinned at the store (progressionStreakMerge.test.ts).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { getLocalStorageMock } from '../../__tests__/helpers'

const localStorageMock = getLocalStorageMock()

vi.mock('../../lib/syncQueue', () => ({
  syncQueue: { enqueue: vi.fn(), enqueueDelete: vi.fn(), clear: vi.fn(), rehydrate: vi.fn() },
}))

import { useProgressionStore } from '../../stores/progression'
import { useWorkoutStore } from '../../stores/workout'
import { useProgressionCatchUp } from '../useProgressionCatchUp'

/** Tuesday 2026-03-31, local time: the weeks of Mar 2, 9, 16 and 23 have ended. */
const NOW = new Date(2026, 2, 31, 10, 0, 0)

/** Three training days in each of the four weeks before NOW. */
const FOUR_MET_WEEKS = [
  '2026-03-02', '2026-03-03', '2026-03-04',
  '2026-03-09', '2026-03-10', '2026-03-11',
  '2026-03-16', '2026-03-17', '2026-03-18',
  '2026-03-23', '2026-03-24', '2026-03-25',
]

const CORRECTION_KEY = 'streak-target-correction-v1'

/** One set of squats on each day, logged the way the log sheet does. */
function logSetsOn(days: string[]): void {
  const workout = useWorkoutStore()
  const id = workout.addExercise('Squat')!
  for (const day of days) workout.logSet(id, 225, 5, day)
}

describe('useProgressionCatchUp (LIFT-1450)', () => {
  beforeEach(() => {
    localStorageMock.clear()
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('catchUpOnLaunch', () => {
    it('catches up the weeks that ended', () => {
      logSetsOn(FOUR_MET_WEEKS)
      const progression = useProgressionStore()

      useProgressionCatchUp().catchUpOnLaunch()

      expect(progression.streakHistory.map(e => e.weekStart))
        .toEqual(['2026-03-02', '2026-03-09', '2026-03-16', '2026-03-23'])
      expect(progression.streakWeeks).toBe(4)
    })

    it('applies a target change still staged at launch and re-evaluates the history against it, once', () => {
      logSetsOn(FOUR_MET_WEEKS)
      const progression = useProgressionStore()
      // What #285 left behind: the target restored to a stale value, the
      // lifter's own target still staged, and every week evaluated as missed.
      progression.weeklyTarget = 5
      progression.pendingTargetChange = 3
      progression.streakHistory = ['2026-03-02', '2026-03-09', '2026-03-16', '2026-03-23']
        .map(weekStart => ({ weekStart, streakCount: 0, weeklyTarget: 5 }))
      progression.streakWeeks = 0

      useProgressionCatchUp().catchUpOnLaunch()

      expect(localStorage.getItem(CORRECTION_KEY)).toBe(NOW.toISOString())
      expect(progression.weeklyTarget).toBe(3)
      expect(progression.pendingTargetChange).toBeNull()
      expect(progression.streakHistory.map(e => e.streakCount)).toEqual([1, 2, 3, 4])

      // It is a one-time repair: a change staged later waits for Monday as usual.
      progression.pendingTargetChange = 5
      useProgressionCatchUp().catchUpOnLaunch()
      expect(progression.pendingTargetChange).toBe(5)
      expect(progression.weeklyTarget).toBe(3)
    })

    it('marks the target correction done even when nothing is staged', () => {
      useProgressionCatchUp().catchUpOnLaunch()

      expect(localStorage.getItem(CORRECTION_KEY)).toBe(NOW.toISOString())
    })
  })
})
