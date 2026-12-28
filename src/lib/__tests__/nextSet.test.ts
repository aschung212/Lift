import { describe, it, expect } from 'vitest'
import { followPlan, isSameSet, offerNext, type EarlierWeights, type PlannedSet } from '../nextSet'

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

describe('offerNext', () => {
  const NO_HISTORY: EarlierWeights = { heaviestLbs: null, recentLbs: [] }
  const offer = (plan: string, today: string, earlier = NO_HISTORY) => {
    const { set, fromPlan } = offerNext(sets(plan), followPlan(sets(plan), sets(today)).next, sets(today), earlier)
    return [set && `${set.weightLbs}x${set.reps}`, fromPlan]
  }

  it.each([
    ['has nothing to go on before the first set', '', null],
    ['repeats a single set', '95x10', '95x10'],
    ['goes up by the same step, at the same reps', '60x15 90x12', '120x12'],
    ['uses the latest step', '45x10 135x10 185x8', '235x8'],
    ['repeats straight sets', '135x10 185x8 185x8', '185x8'],
    ['repeats after a back-off set', '185x8 225x5 135x12', '135x12'],
    ['does not read kg rounding drift as a climb', '220.46x5 220.5x5', '220.5x5'],
  ])('without a plan: %s', (_name, today, expected) => {
    expect(offer('', today)).toEqual([expected, false])
  })

  it('climbs up to the heaviest earlier set and not past it', () => {
    expect(offer('', '135x8 185x8', { heaviestLbs: 235, recentLbs: [] })[0]).toBe('235x8')
    expect(offer('', '135x8 185x8', { heaviestLbs: 225, recentLbs: [] })[0]).toBe('185x8')
  })

  it('lands on a weight used lately when one is close to the step', () => {
    const recent = (...recentLbs: number[]) => offer('', '135x8 185x8', { heaviestLbs: 315, recentLbs })[0]
    expect(recent(225, 315)).toBe('225x8')
    expect(recent(225, 240)).toBe('240x8')
    expect(recent(185, 275)).toBe('235x8')
  })

  it('follows the plan while today is on it', () => {
    expect(offer('135x10 185x8 225x5', '')).toEqual(['135x10', true])
    expect(offer('135x10 185x8 225x5', '135x10 185x8')).toEqual(['225x5', true])
  })

  it('keeps climbing when the lifter goes up through weights the plan does not have', () => {
    // Without this the plan pulls them back to 50, the closest planned weight after 40.
    expect(offer('10x20 30x15 50x12', '20x20 40x20')).toEqual(['60x20', false])
  })

  it('returns to the plan when a climb would pass the heaviest earlier set', () => {
    expect(offer('10x20 30x15 50x12', '20x20 40x20', { heaviestLbs: 50, recentLbs: [] })).toEqual(['50x12', true])
  })

  it('holds a new working weight across straight sets instead of climbing on', () => {
    expect(offer('135x10 185x8 185x8 185x8', '135x10 190x8', { heaviestLbs: 300, recentLbs: [] })[0]).toBe('190x8')
  })

  it('never offers more reps on a heavier set than were just done', () => {
    expect(offer('135x10 185x8', '135x6')).toEqual(['185x6', true])
    expect(offer('135x10 185x8', '135x12')).toEqual(['185x8', true])
    // A lighter or equal set can take more reps.
    expect(offer('225x5 185x10', '225x4')).toEqual(['185x10', true])
    expect(offer('185x8 185x8', '185x6')).toEqual(['185x8', true])
  })
})
