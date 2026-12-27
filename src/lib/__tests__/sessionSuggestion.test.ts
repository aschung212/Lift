/**
 * The prediction is checked two ways: single cases for each signal, and replays
 * of whole training schedules, asking it every training day what comes next. The
 * replays are what would catch a re-weighting that fixes one case and quietly
 * breaks another kind of lifter.
 */
import { describe, it, expect } from 'vitest'
import { suggestSessions, MAX_SUGGESTIONS, type SessionCombo } from '../sessionSuggestion'
import type { Exercise, WorkoutSet } from '../../stores/workout'

const day = (offset: number): string => new Date(Date.UTC(2026, 0, 5 + offset)).toISOString().slice(0, 10) // 0 = Monday

function exercise(name: string, tags: string[], gyms?: string[]): Exercise {
  return { id: name, name, tags, sets: [], ...(gyms ? { gyms } : {}) }
}

/** One day's work: `sets` sets of each named exercise. */
function train(list: Exercise[], dayKey: string, names: string[], sets = 3): void {
  for (const name of names) {
    const ex = list.find(e => e.name === name)!
    for (let i = 0; i < sets; i++) {
      ex.sets.push({ id: `${name}-${dayKey}-${i}`, date: `${dayKey}T23:59:0${i}.000Z`, weight: 100, reps: 5, estimated1RM: 116 } as WorkoutSet)
    }
  }
}

const library = (): Exercise[] => [
  exercise('Bench', ['Push', 'Chest']),
  exercise('Fly', ['Push', 'Chest']),
  exercise('Overhead Press', ['Push', 'Shoulders']),
  exercise('Row', ['Pull', 'Back']),
  exercise('Curl', ['Pull', 'Arms']),
  exercise('Squat', ['Legs']),
  exercise('Leg Curl', ['Legs']),
  exercise('Plank', ['Core']),
]
const DAYS: Record<string, string[]> = {
  Push: ['Bench', 'Fly', 'Overhead Press'],
  Pull: ['Row', 'Curl'],
  Legs: ['Squat', 'Leg Curl'],
}

const suggest = (exercises: Exercise[], todayKey: string, knownGyms: string[] = [], gymByDay: Record<string, string> = {}) =>
  suggestSessions({ exercises, knownGyms, gymByDay, todayKey })

/** Replays a schedule and returns how often the first / any suggestion was right. */
function replay(schedule: { offset: number; split: string; gym?: string }[], warmup: number, knownGyms: string[] = []) {
  const list = library()
  const gymByDay: Record<string, string> = {}
  let first = 0
  let any = 0
  let asked = 0
  schedule.forEach(({ offset, split, gym }, i) => {
    if (i >= warmup) {
      const got = suggest(list, day(offset), knownGyms, gymByDay)
      const right = (c?: SessionCombo) => !!c && c.tags.join() === split && c.gym === (gym ?? null)
      asked++
      if (right(got[0])) first++
      if (got.some(right)) any++
    }
    train(list, day(offset), DAYS[split])
    if (gym) gymByDay[day(offset)] = gym
  })
  return { first: first / asked, any: any / asked }
}

describe('suggestSessions: whole schedules', () => {
  it('follows a rotation that ignores weekdays', () => {
    // Every other day, so each split drifts across the week.
    const schedule = Array.from({ length: 36 }, (_, i) => ({ offset: i * 2, split: ['Push', 'Pull', 'Legs'][i % 3] }))
    expect(replay(schedule, 6)).toEqual({ first: 1, any: 1 })
  })

  it('follows a fixed weekday split, and the gym that goes with it', () => {
    const week = [
      { offset: 0, split: 'Push', gym: 'Office' },
      { offset: 2, split: 'Pull', gym: 'Office' },
      { offset: 5, split: 'Legs', gym: 'Home' },
    ]
    const schedule = Array.from({ length: 10 }, (_, w) => week.map(d => ({ ...d, offset: d.offset + w * 7 }))).flat()
    expect(replay(schedule, 6, ['Office', 'Home'])).toEqual({ first: 1, any: 1 })
  })

  it('still offers the right session when days get skipped', () => {
    const schedule = Array.from({ length: 40 }, (_, i) => ({ offset: i * 2, split: ['Push', 'Pull', 'Legs'][i % 3] }))
      .filter((_, i) => i % 7 !== 6)
    const { first, any } = replay(schedule, 9)
    expect(any).toBe(1)
    expect(first).toBeGreaterThan(0.75)
  })

  it('moves to a new program within a few weeks', () => {
    const list = library()
    for (let w = 0; w < 8; w++) train(list, day(w * 7), DAYS.Legs)
    for (let w = 8; w < 12; w++) train(list, day(w * 7), DAYS.Push)
    expect(suggest(list, day(12 * 7))[0].tags).toEqual(['Push'])
  })
})

