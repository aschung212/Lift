import { describe, it, expect } from 'vitest'
import { continueSets, followPlan, isSameSet, type PlannedSet } from '../nextSet'

/** "185x8 185x8" → planned sets. */
function sets(text: string): PlannedSet[] {
  return text.split(' ').filter(Boolean).map(t => {
    const [weightLbs, reps] = t.split('x').map(Number)
    return { weightLbs, reps }
  })
}

function next(plan: string, today: string): string | null {
  const n = followPlan(sets(plan), sets(today)).next
  return n && `${n.weightLbs}x${n.reps}`
}

describe('followPlan', () => {
  it.each([
    ['starts at the first set', '135x10 185x8', '', '135x10'],
    ['moves on as sets are logged', '135x10 185x8 225x5', '135x10', '185x8'],
    ['counts straight sets one at a time', '185x8 185x8 185x7', '185x8 185x8', '185x7'],
    ['matches on weight, whatever the reps were', '185x8 205x6', '185x5', '205x6'],
    ['absorbs kg rounding drift', '220.5x5 242.5x5', '220.46x5', '242.5x5'],
    ['follows a jump ahead', '135x10 185x8 225x5', '185x8', '225x5'],
    ['follows a lighter back-off set', '225x5 185x10', '225x5', '185x10'],
    ['ends when every set is done', '185x8 185x8', '185x8 185x8', null],
    ['ends when the last set is reached early', '135x10 185x8', '185x8', null],
    ['has nothing to say without a plan', '', '185x8', null],
    // Replacing a planned weight
    ['holds a heavier weight across straight sets', '185x8 185x8 185x8', '190x7', '190x7'],
    ['holds a lighter weight across straight sets', '185x8 185x8 185x8', '175x8', '175x8'],
    ['keeps holding it on the third set', '185x8 185x8 185x8', '190x8 190x6', '190x6'],
    ['ends after holding it to the last set', '185x8 185x8', '190x8 190x8', null],
    ['returns to the plan when the weight changes anyway', '135x10 185x8 225x5', '145x10', '185x8'],
    ['matches a skipped warm-up to the nearest working set', '135x10 225x5 225x5', '230x5', '230x5'],
    // Extra warm-ups
    ['does not use a planned set up on an extra warm-up', '135x10 185x8', '45x10', '135x10'],
    // Bodyweight-loaded lifts store the added weight, so 0 is a real one
    ['handles added weight of 0', '0x12 0x10 25x5', '0x12', '0x10'],
  ])('%s', (_name, plan, today, expected) => {
    expect(next(plan, today)).toBe(expected)
  })

  it('marks done, skipped and next for the chips', () => {
    expect(followPlan(sets('135x10 185x8 225x5 225x5'), sets('185x8')).states)
      .toEqual(['skipped', 'done', 'next', 'upcoming'])
  })

  it('highlights no planned set while the lifter holds their own weight', () => {
    // Save offers 190 here, so a highlighted 185 chip would contradict it.
    expect(followPlan(sets('185x8 185x8'), sets('190x8')).states).toEqual(['done', 'upcoming'])
  })
})

describe('isSameSet', () => {
  it('compares weight with tolerance and reps exactly', () => {
    expect(isSameSet({ weightLbs: 220.46, reps: 5 }, { weightLbs: 220.5, reps: 5 })).toBe(true)
    expect(isSameSet({ weightLbs: 185, reps: 5 }, { weightLbs: 185, reps: 6 })).toBe(false)
  })
})

describe('continueSets', () => {
  const after = (today: string, heaviestBefore: number | null = null) => {
    const n = continueSets(sets(today), heaviestBefore)
    return n && `${n.weightLbs}x${n.reps}`
  }

  it.each([
    ['has nothing to go on before the first set', '', null],
    ['repeats a single set', '95x10', '95x10'],
    ['goes up by the same step, at the same reps', '60x15 90x12', '120x12'],
    ['uses the latest step', '45x10 135x10 185x8', '235x8'],
    ['repeats straight sets', '135x10 185x8 185x8', '185x8'],
    ['repeats after a back-off set', '185x8 225x5 135x12', '135x12'],
    ['does not read kg rounding drift as a climb', '220.46x5 220.5x5', '220.5x5'],
  ])('%s', (_name, today, expected) => {
    expect(after(today)).toBe(expected)
  })

  it('climbs up to the heaviest earlier set and not past it', () => {
    expect(after('135x8 185x8', 235)).toBe('235x8')
    expect(after('135x8 185x8', 225)).toBe('185x8')
  })
})
