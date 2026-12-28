/**
 * Two jobs: check that the replay judges correctly, and hold the scores of the
 * invented lifters where they are. A change that lowers one has to say why, and
 * a change that raises one moves `baseline.json` up in the same commit.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Exercise } from '../../../src/stores/workout'
import baseline from '../baseline.json'
import { inventedLifters, readHistory } from '../history'
import { replay, score, splitReplay, type Replay } from '../replay'

/** One exercise trained on the given days, `sets` as [weight, reps]. */
function bench(days: Record<string, [number, number][]>): Exercise[] {
  return [{
    id: 'bench', name: 'Bench', tags: ['Push'],
    sets: Object.entries(days).flatMap(([day, sets]) => sets.map(([weight, reps], i) => (
      { id: `${day}-${i}`, date: `${day}T23:59:00.000Z`, weight, reps, estimated1RM: 0 }))),
  }]
}
const outcomes = (r: Replay, day: string) => r.sets.filter(s => s.day === day).map(s => s.outcome)

describe('replay', () => {
  it('counts a set as one tap only when weight and reps both match', async () => {
    const r = await replay(bench({
      '2026-01-05': [[100, 8], [100, 8]],
      '2026-01-07': [[100, 8], [100, 7], [120, 5]],
    }))
    expect(outcomes(r, '2026-01-07')).toEqual(['oneTap', 'repsOff', 'weightOff'])
  })

  it('has nothing to offer the first time an exercise is trained, then repeats the set just logged', async () => {
    const r = await replay(bench({ '2026-01-05': [[100, 8], [100, 8]] }))
    expect(outcomes(r, '2026-01-05')).toEqual(['noOffer', 'oneTap'])
  })

  it('never sees the future', async () => {
    const past = { '2026-01-05': [[100, 8]], '2026-01-07': [[100, 8]] } as Record<string, [number, number][]>
    const short = await replay(bench(past))
    const long = await replay(bench({ ...past, '2026-01-09': [[200, 1]], '2026-01-12': [[200, 1]] }))
    expect(long.sets.slice(0, short.sets.length)).toEqual(short.sets)
  })

  it('leaves sample data out', async () => {
    const r = await replay(bench({ '2026-01-05': [[100, 8]] }).map(ex => ({ ...ex, sample: true })))
    expect(r.sets).toEqual([])
  })

  it('holds out the latest eight weeks', async () => {
    const r = splitReplay(await replay(bench({ '2026-01-05': [[100, 8]], '2026-03-02': [[100, 8]], '2026-03-03': [[100, 8]] })))
    expect(r.tuning.sets.map(s => s.day)).toEqual(['2026-01-05'])
    expect(r.heldOut.sets.map(s => s.day)).toEqual(['2026-03-02', '2026-03-03'])
  })
})

describe('scores of the invented lifters', () => {
  const lifters = inventedLifters()

  it('has a baseline for each', () => {
    expect(Object.keys(baseline.invented).sort()).toEqual(Object.keys(lifters).sort())
  })

  it.each(Object.entries(baseline.invented))('%s is no worse than its baseline', async (name, floor) => {
    const got = score(await replay(lifters[name]))
    expect(got.oneTap).toBeGreaterThanOrEqual(floor.oneTap)
    expect(got.sessionGuess).toBeGreaterThanOrEqual(floor.sessionGuess)
  })
})

describe('readHistory', () => {
  let dir: string
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'history-')) })
  afterAll(() => rmSync(dir, { recursive: true }))

  it('numbers the sets of a JSON export, which has no ids', () => {
    const file = join(dir, 'export.json')
    const set = { date: '2026-01-05T12:00:00.000Z', weight: 100, reps: 8, estimated1RM: 126.7 }
    writeFileSync(file, JSON.stringify({ units: 'lbs', exercises: [{ name: 'Bench', tags: ['Push'], sets: [set, set] }] }))
    const [ex] = readHistory(file)
    expect(ex).toMatchObject({ name: 'Bench', tags: ['Push'] })
    expect(new Set(ex.sets.map(s => s.id)).size).toBe(2)
  })

  it('reads a CSV through the app importer', () => {
    expect(readHistory('e2e/fixtures/strong.csv').some(ex => ex.sets.length > 0)).toBe(true)
  })

  it('refuses a file with no sets', () => {
    const file = join(dir, 'empty.json')
    writeFileSync(file, '{"exercises":[]}')
    expect(() => readHistory(file)).toThrow(/No sets/)
  })
})
