/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const workoutTracker = readFileSync(
  resolve(__dirname, '../../components/WorkoutTracker.vue'),
  'utf-8'
)

/**
 * Structural regression tests for v-memo directives in WorkoutTracker.
 *
 * v-memo skips VDOM diffing for list items whose dependencies haven't changed,
 * significantly reducing render cost for users with 50+ exercises. These tests
 * ensure the directives aren't accidentally removed during refactoring.
 *
 * Note: v-memo only works on the same element as v-for (or on a root v-for
 * template). It cannot be used inside a nested v-for (vue/valid-v-memo).
 *
 * See: LIFT-483
 */
describe('v-memo performance directives', () => {
  it('exercise list items have v-memo on the v-for element', () => {
    // The main exercise v-for loop must include v-memo with exercise identity deps
    // v-memo and v-for must be on the same element (the <li>)
    expect(workoutTracker).toMatch(
      /v-for="exercise in filteredExercises"[\s\S]{1,200}?v-memo="\[/
    )
  })

  it('v-memo keys on everything the row renders', () => {
    // The memo used to list raw set fields (count, last weight/reps). That list
    // missed what the row derives from the calendar ("today" / "yesterday", the
    // fresh-PR badge), so those stayed stale after midnight. The row's metadata
    // now carries one key built from all of it; WorkoutTracker.test.ts pins that
    // the key moves when a set is edited, re-dated or the day rolls over.
    expect(workoutTracker).toMatch(
      /v-memo="\[exercise\.name, exercise\.tags, rowMetaByExercise\[exercise\.id\]\?\.key\]"/
    )
  })
})
