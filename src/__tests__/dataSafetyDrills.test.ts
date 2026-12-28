/**
 * Data-safety drills: no set may be lost, doubled or changed (docs/evals.md).
 *
 * Each drill is something that happens to a real lifter, run end to end: real
 * stores, sync queue, sign-in and IndexedDB on each device, against one shared
 * in-memory server. The score is how many drills pass.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { server } = await vi.hoisted(async () => {
  const { createFakeSupabase } = await import('./fakeSupabase')
  return { server: createFakeSupabase({ serverClock: () => new Date().toISOString() }) }
})

vi.mock('../lib/supabase', () => ({ supabase: server, isPreviewMode: { value: false } }))
vi.mock('../lib/logger', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { Device, accountHolds, fakeAuth, passTime } from './dataSafety/world'

const ME = 'lifter-1'

/** A signed-in phone with the app open. */
async function phone(): Promise<{ device: Device; app: Awaited<ReturnType<Device['launch']>> }> {
  const device = new Device(server)
  device.session = { user: { id: ME, email: '' } }
  return { device, app: await device.launch() }
}

/** Requests go out and never get an answer, which is what a dead spot looks like. */
const loseConnection = () => { server.mode = 'networkError' }
const connect = () => { server.mode = 'ok' }

Object.assign(server, { auth: fakeAuth })

