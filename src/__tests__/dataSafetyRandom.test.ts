/**
 * Data-safety search: random histories, for the failures nobody thought of
 * (docs/evals.md).
 *
 * Two phones, one with a second tab, log, edit, delete, undo, rename, weigh in,
 * lose signal, get signed out and get closed in a random order. Once everyone is back online, no set
 * may be lost, doubled or changed, and every screen must show what the account
 * holds. A failure prints the seed and its steps; write it up as a drill.
 *
 * `npm test` runs a few seeds, `npm run eval:data` runs 500, and DATA_SAFETY_SEEDS
 * and DATA_SAFETY_FIRST_SEED pick others.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { server } = await vi.hoisted(async () => {
  const { createFakeSupabase } = await import('./fakeSupabase')
  return { server: createFakeSupabase({ serverClock: () => new Date().toISOString() }) }
})

vi.mock('../lib/supabase', () => ({ supabase: server, isPreviewMode: { value: false } }))
vi.mock('../lib/logger', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { Device, accountHolds, fakeAuth, type Tab } from './dataSafety/world'
import type { WorkoutSet } from '../stores/workout'

Object.assign(server, { auth: fakeAuth })

const SEEDS = Number(process.env.DATA_SAFETY_SEEDS ?? 12)
const FIRST_SEED = Number(process.env.DATA_SAFETY_FIRST_SEED ?? 1)
const STEPS = 16
const NAMES = ['Squat', 'Bench Press']

/** mulberry32: the same seed always gives the same history. */
function randomFrom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6D2B79F5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** What the lifter did to one set. */
interface Truth { weights: number[]; deleted: boolean; everDeleted: boolean; touchedOn: Set<Device> }

interface Phone { name: string; deleting: Set<string>; device: Device; online: boolean; tabs: Tab[]; undo: { tab: Tab; what: string; ids: string[]; apply: (tab: Tab) => void } | null }

