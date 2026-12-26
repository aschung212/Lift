import { describe, it, expect } from 'vitest'
import { hasEverHitPR, isExerciseEstablished } from '../prHistory'
import type { Exercise, WorkoutSet } from '../../stores/workout'

let nextId = 0
function set(day: string, estimated1RM: number): WorkoutSet {
  return { id: `s-${nextId++}`, date: `${day}T23:59:00.000Z`, weight: 100, reps: 5, estimated1RM }
}
function exercise(sets: WorkoutSet[], extra: Partial<Exercise> = {}): Exercise {
  return { id: `ex-${nextId++}`, name: 'Bench', tags: [], sets, ...extra }
}

describe('isExerciseEstablished', () => {
  it('needs a set from a day other than the one being logged', () => {
    expect(isExerciseEstablished([], '2026-05-02')).toBe(false)
    expect(isExerciseEstablished([set('2026-05-02', 100)], '2026-05-02')).toBe(false)
    expect(isExerciseEstablished([set('2026-05-01', 100)], '2026-05-02')).toBe(true)
  })
})

describe('hasEverHitPR', () => {
  it('is false for a first session, however it ramps up', () => {
    expect(hasEverHitPR([])).toBe(false)
    expect(hasEverHitPR([exercise([set('2026-05-01', 100), set('2026-05-01', 150)])])).toBe(false)
  })

  it('is true once a later day beats an earlier one, in any stored order', () => {
    expect(hasEverHitPR([exercise([set('2026-05-08', 120), set('2026-05-01', 100)])])).toBe(true)
  })

  it('does not count matching or falling short of the best', () => {
    const sets = [set('2026-05-01', 120), set('2026-05-08', 120), set('2026-05-15', 110)]
    expect(hasEverHitPR([exercise(sets)])).toBe(false)
  })

  it('ignores onboarding sample exercises', () => {
    const sets = [set('2026-05-01', 100), set('2026-05-08', 120)]
    expect(hasEverHitPR([exercise(sets, { sample: true })])).toBe(false)
  })
})
