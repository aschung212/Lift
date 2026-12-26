/**
 * Syncing by reading only what changed, deletions included (#1591).
 *
 * Reads used to leave deleted rows out, so a row deleted on another device
 * looked like one this device had not uploaded yet: it stayed on screen and was
 * uploaded again on every sync. Each case here is one device against a server
 * that another device also writes to.
 */
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { getLocalStorageMock } from '../../__tests__/helpers'

const localStorageMock = getLocalStorageMock()

const { fake, server } = await vi.hoisted(async () => {
  const { createFakeSupabase } = await import('../../__tests__/fakeSupabase')
  const server = { now: '' }
  return { fake: createFakeSupabase({ serverClock: () => server.now }), server }
})
vi.mock('../../lib/supabase', () => ({ supabase: fake, isPreviewMode: { value: false } }))
vi.mock('../../lib/syncQueue', () => {
  const run = (_key: string, op: () => PromiseLike<unknown>) => { void op().then(() => {}) }
  return { syncQueue: { enqueue: vi.fn(run), enqueueDelete: vi.fn(run), clear: vi.fn() } }
})
vi.mock('../../lib/logger', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { useWorkoutStore } from '../workout'
import { useBodyweightStore } from '../bodyweight'
import { clearIDB, restoreFromIDB } from '../../lib/durableStorage'
import { _resetTombstones } from '../../lib/tombstones'
import { FULL_READ_EVERY_MS, OVERLAP_MS } from '../../lib/serverMirror'

const USER = 'user-1'
const START = Date.parse('2026-12-20T10:00:00.000Z')
const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString()

/** Move both clocks: the device's and the server's. */
function clock(minutes: number) {
  server.now = at(minutes)
  vi.setSystemTime(START + minutes * 60_000)
}
const settle = () => new Promise(resolve => setImmediate(resolve))

const exercise = (id: string, name: string, minutes = 0) => ({
  id, user_id: USER, name, tags: [], gyms: [], archived_at: null, bar_weight: null,
  bodyweight_loaded: false, created_at: at(minutes), updated_at: at(minutes), deleted_at: null as string | null,
})
// Two sets with the same instant, weight and reps are shown as one, so each id gets its own second.
const set = (id: string, exerciseId: string, minutes = 0) => ({
  id, user_id: USER, exercise_id: exerciseId, date: `2026-12-20T23:59:0${id.slice(-1)}.000Z`, weight: 100, reps: 5,
  estimated_1rm: 116.7, attempted_next_rep: false,
  created_at: at(minutes), updated_at: at(minutes), deleted_at: null as string | null,
})
const entry = (id: string, day: string, minutes = 0) => ({
  id, user_id: USER, date: `${day}T23:59:00.000Z`, weight: 180,
  created_at: at(minutes), updated_at: at(minutes), deleted_at: null as string | null,
})

/** Another device deletes these rows now. */
function deleteElsewhere(table: string, ...ids: string[]) {
  for (const row of fake.tables[table]) {
    if (ids.includes(row.id)) Object.assign(row, { deleted_at: server.now, updated_at: server.now })
  }
}
const setIds = () => useWorkoutStore().exercises.flatMap(e => e.sets.map(s => s.id))
const writes = () => fake.calls.filter(c => c.op !== 'select')

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  localStorageMock.clear()
  _resetTombstones()
  await clearIDB()
  fake.reset()
  setActivePinia(createPinia())
  clock(0)
  fake.seed('exercises', [exercise('bench', 'Bench'), exercise('squat', 'Squat')])
  fake.seed('sets', [set('b1', 'bench'), set('b2', 'bench'), set('s1', 'squat')])
  fake.seed('bodyweight_entries', [entry('w1', '2026-12-18'), entry('w2', '2026-12-19')])
  clock(10)
  await useWorkoutStore().init(USER)
  await useBodyweightStore().init(USER)
  await settle()
  fake.calls = []
})