describe('suggestSessions: describing a day', () => {
  function describeDay(names: string[], sets: Record<string, number> = {}) {
    const list = library()
    for (let w = 0; w < 3; w++) for (const n of names) train(list, day(w * 7), [n], sets[n] ?? 3)
    return suggest(list, day(21))[0]?.tags
  }

  it('uses the narrower tag when two describe the day equally', () => {
    expect(describeDay(['Bench', 'Fly'])).toEqual(['Chest'])
    expect(describeDay(['Bench', 'Fly', 'Overhead Press'])).toEqual(['Push'])
  })

  it('combines tags when no single one covers the day', () => {
    expect(describeDay(['Bench', 'Fly', 'Squat'])).toEqual(['Chest', 'Legs'])
  })

  it('leaves out a little accessory work', () => {
    expect(describeDay(['Squat', 'Leg Curl', 'Plank'], { Squat: 5, 'Leg Curl': 5, Plank: 1 })).toEqual(['Legs'])
  })
})

describe('suggestSessions: gyms', () => {
  const gyms = ['A', 'B']

  function threeWeeks(list: Exercise[], names: string[]) {
    for (let w = 0; w < 3; w++) train(list, day(w * 7), names)
    return list
  }

  it('reads the gym off exercises that exist at only one', () => {
    const list = threeWeeks([exercise('Hack Squat', ['Legs'], ['B']), exercise('Squat', ['Legs'], ['A', 'B'])], ['Hack Squat', 'Squat'])
    expect(suggest(list, day(21), gyms)[0]).toEqual({ gym: 'B', tags: ['Legs'] })
  })

  it('claims no gym when every exercise is available at all of them', () => {
    const list = threeWeeks([exercise('Squat', ['Legs'], ['A', 'B'])], ['Squat'])
    expect(suggest(list, day(21), gyms)).toEqual([{ gym: null, tags: ['Legs'] }])
  })

  it('believes the noted gym over the inferred one, but not a gym that is gone', () => {
    const list = threeWeeks([exercise('Squat', ['Legs'], ['A'])], ['Squat'])
    list.push(exercise('Lunge', ['Legs']))
    const noted = (gym: string) => ({ [day(0)]: gym, [day(7)]: gym, [day(14)]: gym })
    expect(suggest(list, day(21), gyms, noted('B'))[0].gym).toBe('B')
    expect(suggest(list, day(21), gyms, noted('Closed'))[0].gym).toBe('A')
  })

  it('never suggests a combo that would list nothing', () => {
    // Noted at B, but the only Legs exercise has since been limited to A.
    const list = threeWeeks([exercise('Squat', ['Legs'], ['A'])], ['Squat'])
    const gymByDay = { [day(0)]: 'B', [day(7)]: 'B', [day(14)]: 'B' }
    expect(suggest(list, day(21), gyms, gymByDay)).toEqual([])
  })

  it('stays at the gym the lifter picked', () => {
    const list = [exercise('Squat', ['Legs'], ['A']), exercise('Bench', ['Push'], ['B'])]
    for (let i = 0; i < 6; i++) train(list, day(i * 3), [i % 2 ? 'Bench' : 'Squat'])
    const at = (atGym: string | null) => suggestSessions({ exercises: list, knownGyms: gyms, gymByDay: {}, todayKey: day(18), atGym })
    expect(at(null)[0]).toEqual({ gym: 'A', tags: ['Legs'] })
    expect(at('B')).toEqual([{ gym: 'B', tags: ['Push'] }])
  })

  it('does not repeat the same muscle groups without their gym', () => {
    const list = threeWeeks([exercise('Squat', ['Legs'])], ['Squat'])
    expect(suggest(list, day(21), gyms, { [day(14)]: 'A' })).toEqual([{ gym: 'A', tags: ['Legs'] }])
  })
})

describe('suggestSessions: today and limits', () => {
  function rotation(sessions: number): Exercise[] {
    const list = library()
    for (let i = 0; i < sessions; i++) train(list, day(i * 2), DAYS[['Push', 'Pull', 'Legs'][i % 3]])
    return list
  }

  it('says nothing without a pattern to read', () => {
    expect(suggest(library(), day(0))).toEqual([])
    expect(suggest(rotation(2), day(4))).toEqual([])
    expect(suggest(rotation(3), day(6))).not.toEqual([])
  })

  it('says nothing when the history is months old', () => {
    expect(suggest(rotation(9), day(200))).toEqual([])
  })

  it('switches to the session actually under way', () => {
    const list = rotation(9)
    expect(suggest(list, day(18))[0].tags).toEqual(['Push'])
    train(list, day(18), ['Squat'], 1)
    expect(suggest(list, day(18))).toEqual([{ gym: null, tags: ['Legs'] }])
  })

  it('ignores sets dated after today', () => {
    const list = rotation(9)
    const before = suggest(list, day(18))
    train(list, day(20), DAYS.Legs)
    expect(suggest(list, day(18))).toEqual(before)
  })

  it('offers a few at most, each one different', () => {
    const list = library()
    const singles = ['Bench', 'Row', 'Squat', 'Curl', 'Overhead Press', 'Plank']
    for (let i = 0; i < 24; i++) train(list, day(i * 2), [singles[(i * 5) % 6]])
    const got = suggest(list, day(48))
    expect(got.length).toBeLessThanOrEqual(MAX_SUGGESTIONS)
    expect(new Set(got.map(c => c.tags.join())).size).toBe(got.length)
  })

  it('skips untagged work with no gym', () => {
    const list = [exercise('Mystery', [])]
    for (let w = 0; w < 4; w++) train(list, day(w * 7), ['Mystery'])
    expect(suggest(list, day(28))).toEqual([])
  })
})