async function play(seed: number): Promise<{ steps: string[]; problems: string[] }> {
  const random = randomFrom(seed)
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]
  const steps: string[] = []
  const truth = new Map<string, Truth>()
  /** Weigh-ins by id. One per day is the app's rule, so a day used twice is left out. */
  const weighIns = new Map<string, number>()
  let nextWeight = 100

  const phones: Phone[] = []
  for (const name of ['A', 'B']) {
    const device = new Device(server)
    device.session = { user: { id: 'lifter-1', email: '' } }
    phones.push({ name, deleting: new Set(), device, online: true, tabs: [await device.launch()], undo: null })
  }

  /** A phone is about to be online: sets the account holds go with the exercises it deleted. */
  const reconnect = (phone: Phone) => {
    phone.online = true
    server.mode = 'ok'
    // The app sends an exercise's delete only once its undo is gone.
    if (phone.deleting.size > 0) phone.undo = null
    for (const set of server.tables.sets) {
      if (!phone.deleting.has(set.exercise_id as string)) continue
      const known = truth.get(set.id as string)!
      known.everDeleted = true
      known.touchedOn.add(phone.device)
    }
    phone.deleting.clear()
  }

  for (let i = 0; i < STEPS; i++) {
    const phone = pick(phones)
    const tabIndex = Math.floor(random() * phone.tabs.length)
    const tab = phone.tabs[tabIndex]
    server.mode = phone.online ? 'ok' : 'networkError'
    tab.use()
    const sets = tab.workout.exercises.flatMap(e => e.sets.map(s => ({ exercise: e, set: s })))
    const note = (what: string) => steps.push(`${phone.name}${tabIndex + 1}${phone.online ? '' : ' (no signal)'}: ${what}`)

    const action = pick(['log', 'log', 'log', 'edit', 'edit', 'delete', 'undo', 'undo', 'rename', 'delete exercise', 'weigh in', 'signed out', 'signal', 'signal', 'sync', 'reopen', 'tab'])
    if (action === 'log') {
      const name = pick(NAMES)
      const weight = nextWeight++
      const id = await tab.log(name, weight, 5)
      truth.set(id, { weights: [weight], deleted: false, everDeleted: false, touchedOn: new Set([phone.device]) })
      note(`log ${name} ${weight}`)
    } else if (action === 'edit' && sets.length > 0) {
      const { exercise, set } = pick(sets)
      const weight = nextWeight++
      note(`edit ${set.weight} to ${weight}`)
      const known = truth.get(set.id)!
      known.weights.push(weight)
      known.touchedOn.add(phone.device)
      await tab.do(t => t.workout.updateSet(exercise.id, set.id, weight, 5))
    } else if (action === 'delete' && sets.length > 0) {
      const { exercise, set } = pick(sets)
      note(`delete ${set.weight}`)
      const copy = { ...set }
      phone.undo = { tab, what: `the delete of ${set.weight}`, ids: [set.id], apply: t => t.workout.restoreSet(exercise.id, copy) }
      const known = truth.get(set.id)!
      known.deleted = known.everDeleted = true
      known.touchedOn.add(phone.device)
      await tab.do(t => t.workout.deleteSet(exercise.id, set.id))
    } else if (action === 'undo' && phone.undo?.tab === tab) {
      const { what, ids, apply } = phone.undo
      phone.undo = null
      note(`undo ${what}`)
      for (const id of ids) truth.get(id)!.deleted = false
      await tab.do(apply)
    } else if (action === 'delete exercise' && tab.workout.exercises.length > 0) {
      const exercise = pick(tab.workout.exercises)
      const at = tab.workout.exercises.indexOf(exercise)
      note(`delete ${exercise.name} and its ${exercise.sets.length} sets`)
      const copy = { ...exercise, sets: [...exercise.sets] }
      phone.undo = { tab, what: `the delete of ${exercise.name}`, ids: copy.sets.map(set => set.id), apply: t => t.workout.restoreExercise(copy, at) }
      const covered = new Set([exercise.id, ...(exercise.mergedFrom ?? [])])
      for (const id of covered) if (!phone.online) phone.deleting.add(id)
      for (const [id, known] of truth) {
        const shown = copy.sets.some(set => set.id === id)
        // Sets the other phone already sent go with their exercise, seen here or not.
        const sent = server.tables.sets.some(set => set.id === id && covered.has(set.exercise_id as string))
        if (!shown && !sent) continue
        if (shown) known.deleted = true
        known.everDeleted = true
        known.touchedOn.add(phone.device)
      }
      await tab.do(t => t.workout.deleteExercise(exercise.id))
    } else if (action === 'weigh in') {
      const day = `2026-05-${10 + Math.floor(random() * 15)}`
      const weight = nextWeight++
      note(`weigh in ${weight} on ${day}`)
      const taken = tab.bodyweight.entries.some(entry => entry.date.startsWith(day))
      const id = await tab.do(t => t.bodyweight.addEntry(weight, day))
      if (!taken) weighIns.set(id as string, weight)
    } else if (action === 'signed out') {
      note('the session expires, and the lifter signs in again')
      if (phone.tabs.length > 1) for (const each of phone.tabs.splice(1)) each.close()
      phone.undo = null
      await phone.tabs[0].sessionRefused()
      reconnect(phone)
      await phone.tabs[0].signIn('lifter-1')
    } else if (action === 'rename' && tab.workout.exercises.length > 0) {
      const exercise = pick(tab.workout.exercises)
      const name = `Lift ${nextWeight++}`
      note(`rename ${exercise.name} to ${name}`)
      await tab.do(t => t.workout.renameExercise(exercise.id, name))
    } else if (action === 'signal') {
      if (phone.online) phone.online = false
      else reconnect(phone)
      steps.push(`${phone.name}: ${phone.online ? 'signal back' : 'signal lost'}`)
      if (phone.online) for (const each of phone.tabs) await each.sync()
    } else if (action === 'sync') {
      note('come back to the app')
      await tab.sync()
    } else if (action === 'reopen') {
      note('close and reopen')
      for (const each of phone.tabs) each.close()
      phone.undo = null
      phone.tabs = [await phone.device.launch()]
    } else if (action === 'tab' && phone.name === 'A' && phone.tabs.length === 1) {
      note('open a second tab')
      phone.tabs.push(await phone.device.launch())
    }
  }

  for (let round = 0; round < 3; round++) {
    for (const phone of phones) {
      reconnect(phone)
      for (const tab of phone.tabs) await tab.sync()
    }
  }

  const problems: string[] = []
  // A set left behind under an exercise its owner deleted is seen by nobody.
  const held = accountHolds(server).filter(line => !line.startsWith('LOST'))
  const liveExercises = new Set(server.tables.exercises.filter(e => !e.deleted_at).map(e => e.id))
  for (const [id, { weights, deleted, everDeleted, touchedOn }] of truth) {
    const rows = server.tables.sets.filter(s => s.id === id && !s.deleted_at && liveExercises.has(s.exercise_id))
    const last = weights[weights.length - 1]
    // Two phones changing one set is a conflict: either change may win, but it
    // has to be one of them.
    const conflict = touchedOn.size > 1
    if (rows.length === 0 && !deleted && !(conflict && everDeleted)) problems.push(`set ${last} was lost`)
    if (rows.length > 0 && deleted && !conflict) problems.push(`deleted set ${last} came back`)
    if (rows.length > 0 && !(conflict ? weights : [last]).includes(rows[0].weight as number)) problems.push(`set ${last} is ${rows[0].weight}`)
  }
  for (const [id, weight] of weighIns) {
    const day = server.tables.bodyweight_entries.find(e => e.id === id)?.date
    if (day === undefined) problems.push(`weigh-in ${weight} was lost`)
  }
  for (const phone of phones) {
    for (const [i, tab] of phone.tabs.entries()) {
      const weightsOnly = (lines: string[]) => lines.map(l => l.slice(l.lastIndexOf(' ') + 1)).sort().join()
      const shown = tab.shows()
      if (weightsOnly(shown) !== weightsOnly(held)) problems.push(`${phone.name}${i + 1} shows ${shown}, the account holds ${held}`)
    }
    for (const tab of phone.tabs) tab.close()
  }
  return { steps, problems }
}

describe('random histories', () => {
  beforeEach(() => {
    vi.stubEnv('DEV', false)
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-06-03T18:00:00Z'))
    server.reset()
    server.mode = 'ok'
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it.each(Array.from({ length: SEEDS }, (_, i) => FIRST_SEED + i))('seed %i loses, doubles and changes nothing', async (seed) => {
    const { steps, problems } = await play(seed)
    expect(problems, steps.join('\n')).toEqual([])
  })
})