beforeEach(() => {
  vi.stubEnv('DEV', false)
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-06-03T18:00:00Z'))
  server.reset()
  connect()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('no signal', () => {
  it('sets logged with no signal reach the account once it is back', async () => {
    const { app } = await phone()
    await app.log('Squat', 225, 5)
    loseConnection()
    await app.log('Squat', 235, 5)
    await app.log('Bench Press', 185, 5)
    connect()
    await app.sync()
    expect(accountHolds(server)).toEqual(['Bench Press 185x5', 'Squat 225x5', 'Squat 235x5'])
    expect((await phone()).app.shows()).toEqual(accountHolds(server))
  })

  it('a setting changed with no signal is not undone when it comes back', async () => {
    const { app } = await phone()
    await app.do(t => t.preferences.setWeightUnit('lbs'))
    loseConnection()
    await app.do(t => t.preferences.setWeightUnit('kg'))
    connect()
    await app.sync()
    expect(app.preferences.weightUnit).toBe('kg')
    expect(server.tables.user_preferences[0].preferences).toMatchObject({ weightUnit: 'kg' })
  })

  it('closing the app with no signal loses nothing', async () => {
    const { device, app } = await phone()
    const id = await app.log('Squat', 225, 5)
    loseConnection()
    await app.log('Squat', 235, 5)
    await app.do(t => t.workout.updateSet(t.exercise('Squat').id, id, 230, 5))
    app.close()
    connect()
    const reopened = await device.launch()
    expect(reopened.shows()).toEqual(['Squat 230x5', 'Squat 235x5'])
    expect(accountHolds(server)).toEqual(['Squat 230x5', 'Squat 235x5'])
  })

  it('a set deleted with no signal stays deleted everywhere', async () => {
    const { device, app } = await phone()
    const id = await app.log('Squat', 225, 5)
    await app.log('Squat', 235, 5)
    const other = await phone()
    app.use()
    loseConnection()
    await app.do(t => t.workout.deleteSet(t.exercise('Squat').id, id))
    app.close()
    connect()
    expect((await device.launch()).shows()).toEqual(['Squat 235x5'])
    await other.app.sync()
    expect(other.app.shows()).toEqual(['Squat 235x5'])
    expect(accountHolds(server)).toEqual(['Squat 235x5'])
  })

  it('undoing a delete brings the set back everywhere', async () => {
    const { app } = await phone()
    const id = await app.log('Squat', 225, 5)
    const other = await phone()
    const set = { ...app.exercise('Squat').sets[0] }
    await app.do(t => t.workout.deleteSet(t.exercise('Squat').id, id))
    await app.do(t => t.workout.restoreSet(t.exercise('Squat').id, set))
    await other.app.sync()
    expect(other.app.shows()).toEqual(['Squat 225x5'])
    expect(accountHolds(server)).toEqual(['Squat 225x5'])
  })
})

describe('undo', () => {
  it('undoing a delete keeps an edit made with no signal', async () => {
    const { app } = await phone()
    const id = await app.log('Squat', 225, 5)
    loseConnection()
    const squat = app.exercise('Squat').id
    await app.do(t => t.workout.updateSet(squat, id, 230, 5))
    const set = { ...app.exercise('Squat').sets[0] }
    await app.do(t => t.workout.deleteSet(squat, id))
    await app.do(t => t.workout.restoreSet(squat, set))
    connect()
    await app.sync()
    await app.sync()
    expect(accountHolds(server)).toEqual(['Squat 230x5'])
    expect(app.shows()).toEqual(['Squat 230x5'])
  })

  it.each([['before', false], ['after', true]])('undoing an exercise delete %s it is sent leaves sets deleted earlier deleted', async (_when, sync) => {
    const { app } = await phone()
    const id = await app.log('Squat', 225, 5)
    await app.log('Squat', 235, 5)
    await app.do(t => t.workout.deleteSet(t.exercise('Squat').id, id))
    await app.sync()
    const squat = { ...app.exercise('Squat') }
    await app.do(t => t.workout.deleteExercise(squat.id, { sync }))
    await app.do(t => t.workout.restoreExercise(squat, 0))
    await app.sync()
    expect(accountHolds(server)).toEqual(['Squat 235x5'])
    expect(app.shows()).toEqual(['Squat 235x5'])
  })

  it('a set brought back here and then deleted on the other phone goes', async () => {
    const { app } = await phone()
    const id = await app.log('Squat', 225, 5)
    const other = await phone()
    const set = { ...app.exercise('Squat').sets[0] }
    await app.do(t => t.workout.deleteSet(t.exercise('Squat').id, id))
    await app.do(t => t.workout.restoreSet(t.exercise('Squat').id, set))
    await other.app.do(t => t.workout.deleteSet(t.exercise('Squat').id, id))
    await app.sync()
    expect(app.shows()).toEqual([])
  })
})

describe('storage', () => {
  it('a set logged while the storage is full survives closing the app', async () => {
    const { device, app } = await phone()
    await app.log('Squat', 225, 5)
    loseConnection()
    device.storageFull = true
    await app.log('Squat', 235, 5)
    app.close()
    device.storageFull = false
    expect((await device.launch()).shows()).toEqual(['Squat 225x5', 'Squat 235x5'])
  })
})

describe('two tabs', () => {
  it('sets logged in two tabs are both kept', async () => {
    const { device, app } = await phone()
    await app.log('Squat', 225, 5)
    const second = await device.launch()
    loseConnection()
    await app.log('Squat', 235, 5)
    await second.log('Squat', 245, 5)
    app.close()
    second.close()
    connect()
    const all = ['Squat 225x5', 'Squat 235x5', 'Squat 245x5']
    expect((await device.launch()).shows()).toEqual(all)
    expect(accountHolds(server)).toEqual(all)
  })

  it('a setting changed in one tab survives a set logged in the other (#1574)', async () => {
    const { device, app } = await phone()
    await app.do(t => t.preferences.setTheme('fire'))
    const second = await device.launch()
    loseConnection()
    await app.do(t => t.preferences.setWeightUnit('kg'))
    await second.log('Squat', 225, 5)
    app.close()
    second.close()
    connect()
    const reopened = await device.launch()
    expect(reopened.preferences.weightUnit).toBe('kg')
    expect(accountHolds(server)).toEqual(['Squat 225x5'])
    expect(server.tables.user_preferences[0].preferences).toMatchObject({ weightUnit: 'kg' })
  })
})

describe('two tabs, settings', () => {
  it.each([['first', 'second'], ['second', 'first']])('settings changed in both tabs both stick, whichever sends %s', async (order) => {
    const { device, app } = await phone()
    await app.do(t => t.preferences.setWeightUnit('lbs'))
    const second = await device.launch()
    loseConnection()
    await app.do(t => t.preferences.setWeightUnit('kg'))
    await second.do(t => t.preferences.setTheme('fire'))
    connect()
    const tabs = order === 'first' ? [app, second] : [second, app]
    for (const tab of tabs) await tab.sync()
    expect(server.tables.user_preferences[0].preferences).toMatchObject({ weightUnit: 'kg', theme: 'fire' })
  })
})

describe('two phones', () => {
  it('logging on one phone does not undo a correction made on the other', async () => {
    const { app } = await phone()
    const id = await app.log('Squat', 225, 5)
    const other = await phone()
    await other.app.do(t => t.workout.updateSet(t.exercise('Squat').id, id, 230, 5))
    await app.log('Squat', 240, 3)
    await app.sync()
    await other.app.sync()
    const all = ['Squat 230x5', 'Squat 240x3']
    expect(accountHolds(server)).toEqual(all)
    expect(app.shows()).toEqual(all)
    expect(other.app.shows()).toEqual(all)
  })

  it('an exercise created on both phones keeps every set, each under its own row (#1370, #1528)', async () => {
    const { app } = await phone()
    const other = await phone()
    loseConnection()
    await app.log('Squat', 225, 5)
    await app.log('Squat', 235, 5)
    const id = await other.app.log('Squat', 200, 8)
    connect()
    await other.app.sync()
    const parent = server.tables.sets.find(s => s.id === id)!.exercise_id
    await app.sync()
    expect(server.tables.sets.find(s => s.id === id)!.exercise_id).toBe(parent)
    await app.do(t => t.workout.updateSet(t.exercise('Squat').id, id, 205, 8))
    expect(server.tables.sets.find(s => s.id === id)).toMatchObject({ exercise_id: parent, weight: 205 })
    await other.app.sync()
    const all = ['Squat 205x8', 'Squat 225x5', 'Squat 235x5']
    expect(accountHolds(server)).toEqual(all)
    expect(app.shows()).toEqual(all)
    expect(other.app.shows()).toEqual(all)
  })

  it('a new account follows a delete made on the other phone', async () => {
    const { app } = await phone()
    const id = await app.log('Squat', 225, 5)
    const other = await phone()
    await other.app.do(t => t.workout.deleteSet(t.exercise('Squat').id, id))
    await app.sync()
    expect(app.shows()).toEqual([])
  })

  it('a set logged to an exercise the other phone just deleted is kept, with its exercise', async () => {
    const { app } = await phone()
    await app.log('Squat', 225, 5)
    const other = await phone()
    await other.app.do(t => t.workout.deleteExercise(t.exercise('Squat').id))
    await app.log('Squat', 235, 5)
    await app.sync()
    await other.app.sync()
    expect(accountHolds(server)).toEqual(['Squat 235x5'])
    expect(app.shows()).toEqual(['Squat 235x5'])
    expect(other.app.shows()).toEqual(['Squat 235x5'])
  })

  it('renaming an exercise created on both phones keeps it one exercise', async () => {
    const { app } = await phone()
    const other = await phone()
    loseConnection()
    await app.log('Squat', 225, 5)
    await app.log('Squat', 235, 5)
    await other.app.log('Squat', 200, 8)
    connect()
    await other.app.sync()
    await app.sync()
    await app.sync()
    await app.do(t => t.workout.renameExercise(t.exercise('Squat').id, 'Back Squat'))
    await app.sync()
    await other.app.sync()
    const all = ['Back Squat 200x8', 'Back Squat 225x5', 'Back Squat 235x5']
    expect(accountHolds(server)).toEqual(all)
    expect(app.shows()).toEqual(all)
    expect(other.app.shows()).toEqual(all)
  })

  it('renaming one of two same-named exercises shows no set twice', async () => {
    const { app } = await phone()
    const other = await phone()
    loseConnection()
    await app.log('Squat', 225, 5)
    await app.log('Squat', 235, 5)
    await other.app.log('Squat', 200, 8)
    connect()
    await other.app.sync()
    await app.sync()
    await app.sync()
    // As an older version does it: only the row on top gets the new name.
    passTime()
    Object.assign(server.tables.exercises.find(e => e.id === app.exercise('Squat').id)!, { name: 'Back Squat', updated_at: new Date().toISOString() })
    await app.sync()
    expect(app.shows()).toEqual(['Back Squat 225x5', 'Back Squat 235x5', 'Squat 200x8'])
  })

  it('first sync of an exercise made offline leaves the account\'s sets where they are (#1528)', async () => {
    const { app } = await phone()
    const id = await app.log('Squat', 225, 5)
    const parent = server.tables.sets[0].exercise_id
    loseConnection()
    const { app: fresh } = await phone()
    await fresh.log('Squat', 135, 5)
    await fresh.log('Squat', 145, 5)
    connect()
    await fresh.sync()
    await fresh.sync()
    expect(server.tables.sets.find(s => s.id === id)!.exercise_id).toBe(parent)
    expect(accountHolds(server)).toEqual(['Squat 135x5', 'Squat 145x5', 'Squat 225x5'])
  })

  it('bodyweight lifts look the same on a new phone (#1569)', async () => {
    const { app } = await phone()
    await app.do(t => t.bodyweight.addEntry(180, '2026-06-03'))
    await app.do(t => t.workout.setExerciseBodyweightLoaded(t.workout.addExercise('Pull-ups')!, true))
    await app.log('Pull-ups', 0, 12)
    const other = await phone()
    expect(other.app.exercise('Pull-ups').sets[0]).toMatchObject({ weight: 0, reps: 12, bodyweight: 180 })
  })

  it('a weekly goal change cancelled on one phone stays cancelled (#1507)', async () => {
    const { app } = await phone()
    await app.do(t => { t.progression.pendingTargetChange = 5; t.progression._persist(); t.progression._syncToSupabase() })
    const other = await phone()
    expect(other.app.progression.pendingTargetChange).toBe(5)
    await app.do(t => { t.progression.pendingTargetChange = null; t.progression._persist(); t.progression._syncToSupabase() })
    await other.app.sync()
    expect(other.app.progression.pendingTargetChange).toBeNull()
    expect(server.tables.user_progression[0].pending_target_change).toBeNull()
  })

  it('a streak history stored out of order is not counted twice (#1508)', async () => {
    const { app } = await phone()
    await app.do(t => {
      t.progression.streakHistory = [
        { weekStart: '2026-05-25', streakCount: 2, weeklyTarget: 1 },
        { weekStart: '2026-05-18', streakCount: 1, weeklyTarget: 1 },
      ]
      t.progression.streakWeeks = 2
      t.progression.evaluatePendingWeeks(['2026-05-19', '2026-05-26'], new Date())
    })
    expect(app.progression.streakHistory).toHaveLength(2)
    expect(app.progression.streakWeeks).toBe(2)
  })
})

describe('import and export', () => {
  const exportCsv = (app: Awaited<ReturnType<Device['launch']>>) => {
    app.use()
    return app.app.exporter.buildCsvExport(
      { exportDate: new Date().toISOString(), appVersion: '1', userIdHash: 'x' },
      app.workout.exercises, app.bodyweight.sortedEntries,
    )
  }

  it('importing the same file twice adds nothing the second time (#1535)', async () => {
    const { app } = await phone()
    await app.log('Squat', 225, 5)
    await app.log('Squat', 225, 5)
    await app.log('Bench Press', 185, 5)
    const all = accountHolds(server)
    const csv = exportCsv(app)
    await app.do(t => t.workout.importHistory(t.app.csv.importCSV(csv).exercises))
    expect(app.shows()).toEqual(all)
    expect(accountHolds(server)).toEqual(all)

    const fresh = new Device(server)
    server.reset()
    fresh.session = { user: { id: ME, email: '' } }
    const restored = await fresh.launch()
    await restored.do(t => t.workout.importHistory(t.app.csv.importCSV(csv).exercises))
    await restored.do(t => t.workout.importHistory(t.app.csv.importCSV(csv).exercises))
    expect(restored.shows()).toEqual(all)
    expect(accountHolds(server)).toEqual(all)
  })

  it('bodyweight lifts survive an export and import (#1542)', async () => {
    const { app } = await phone()
    await app.do(t => t.bodyweight.addEntry(180, '2026-06-03'))
    await app.do(t => t.workout.setExerciseBodyweightLoaded(t.workout.addExercise('Pull-ups')!, true))
    await app.log('Pull-ups', 0, 12)
    await app.log('Pull-ups', 25, 8)
    const before = app.exercise('Pull-ups')
    const csv = exportCsv(app)

    server.reset()
    const { app: restored } = await phone()
    await restored.do(t => t.workout.importHistory(t.app.csv.importCSV(csv).exercises))
    const after = restored.exercise('Pull-ups')
    expect(after.bodyweightLoaded).toBe(true)
    expect(after.sets.map(s => [s.weight, s.reps, s.bodyweight, s.estimated1RM]))
      .toEqual(before.sets.map(s => [s.weight, s.reps, s.bodyweight, s.estimated1RM]))
  })

  it('an import cut off halfway finishes on the next launch', async () => {
    const { device, app } = await phone()
    loseConnection()
    await app.do(t => t.workout.importHistory([
      { name: 'Squat', tags: [], sets: [{ date: '2026-05-01', weight: 200, reps: 5 }, { date: '2026-05-08', weight: 205, reps: 5 }] },
    ]))
    app.close()
    connect()
    await device.launch()
    expect(accountHolds(server)).toEqual(['Squat 200x5', 'Squat 205x5'])
  })
})

describe('accounts', () => {
  it('a guest who signs up keeps every set, once', async () => {
    const device = new Device(server)
    const app = await device.launch()
    await app.do(t => t.app.auth.useAuth().continueAsGuest())
    await app.log('Squat', 225, 5)
    await app.log('Squat', 225, 5)
    await app.do(t => t.app.auth.useAuth().exitGuestMode())
    await app.signIn(ME)
    await app.sync()
    expect(accountHolds(server)).toEqual(['Squat 225x5', 'Squat 225x5'])
    expect(app.shows()).toEqual(accountHolds(server))
  })

  it('demo history never reaches the account (#1531)', async () => {
    const { app } = await phone()
    await app.do(t => {
      localStorage.setItem('sample-data', 'true')
      const id = t.workout.addExercise('Squat', [], { sync: false })!
      t.workout.logSet(id, 135, 10, '2026-05-20', { sync: false })
      t.workout.logSet(id, 145, 10, '2026-05-22', { sync: false })
    })
    await app.log('Squat', 225, 5)
    expect(accountHolds(server)).toEqual(['Squat 225x5'])
    await app.sync()
    expect(accountHolds(server)).toEqual(['Squat 225x5'])
    await app.do(t => t.workout.removeSampleExercises())
    expect(app.shows()).toEqual(['Squat 225x5'])
  })

  it('signing in again after an expired session loses nothing unsent (#1557)', async () => {
    const { app } = await phone()
    const id = await app.log('Squat', 225, 5)
    loseConnection()
    await app.log('Squat', 235, 5)
    await app.do(t => t.workout.updateSet(t.exercise('Squat').id, id, 230, 5))
    await app.do(t => t.preferences.setWeightUnit('kg'))
    await app.sessionRefused()
    connect()
    passTime()
    await app.signIn(ME)
    expect(accountHolds(server)).toEqual(['Squat 230x5', 'Squat 235x5'])
    expect(app.shows()).toEqual(['Squat 230x5', 'Squat 235x5'])
    expect(app.preferences.weightUnit).toBe('kg')
  })

  it('the next person to sign in gets none of the last one\'s data', async () => {
    const { app } = await phone()
    await app.log('Squat', 225, 5)
    loseConnection()
    await app.log('Squat', 235, 5)
    await app.sessionRefused()
    connect()
    await app.signIn('lifter-2')
    expect(app.shows()).toEqual([])
    expect(server.tables.sets.filter(s => s.user_id === 'lifter-2')).toEqual([])
  })
})