describe('reading only what changed', () => {
  it('asks for changed rows after the first read, and still sees edits and new rows', async () => {
    const before = useWorkoutStore().exercises.length
    expect(before).toBe(2)
    clock(60)
    Object.assign(fake.tables.sets[0], { weight: 110, updated_at: server.now })
    fake.tables.sets.push(set('b3', 'bench', 60))
    clock(61)
    await useWorkoutStore()._fetchFromSupabase()

    expect(fake.selectsFor('sets')[0].filters.updated_at).toEqual({ __gte: new Date(START - OVERLAP_MS).toISOString() })
    expect(setIds().sort()).toEqual(['b1', 'b2', 'b3', 's1'])
    expect(useWorkoutStore().exercises.find(e => e.id === 'bench')!.sets.find(s => s.id === 'b1')!.weight).toBe(110)
  })

  it('keeps its place across a relaunch', async () => {
    await vi.waitFor(async () => expect(await restoreFromIDB('server-mirror:sets')).toBeTruthy())
    setActivePinia(createPinia())
    await useWorkoutStore().init(USER)
    expect(fake.selectsFor('sets')[0].filters.updated_at).toBeDefined()
    expect(setIds().sort()).toEqual(['b1', 'b2', 's1'])
  })

  it('reads everything again after a week, or for another account', async () => {
    clock(FULL_READ_EVERY_MS / 60_000 + 11)
    await useWorkoutStore()._fetchFromSupabase()
    expect(fake.selectsFor('sets')[0].filters.updated_at).toBeUndefined()

    fake.calls = []
    useWorkoutStore().$reset()
    await useWorkoutStore().init('user-2')
    expect(fake.selectsFor('sets')[0].filters.updated_at).toBeUndefined()
    expect(setIds()).toEqual([])
  })

  it('leaves nothing on disk after sign-out', async () => {
    useWorkoutStore().$reset()
    useBodyweightStore().$reset()
    await vi.waitFor(async () => {
      for (const table of ['exercises', 'sets', 'bodyweight_entries']) {
        expect(await restoreFromIDB(`server-mirror:${table}`)).toBeFalsy()
      }
    })
  })

  it('writes nothing when nothing changed', async () => {
    for (const minutes of [20, 30, 40]) {
      clock(minutes)
      await useWorkoutStore()._fetchFromSupabase()
      await useBodyweightStore()._fetchFromSupabase()
      await settle()
    }
    expect(writes()).toEqual([])
  })
})

describe('deletions made on another device', () => {
  it('removes the set, the exercise and the weigh-in here, and uploads none of them', async () => {
    clock(60)
    deleteElsewhere('sets', 'b1', 's1')
    deleteElsewhere('exercises', 'squat')
    deleteElsewhere('bodyweight_entries', 'w1')
    clock(61)
    await useWorkoutStore()._fetchFromSupabase()
    await useBodyweightStore()._fetchFromSupabase()
    await settle()

    expect(useWorkoutStore().exercises.map(e => e.id)).toEqual(['bench'])
    expect(setIds()).toEqual(['b2'])
    expect(useBodyweightStore().entries.map(e => e.id)).toEqual(['w2'])
    expect(writes()).toEqual([])
  })

  it('removes them when the full read is the one that finds out', async () => {
    clock(60)
    deleteElsewhere('sets', 'b1')
    clock(FULL_READ_EVERY_MS / 60_000 + 11)
    await useWorkoutStore()._fetchFromSupabase()
    expect(setIds()).not.toContain('b1')
  })

  it('keeps a set logged here offline, and brings its exercise back with it', async () => {
    const store = useWorkoutStore()
    clock(60)
    deleteElsewhere('sets', 's1')
    deleteElsewhere('exercises', 'squat')
    store.$patch(() => {
      store.exercises.find(e => e.id === 'squat')!.sets.push({
        id: 'offline', date: '2026-12-20T23:59:00.000Z', weight: 200, reps: 3, estimated1RM: 220, updated_at: at(59),
      })
    })
    clock(61)
    await store._fetchFromSupabase()
    await settle()

    expect(store.exercises.find(e => e.id === 'squat')!.sets.map(s => s.id)).toEqual(['offline'])
    expect(fake.tables.exercises.find(e => e.id === 'squat')!.deleted_at).toBeNull()
    expect(fake.tables.sets.find(s => s.id === 'offline')).toMatchObject({ exercise_id: 'squat' })
    expect(fake.tables.sets.find(s => s.id === 's1')!.deleted_at).not.toBeNull()
  })

  it('keeps a row whose deletion is older than this device tracking the account', async () => {
    // The April 2026 incident deleted good rows, and a device's own copy could
    // be the only one left. Such a row stays, and is not uploaded in vain.
    useWorkoutStore().$reset()
    await settle()
    localStorageMock.setItem('workout-exercises', JSON.stringify([{
      id: 'bench', name: 'Bench', tags: [], updated_at: at(0),
      sets: [{ id: 'b1', date: '2026-12-20T23:59:00.000Z', weight: 100, reps: 5, estimated1RM: 116.7, updated_at: at(0) }],
    }]))
    clock(20)
    deleteElsewhere('sets', 'b1')
    clock(30)
    fake.tables.sets.push(set('s9', 'squat', 30))
    fake.calls = []
    setActivePinia(createPinia())
    await useWorkoutStore().init(USER)
    clock(40)
    await useWorkoutStore()._fetchFromSupabase()
    await settle()
    expect(setIds()).toContain('b1')
    expect(writes()).toEqual([])
  })
})

describe('undoing a delete made here', () => {
  it('survives a sync that still sees the row as deleted', async () => {
    const store = useWorkoutStore()
    const removed = store.exercises.find(e => e.id === 'bench')!.sets.find(s => s.id === 'b1')!
    clock(60)
    store.deleteSet('bench', 'b1')
    await settle()

    // The undo's own write has not reached the server when the sync reads.
    const { syncQueue } = await import('../../lib/syncQueue')
    vi.mocked(syncQueue.enqueue).mockImplementationOnce(() => {})
    store.restoreSet('bench', removed)
    clock(61)
    await store._fetchFromSupabase()
    expect(setIds()).toContain('b1')
  })
})
